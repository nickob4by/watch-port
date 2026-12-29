// Lower compact syntax to the existing typed view language.
const aliases = {btn:'button',out:'output',text:'p',grid:'div',card:'section'}
const simple = {flex:'display:flex',grid:'display:grid',center:'align-items:center;justify-content:center',wrap:'flex-wrap:wrap',column:'flex-direction:column',white:'color:white',bold:'font-weight:700',clip:'overflow:clip'}
const lengths = {p:'padding',m:'margin',r:'border-radius',gap:'gap',size:'font-size',w:'width',h:'height',maxw:'max-width'}
function utility(word) {
  if (Object.hasOwn(simple,word)) return simple[word]
  let m = /^(p|m|r|gap|size|w|h|maxw):?(\d+)(px|%|rem|vw|vh)?$/.exec(word)
  if(m) return lengths[m[1]]+':'+m[2]+(m[3]||'px')
  m=/^(bg|c):?(#[\da-fA-F]{3,8}|[a-z]+)$/.exec(word)
  if(m && (word.includes(':') || word.includes('#'))) return (m[1]==='bg'?'background':'color')+':'+m[2]
  if(/^cols:[1-9]\d?$/.test(word)) return 'grid-template-columns:repeat('+word.slice(5)+',minmax(0,1fr))'
  return null
}
function tree(lines) {
  const root=[], levels=[root]
  for(const [i,raw] of lines.entries()){
    const s=raw.trim()
    if(!s||s.startsWith('//')) continue
    const depth=(raw.length-raw.trimStart().length)/2
    if(raw.includes('\t')||!Number.isInteger(depth)||depth>=levels.length) throw Error('line '+(i+1)+' — invalid indentation')
    const node={s,children:[],line:i+1}
    levels[depth].push(node)
    levels.length=depth+1
    levels.push(node.children)
  }
  return root
}
export function expand(source, compactLoops=false) {
  const loops=[],taps=[]
  const lines=source.split(/\r?\n/)
  const cut=lines.findIndex(s=>s.trimEnd()==='style')
  const roots=tree(cut<0?lines:lines.slice(0,cut))
  const css=cut<0?[]:lines.slice(cut+1)
  const header=[],actions=[],view=[],components=new Map(),styles=new Map(),tokens=new Map(),scenes=[],scopedEmitted=new Set()
  let nodes=0,motion=false,scrollFx=new Set()
  function scopeSel(scopeClass, sel){
    return sel.split(',').map(s=>s.trim()).map(s=>
      s==='&'?'.'+scopeClass:
      s.startsWith('&')?'.'+scopeClass+s.slice(1):
      s.startsWith('.')?'.'+scopeClass+s+',.'+scopeClass+' '+s:
      '.'+scopeClass+' '+s
    ).join(',')
  }
  function formatScoped(scopeClass, styleNode){
    const out=[]
    for(const child of styleNode.children){
      const raw=child.s.replace(/\$(\w+)/g,(_,k)=>tokens.get(k)??_)
      if(raw.startsWith('@')||!raw.includes(' | ')){
        const m=/^([^\{]+)\{(.+)\}$/.exec(raw)
        if(m) out.push(scopeSel(scopeClass,m[1])+'{'+m[2]+'}')
        else out.push(raw)
      } else {
        const [selector,...rules]=raw.split(' | ')
        out.push(scopeSel(scopeClass,selector)+'{'+rules.map(rule=>{
          const pair=/^([\w-]+) (.+)$/.exec(rule.trim())
          if(!pair) throw Error('line '+child.line+' — expected property value')
          return pair[1]+':'+pair[2]
        }).join(';')+'}')
      }
    }
    return out
  }
  for(const node of roots){
    const {s,line}=node
    let m
    if(node.children.length&&/^(?:title |state |@|on |token )/.test(s)) throw Error('line '+line+' — declaration cannot have children')
    if((m=/^component (\w+)(?: (.*))?$/.exec(s))){
      if(components.has(m[1])||!node.children.length) throw Error('line '+line+' — duplicate or empty component')
      const params=m[2]?m[2].split(/\s+/):[]
      if(new Set(params).size!==params.length||params.some(k=>!/^\w+$/.test(k)))throw Error('line '+line+' — invalid component parameters')
      components.set(m[1],{args:params,body:node.children})
    } else if((m=/^token (\w+) (\S+)$/.exec(s))) tokens.set(m[1],m[2])
    else if((m=/^@(\w+)\s*=\s*(\d+)$/.exec(s))) header.push('state '+m[1]+': i64 = '+m[2])
    else if(s.startsWith('@')) throw Error('line '+line+' — invalid state declaration')
    else if(s.startsWith('title ')||s.startsWith('state ')) header.push(s)
    else if(s.startsWith('on ')) actions.push(s)
  }
  function emit(node,depth,env,path,extraClass=''){
    const fail=msg=>{throw Error('line '+node.line+' — '+msg)}
    if(++nodes>60000||depth>128) fail('expansion limit')
    const s=node.s.replace(/\$(\w+)/g,(_,key)=>env.get(key)??tokens.get(key)??fail('unknown parameter '+key))
    const children=node.children
    const pad='  '.repeat(depth)
    const [name,...args]=s.split(/\s+/)
    if(components.has(name)){
      const c=components.get(name)
      const values=s.slice(name.length).trim().match(/"[^"]*"|\S+/g)||[]
      if(path.includes(name)||values.length!==c.args.length||children.length) fail('recursive component or invalid arguments for '+name)
      const local=new Map(c.args.map((k,i)=>[k,values[i].replace(/^"|"$/g,'')]))
      const styleNode=c.body.find(n=>n.s==='style')
      const scopeClass=styleNode?'awC_'+name:''
      if(styleNode&&!scopedEmitted.has(name)){
        scopedEmitted.add(name)
        css.push(...formatScoped(scopeClass,styleNode))
      }
      for(const n of c.body) if(n!==styleNode) emit(n,depth,local,[...path,name],scopeClass)
      return
    }
    if(name==='repeat'){
      if(args.length!==1||!/^[1-9]\d{0,4}$/.test(args[0])||+args[0]>20000||!children.length) fail('invalid repeat count or body')
      function inert(n){
        return /^(section|div|tr|td|li|p|small|strong|span)(?: |$)/.test(n.s) &&
          !/[{}]|->|\$(?!i\b)/.test(n.s) && n.children.every(inert)
      }
      if(compactLoops&&+args[0]>=32&&children.length===1&&inert(children[0])&&!source.includes('awRow')){
        const id=loops.length
        const marker='awRow'+id
        loops.push([marker,+args[0]])
        const n=children[0]
        emit({...n,s:n.s.replace(/^\w+/,tag=>tag+'.'+marker)},depth,new Map(env).set('i','awRowIndex'),path)
        return
      }
      for(let i=1;i<=+args[0];i++) for(const n of children) emit(n,depth,new Map(env).set('i',String(i)),path)
      return
    }
    if(name==='scene'){
      if(!/^scene [\w-]+$/.test(s)) fail('scene needs a name')
      scenes.push({name:args[0],lines:children.map(n=>n.s.replace(/\$(\w+)/g,(_,k)=>env.get(k)??tokens.get(k)??fail('unknown token')))})
      if(children.some(n=>n.children.length)) fail('scene settings must be one level deep')
      view.push(pad+'canvas.awScene'+(scenes.length-1)+' '+args[0])
      return
    }
    const [base,...classes]=name.split('.')
    if(extraClass) classes.push(extraClass)
    const tag=Object.hasOwn(aliases,base)?aliases[base]:base
    const rules=[[],[],[]]
    if(base==='grid') rules[0].push('display:grid')
    let attrBlock=''
    const rest=[...args]
    const rawRest=rest.join(' ')
    let col=false,font=false
    while(rest.length){
      if(rest[0].startsWith('[')) break
      const parts=/^(?:(md|sm):)?(.+)$/.exec(rest[0])
      const group=parts[1]==='sm'?2:parts[1]?1:0
      let val=parts[2]
      if(group&&/^\d+$/.test(val)) val=(col?'cols:':font?'size:':'')+val
      const rule=utility(val)
      if(!rule) break
      col ||= val.startsWith('cols:')
      font ||= val.startsWith('size')
      rules[group].push(rule)
      rest.shift()
    }
    const afterUtil=rest.join(' ')
    if(/^\[(?:[a-zA-Z][\w-]*=|(?:controls|autoplay|loop|muted|playsinline)(?:[\s\]]))/.test(afterUtil)){
      const closeIdx=afterUtil.indexOf(']')
      if(closeIdx<0) fail('unclosed attribute block')
      attrBlock=afterUtil.slice(0,closeIdx+1)
      const tail=afterUtil.slice(closeIdx+1).trim()
      rest.length=0
      if(tail) rest.push(tail)
    }
    const effects=[]
    let tap
    const nested=[]
    for(const child of children){
      const value=child.s
      let m
      if((m=/^enter fade(?: up:?(\d+))? (\d+)ms$/.exec(value))){
        effects.push(['','animation:awIn '+m[2]+'ms both;--awY:'+(m[1]||0)+'px'])
      }else if((m=/^hover scale:?([\d.]+) (\d+)ms$/.exec(value))&&Number.isFinite(+m[1])){
        effects.push(['','transition:scale '+m[2]+'ms'],[':hover','scale:'+m[1]])
      }else if((m=/^stagger (\d+)ms$/.exec(value))){
        effects.push(['>*','animation:awIn 500ms both;animation-delay:calc(var(--awIndex,0) * '+m[1]+'ms)'])
      }else if((m=/^scroll-timeline (--[\w-]+)$/.exec(value))){
        effects.push(['','view-timeline-name:'+m[1]+';view-timeline-axis:block;overflow:clip'])
      }else if((m=/^scroll parallax\s+(-?[\d.]+)\.\.(-?[\d.]+)(?:\s+on\s+(--[\w-]+))?$/.exec(value))){
        const tl=m[3]||'view()'
        effects.push(['','--awY0:'+m[1]+'px;--awY1:'+m[2]+'px;animation:awScrollRange linear both;animation-timeline:'+tl+';animation-range:entry 0% exit 100%'])
        scrollFx.add('range')
      }else if((m=/^scroll parallax:?([\d.]+)$/.exec(value))&&Number.isFinite(+m[1])){
        effects.push(['','--awShift:'+Math.round(+m[1]*100)+'px;animation:awScroll linear both;animation-timeline:view()'])
      }else if((m=/^scroll zoom\s+([\d.]+)\.\.([\d.]+)(?:\s+on\s+(--[\w-]+))?$/.exec(value))){
        const tl=m[3]||'view()'
        effects.push(['','--awS0:'+m[1]+';--awS1:'+m[2]+';transform-origin:50% 50%;animation:awScrollZoom linear both;animation-timeline:'+tl+';animation-range:entry 10% cover 58%'])
        scrollFx.add('zoom')
      }else if((m=/^scroll glow\s+(#[\da-fA-F]{3,8})\.\.(#[\da-fA-F]{3,8})(?:\s+on\s+(--[\w-]+))?$/.exec(value))){
        const tl=m[3]||'view()'
        effects.push(['','--awC0:'+m[1]+';--awC1:'+m[2]+';animation:awScrollGlow linear both;animation-timeline:'+tl+';animation-range:entry 0% exit 100%'])
        scrollFx.add('glow')
      }else if((m=/^scroll reveal(?:\s+(\d+)px)?(?:\s+on\s+(--[\w-]+))?$/.exec(value))){
        const tl=m[2]||'view()'
        effects.push(['','--awY:'+(m[1]||36)+'px;animation:awScrollReveal linear both;animation-timeline:'+tl+';animation-range:entry 5% cover 38%'])
        scrollFx.add('reveal')
      }else if((m=/^exit fade (\d+)ms$/.exec(value))){
        effects.push(['','transition:opacity '+m[1]+'ms,display '+m[1]+'ms allow-discrete'],['[hidden]','opacity:0'])
      }else if((m=/^tap pulse (\d+)ms$/.exec(value))){
        if(tag!=='button'||+m[1]>10000)fail('tap pulse needs a button and a duration up to 10000ms')
        tap=Number(m[1])
      }else nested.push(child)
    }
    if(tap!==undefined){
      const id='awTap'+tap
      classes.push(id)
      if(!taps.includes(tap)) taps.push(tap)
    }
    if(effects.length) motion=true
    if(rules.some(r=>r.length)||effects.length){
      const key=JSON.stringify([rules,effects])
      if(!styles.has(key)){
        const id='aw'+styles.size
        styles.set(key,id)
        rules.forEach((r,i)=>{
          if(!r.length)return
          const rule='.'+id+'{'+r.join(';')+'}'
          css.push(i?'@media(max-width:'+(i===1?900:600)+'px){'+rule+'}':rule)
        })
        for(const [suffix,body] of effects){
          const rule='.'+id+suffix+'{'+body+'}'
          css.push(body.includes('timeline')?'@supports(animation-timeline:view()){'+rule+'}':rule)
          if(suffix==='>*') css.push('.'+id+'>*{--awIndex:calc(sibling-index() - 1)}')
        }
      }
      classes.push(styles.get(key))
    }
    let content=rest.join(' ')
    const action=/^(.*?)\s*->\s*(\w+)\s*(\+\+|--|=\s*.+)$/.exec(content)
    if(action){
      if(tag!=='button') fail('action requires a button')
      const [,label,target,op]=action
      const id='awClick'+actions.length
      actions.push('on '+id+': '+target+' = '+(op[0]==='='?op.slice(1).trim():target+' '+op[0]+' 1'))
      content='@'+id+' '+label.replace(/^"|"$/g,'')
    }else content=content.replace(/^"|"$/g,'')
    view.push((pad+[tag,...classes].join('.')+(attrBlock?' '+attrBlock:'')+(content?' '+content:'')).trimEnd())
    for(const n of nested) emit(n,depth+1,env,path)
  }
  for(const n of roots) if(!/^(component |token |title |state |on |@)/.test(n.s)) emit(n,0,new Map(),[])
  if(motion){
    let kf='@keyframes awIn{from{opacity:0;translate:0 var(--awY,12px)}}@keyframes awScroll{from{translate:0 var(--awShift)}to{translate:0 calc(-1 * var(--awShift))}}'
    if(scrollFx.has('range')) kf+='@keyframes awScrollRange{from{translate:0 var(--awY0)}to{translate:0 var(--awY1)}}'
    if(scrollFx.has('zoom')) kf+='@keyframes awScrollZoom{0%{scale:var(--awS0)}65%{scale:var(--awS1)}100%{scale:var(--awS1)}}'
    if(scrollFx.has('glow')) kf+='@keyframes awScrollGlow{0%{color:var(--awC0)}45%{color:var(--awC1)}75%{color:var(--awC1)}100%{color:var(--awC0)}}'
    if(scrollFx.has('reveal')) kf+='@keyframes awScrollReveal{from{opacity:0;translate:0 var(--awY)}to{opacity:1;translate:0 0}}'
    css.push(kf,'@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scale:none!important;scroll-behavior:auto!important}}')
  }
  if(scenes.length) css.push('canvas{display:block;width:100%;height:clamp(240px,55vh,720px);touch-action:pan-y}')
  return {source:[...header,...actions,'view',...view,'style',...css].join('\n'),scenes,loops,taps}
}
