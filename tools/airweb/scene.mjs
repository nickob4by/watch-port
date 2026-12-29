import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'

function gravity(){
  const dir=mkdtempSync(tmpdir()+'/aw-physics-')
  try{
    execFileSync('air_wasm',[fileURLToPath(new URL('./native/gravity.air',import.meta.url)),'-o',dir+'/g.wasm','--name','drop'])
    return readFileSync(dir+'/g.wasm').toString('base64')
  }finally{rmSync(dir,{recursive:true,force:true})}
}

function mesh(shape){
  const data=[]
  if(shape==='cube'){
    for(let axis=0;axis<3;axis++)for(const side of [-1,1]){
      for(const [x,y] of [[-1,-1],[1,-1],[1,1],[-1,-1],[1,1],[-1,1]]){
        const p=[0,0,0],n=[0,0,0]
        p[axis]=n[axis]=side
        p[(axis+1)%3]=x
        p[(axis+2)%3]=y
        data.push(...p,...n)
      }
    }
  }else{
    for(let i=0;i<32;i++)for(let j=0;j<16;j++){
      for(const [u,v] of [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]]){
        const a=(i+u)*Math.PI/16,b=(j+v)*Math.PI/16
        const p=[Math.cos(a)*Math.sin(b),Math.cos(b),Math.sin(a)*Math.sin(b)]
        data.push(...p,...p)
      }
    }
  }
  return new Float32Array(data)
}

function webgl(canvas,o){
  const gl=canvas.getContext('webgl2',{antialias:true})
  if(!gl)throw Error('WebGL2 unavailable')
  const program=gl.createProgram()
  const shader=(type,source)=>{
    const s=gl.createShader(type)
    gl.shaderSource(s,'#version 300 es\nprecision highp float;\n'+source)
    gl.compileShader(s)
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s))
    gl.attachShader(program,s)
  }
  const particle=o.shape==='particles'
  shader(gl.VERTEX_SHADER,`uniform float time,aspect,fall;
  out float light;
  layout(location=0) in vec3 pos;
  layout(location=1) in vec3 normal;
  void main(){`+(particle?`
    float i=float(gl_VertexID);
    float x=fract(sin(i*13.27)*4321.3),y=fract(sin(i*0.73)*1379.7);
    gl_Position=vec4(fract(x+time*.04)*2.-1.,fract(y-fall+sin(time+x*6.)*.04)*2.-1.,0.,1.);
    gl_PointSize=1.+2.*x;light=.35+.65*y;`:`
    float a=time*6.2831853/float(${o.period})+float(gl_InstanceID);
    float c=cos(a),s=sin(a);
    mat3 rot=mat3(c,0.,s,0.,1.,0.,-s,0.,c)*mat3(1.,0.,0.,0.,.92,.392,0.,-.392,.92);
    vec3 p=rot*pos;
    float grid=ceil(sqrt(float(${o.count})));
    float i=float(gl_InstanceID);
    vec2 cell=(vec2(mod(i,grid),floor(i/grid))+.5)*2.-grid;
    float z=float(${o.camera[2]})-p.z;
    vec2 screen=cell+(p.xy*float(${o.size})-vec2(${o.camera.slice(0,2)}))*2.5/z;
    gl_Position=vec4(screen*vec2(min(1.,1./aspect),min(1.,aspect))/grid,-p.z*.4,1.);
    light=clamp(float(${o.ambient})+.8*max(dot(rot*normal,normalize(vec3(${o.sun}))),0.),0.,1.);`)+ ' }')
  shader(gl.FRAGMENT_SHADER,'in float light;out vec4 color;void main(){color=vec4(vec3('+o.color+')*light,1.);}')
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  let vertices=0
  if(!particle){
    const data=mesh(o.shape)
    vertices=data.length/6
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW)
    for(let i=0;i<2;i++){
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i,3,gl.FLOAT,false,24,i*12)
    }
    gl.enable(gl.DEPTH_TEST)
  }
  const loc=name=>gl.getUniformLocation(program,name)
  const time=loc('time'),aspect=loc('aspect'),fall=loc('fall')
  gl.clearColor(.035,.045,.09,1)
  canvas.dataset.backend='webgl2'
  return (t,y)=>{
    gl.viewport(0,0,canvas.width,canvas.height)
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    gl.uniform1f(time,t)
    gl.uniform1f(aspect,canvas.width/canvas.height)
    gl.uniform1f(fall,y)
    if(particle)gl.drawArrays(gl.POINTS,0,o.count)
    else gl.drawArraysInstanced(gl.TRIANGLES,0,vertices,o.count)
    if(gl.getError()!==gl.NO_ERROR) throw Error('WebGL draw failed')
  }
}

async function gpu(canvas,o){
  const adapter=await navigator.gpu?.requestAdapter()
  if(!adapter)return null
  const device=await adapter.requestDevice()
  const format=navigator.gpu.getPreferredCanvasFormat()
  const module=device.createShaderModule({code:`
    @group(0) @binding(0) var<uniform> u: vec2f;
    @vertex fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
      let i=f32(index);
      let x=fract(sin(i*13.27)*4321.3);
      let y=fract(sin(i*.73)*1379.7);
      return vec4f(fract(x+u.x*.04)*2.-1.,fract(y-u.y+sin(u.x+x*6.)*.04)*2.-1.,0.,1.);
    }
    @fragment fn fs() -> @location(0) vec4f {return vec4f(${o.color},1.);}
  `})
  const pipeline=await device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'vs'},fragment:{module,entryPoint:'fs',targets:[{format}]},primitive:{topology:'point-list'}})
  const buf=device.createBuffer({size:8,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:buf}}]})
  const ctx=canvas.getContext('webgpu')
  ctx.configure({device,format})
  canvas.dataset.backend='webgpu'
  return (t,y)=>{
    device.queue.writeBuffer(buf,0,new Float32Array([t,y]))
    const encoder=device.createCommandEncoder()
    const pass=encoder.beginRenderPass({colorAttachments:[{view:ctx.getCurrentTexture().createView(),clearValue:[.035,.045,.09,1],loadOp:'clear',storeOp:'store'}]})
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,group)
    pass.draw(o.count)
    pass.end()
    device.queue.submit([encoder.finish()])
  }
}

async function start(canvas,o,drop){
  try{
    const reduced=matchMedia('(prefers-reduced-motion:reduce)')
    const draw=(o.backend==='webgpu'&&await gpu(canvas,o).catch(()=>null))||webgl(canvas,o)
    let frame,angle=0
    function render(ms){
      const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight)
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
      const t=reduced.matches?0:ms/1000
      draw(t+angle,drop?drop(t,o.gravity)%1:0)
      if(!reduced.matches)frame=requestAnimationFrame(render)
    }
    function restart(){cancelAnimationFrame(frame);render(performance.now())}
    new ResizeObserver(restart).observe(canvas)
    reduced.addEventListener('change',restart)
    canvas.onpointermove=e=>{if(e.buttons){angle+=e.movementX*.01;restart()}}
    restart()
  }catch(e){canvas.dataset.backend='error';canvas.replaceWith(document.createTextNode(e.message));console.error(e)}
}

export function renderScenes(scenes){
  if(!scenes.length)return ''
  const configs=scenes.map(({name,lines})=>{
    const o={camera:[0,0,5],sun:[1,2,3],ambient:.25,color:[.45,.33,1],period:6,size:1,gravity:0,backend:'webgl2',count:1}
    for(const line of lines){
      const [key,...a]=line.split(/\s+/)
      const v=Number(a[0])
      if(['sphere','cube','particles'].includes(key)&&!o.shape&&a.length<=1){
        o.shape=key;o.count=Number(a[0]??1)
        if(!Number.isInteger(o.count)||o.count<1||o.count>({sphere:256,cube:4096,particles:500000})[key])throw Error('scene count out of range')
      }else if(['camera','sun'].includes(key)&&a.length===3&&a.every(n=>Math.abs(+n)<=100)&&
        (key==='camera'?+a[2]>2:a.some(n=>+n!==0)))o[key]=a.map(Number)
      else if(['size','ambient','gravity','period'].includes(key)&&a.length===1&&v>=0&&v<=100&&(key!=='period'||v>0))o[key]=v
      else if(key==='color'&&a.length===1&&/^#[\da-f]{6}$/i.test(a[0]))o.color=a[0].slice(1).match(/../g).map(h=>parseInt(h,16)/255)
      else if(/^backend web(gpu|gl2)$/.test(line))o.backend=a[0]
      else throw Error('invalid scene directive '+line)
    }
    if(!o.shape||((o.backend==='webgpu'||o.gravity)&&o.shape!=='particles'))throw Error('expected a shape, WebGPU and gravity require particles')
    return o
  })
  const physics=configs.some(o=>o.gravity)?'new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob("'+gravity()+'"),c=>c.charCodeAt(0)))).exports.drop':'null'
  return '<script>{'+(configs.some(o=>o.shape!=='particles')?mesh.toString():'')+webgl.toString()+(configs.some(o=>o.backend==='webgpu')?gpu.toString():'')+start.toString()+';const drop='+physics+';'+JSON.stringify(configs)+'.forEach((o,i)=>start(document.querySelector(".awScene"+i),o,drop))}</script>'
}
