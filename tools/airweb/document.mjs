// The document dialect keeps lexical markup intact, including whitespace in text,
// script and style. Rebuilding never needs a browser or a network connection.
const single=new Set('area base br col embed hr img input link meta param source track wbr'.split(' '))
const opaque=new Set('script style textarea title iframe xmp noembed noframes'.split(' '))
const tagName=/^[a-zA-Z][a-zA-Z0-9:_-]*/
function endTagAt(html,i){
  let quote=''
  for(;i<html.length;i++){
    const c=html[i]
    if(quote){if(c===quote)quote=''}
    else if(c==='"'||c==="'")quote=c
    else if(c==='>')return i+1
  }
  return -1
}
export function importDocument(html){
  const lines=['document'],stack=[]
  const line=s=>lines.push('  '.repeat(stack.length)+s)
  function literal(value){
    if(!value)return
    // Quoted text preserves entities and whitespace without re-escaping.
    for(const part of value.match(/[^\n]*\n|[^\n]+$/g)||[])line('| '+JSON.stringify(part))
  }
  let i=0
  while(i<html.length){
    if(html[i]!=='<'){
      const next=html.indexOf('<',i)
      literal(html.slice(i,next<0?html.length:next))
      i=next<0?html.length:next
      continue
    }
    if(html.startsWith('<!--',i)){
      const end=html.indexOf('-->',i+4)
      literal(html.slice(i,end<0?html.length:end+3))
      i=end<0?html.length:end+3
      continue
    }
    const start=i
    const name=tagName.exec(html.slice(i+1))?.[0]
    if(!name&&!['!','/','?'].includes(html[i+1])){literal('<');i++;continue}
    const end=endTagAt(html,i+1)
    if(end<0){literal(html.slice(i));break}
    i=end
    const raw=html.slice(start,i)
    if(raw.startsWith('</')){
      const index=stack.findLastIndex(t=>raw==='</'+t.name+'>')
      if(index<0)literal(raw)
      else{
        while(stack.length-1>index)lines[stack.pop().at]+=' !open'
        stack.pop()
      }
      continue
    }
    if(!name){literal(raw);continue}
    const tag=name.toLowerCase()
    const attrs=raw.slice(1+name.length,-1)
    const simple=/^ class="[a-zA-Z0-9_-]+(?: [a-zA-Z0-9_-]+)*"$/.test(attrs)
    const at=lines.length
    line(name+(simple?'.'+attrs.slice(8,-1).split(' ').join('.'):attrs?' '+JSON.stringify(attrs):''))
    if(single.has(tag)||raw.endsWith('/>'))continue
    if(stack.length>=256)throw Error('document nesting exceeds 256 levels')
    stack.push({name,at})
    if(opaque.has(tag)){
      const closing=new RegExp('</'+name+'(?=[\\s/>])','ig')
      closing.lastIndex=i
      const next=closing.exec(html)?.index??html.length
      literal(html.slice(i,next))
      i=next
    }
  }
  for(const {at} of stack)lines[at]+=' !open'
  const source=lines.join('\n')+'\n'
  if(compileDocument(source)!==html)throw Error('document round-trip mismatch')
  return source
}

export function compileDocument(source){
  const stack=[],out=[]
  const lines=source.split(/\r?\n/)
  if(lines.shift()!=='document')throw Error('expected document header')
  function close(depth){
    while(stack.length>depth)out.push(stack.pop())
  }
  for(const [index,raw] of lines.entries()){
    if(!raw.trim())continue
    const s=raw.trimStart(),depth=(raw.length-s.length)/2
    const error=msg=>{throw Error('line '+(index+2)+' — '+msg)}
    if(!Number.isInteger(depth)||depth>stack.length||raw.includes('\t'))error('invalid document indentation')
    close(depth)
    function str(value){
      let result
      try{result=JSON.parse(value)}catch{error('expected a quoted string')}
      if(typeof result!=='string')error('expected a quoted string')
      return result
    }
    if(s.startsWith('| ')){out.push(str(s.slice(2)));continue}
    const m=/^([a-zA-Z][\w:-]*)((?:\.[\w-]+)*)(?: (".*"))?( !open)?$/.exec(s)
    if(!m)error('invalid document element')
    const [,name,classes,attrs,open]=m
    const tail=(classes?' class="'+classes.slice(1).replaceAll('.',' ')+'"':'')+(attrs?str(attrs):'')
    out.push('<'+name+tail+'>')
    if(!single.has(name.toLowerCase())&&!tail.endsWith('/'))stack.push(open?'':'</'+name+'>')
  }
  close(0)
  return out.join('')
}
