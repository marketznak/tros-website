// Procedural geometry, material and rendering, shared by both canvases.
// This file runs as a dedicated worker when the browser can transfer a canvas.
(() => {
  'use strict';
  const PI = Math.PI, TAU = 2 * PI;
  const { sin, cos, floor, max, min, sqrt } = Math;
  const clamp = n => min(1, max(0, n));
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
  const add = (a, b, k) => [a[0]+b[0]*k, a[1]+b[1]*k, a[2]+b[2]*k];
  const unit = a => {
    const r = 1 / sqrt(dot(a,a));
    return [a[0]*r, a[1]*r, a[2]*r];
  };
  const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const rings = 360, sides = 64, stride = 9;

  function trefoil(u) {
    const t=TAU*u;
    return [sin(t)+2*sin(2*t), cos(t)-2*cos(2*t), -1.02*sin(3*t)];
  }

  // Parallel transport keeps the braid from flipping as the tangent turns.
  function makeTube(path=trefoil, radius=0.665, repeats=16, closed=true) {
    const spine = [], frame = [], tangent = [], distance = [0];
    for (let i=0; i<=rings; i++) spine.push(path(i/rings));
    for (let i=0; i<=rings; i++) {
      const prev = spine[i-1] || spine[closed ? rings-1 : 0];
      const next = spine[i+1] || spine[closed ? 1 : rings];
      const t = unit(sub(next,prev));
      tangent.push(t);
      if (i===0) {
        frame.push(unit(cross(t,[0,0,1])));
      } else {
        const n = frame[i-1];
        frame.push(unit(add(n,t,-dot(n,t))));
        const v = sub(spine[i],prev);
        distance.push(distance[i-1]+sqrt(dot(v,v)));
      }
    }
    const twist = closed ? Math.atan2(dot(tangent[0],cross(frame[rings],frame[0])),dot(frame[0],frame[rings])) : 0;
    const data = new Float32Array((rings+1)*(sides+1)*stride);
    const index = new Uint16Array(rings*sides*6);
    let p=0, q=0;
    for (let i=0; i<=rings; i++) {
      const t=tangent[i], a=frame[i], b=cross(t,a), center=spine[i];
      const fraction=distance[i]/distance[rings];
      // Only nearby sections contribute to the contact shadow. It is fixed
      // to the material and can be evaluated once rather than per frame.
      const neighbours=[];
      for (let k=0; k<rings; k+=4) {
        const d=Math.abs(i-k);
        if ((closed ? min(d,rings-d) : d)<21) continue;
        const v=sub(spine[k],center);
        if (dot(v,v)<15) neighbours.push(v);
      }
      for (let j=0; j<=sides; j++) {
        const theta=TAU*j/sides+fraction*twist;
        const n=add([a[0]*cos(theta),a[1]*cos(theta),a[2]*cos(theta)],b,sin(theta));
        const pos=add(center,n,radius);
        let ao=0;
        for (const v of neighbours) {
          const h=dot(n,v);
          if (h<=radius*0.7) continue;
          const l=dot(v,v)+radius*(radius-2*h);
          ao+=(h-radius*0.7)*max(0,1/l-0.09)/l;
        }
        data.set(pos,p); data.set(n,p+3);
        data[p+6]=fraction*repeats;
        data[p+7]=j/sides*2;
        data[p+8]=Math.exp(-ao*0.26*radius/0.665);
        p+=stride;
        if (i<rings && j<sides) {
          const u=i*(sides+1)+j, v=u+sides+1;
          index[q++]=u; index[q++]=u+1; index[q++]=v;
          index[q++]=u+1; index[q++]=v+1; index[q++]=v;
        }
      }
    }
    return {data,index};
  }

  // Two over, two under. The tile stores relief and yarn direction for
  // individual filaments. Mipmaps filter the threads at grazing angles.
  const size=512;
  function weave() {
    const tile=new Uint8ClampedArray(size*size*4);
    let seed=684;
    for (let y=0,p=0; y<size; y++) {
      for (let x=0; x<size; x++) {
        const s=(x+0.5)*16/size, v=(y+0.5)*16/size;
        const a=s+v, b=s-v, i=floor(a), j=floor(b);
        const top=((i+j)&3)<2;
        const across=top ? a : b;
        const along=top ? b : a;
        const phase=top ? (i+b)*0.5 : (a+j-2)*0.5;
        const f=across-floor(across);
        const u=phase-floor(phase);
        const yarn=sin(f*PI);
        const crown=sin(u*PI);
        const thread=f*5+0.125*along+0.08*sin(along*PI);
        const fibre=cos(thread*TAU);
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        const noise=seed/4294967296-0.5;
        const tracer=top ? (i&7)===2 : (j&7)===6;
        const dark=tracer && ((top ? j+2 : i)&4)===0 && (f<0.38 || f>0.62);
        const slope=cos(f*PI)*0.42+sin(thread*TAU)*0.29+noise*0.35;
        const rise=cos(u*PI)*0.44;
        tile[p++]=255*(0.62+0.19*yarn**0.42+0.19*crown**0.45+fibre*0.075+noise*0.17);
        tile[p++]=127+98*(slope+rise);
        tile[p++]=127+98*(top ? slope-rise : rise-slope);
        tile[p++]=dark ? 255 : 0;
      }
    }
    return new Uint8Array(tile.buffer);
  }

  const vertex=`#version 300 es
    layout(location=0) in vec3 point;
    layout(location=1) in vec3 normal;
    layout(location=2) in vec2 yarn;
    layout(location=3) in float occlusion;
    layout(location=4) in vec3 slackPoint;
    layout(location=5) in vec3 slackNormal;
    layout(location=6) in float slackOcclusion;
    uniform float slack;
    uniform mat3 rotation;
    uniform vec3 fit;
    uniform float aspect;
    out vec3 N, P;
    out float shadow;
    out vec2 uv;
    void main() {
      P = rotation*mix(point,slackPoint,slack);
      N = rotation*mix(normal,slackNormal,slack);
      gl_Position=vec4((P.xy-fit.xy)*fit.z*vec2(aspect,1.), -0.18*P.z, 1.);
      uv=yarn;
      shadow=mix(occlusion,slackOcclusion,slack);
    }`;
  const fragment=`#version 300 es
    precision highp float;
    in vec3 N, P;
    in vec2 uv;
    in float shadow;
    uniform sampler2D braid;
    out vec4 color;
    void main(){
      vec4 texel=texture(braid,uv);
      vec3 n=normalize(N);
      vec3 px=dFdx(P), py=dFdy(P);
      vec2 sx=dFdx(uv), sy=dFdy(uv);
      vec3 t=normalize(px*sy.y-py*sx.y);
      vec3 b=normalize(py*sx.x-px*sy.x);
      vec3 m=normalize(n + 0.94*((texel.g-0.5)*t+(texel.b-0.5)*b));
      vec3 light=normalize(vec3(-0.49,0.78,0.68));
      vec3 halfway=normalize(vec3(-0.49,0.78,1.87));
      float soft=clamp(0.42+0.63*dot(light,m),0.,1.);
      float key=clamp(0.35+0.67*dot(light,n),0.,1.);
      float shade=(0.45*soft+0.55*key)*shadow;
      float gloss=pow(max(0.,dot(m,halfway)),15.);
      float rim=pow(1.-clamp(n.z,0.,1.),3.);
      float fuzz=0.1*rim+0.2*gloss;
      vec3 orange=mix(vec3(0.315,0.019,0.002),vec3(1.19,0.32,0.035),pow(shade,0.63));
      vec3 carbon=mix(vec3(0.038,0.025,0.022),vec3(0.163,0.144,0.132),shade);
      vec3 pigment=mix(orange,carbon,texel.a);
      pigment*=texel.r*(0.54+0.48*shadow);
      pigment+=vec3(1.,0.88,0.71)*fuzz*shadow*texel.r;
      color=vec4(pigment,1.);
    }`;

  function glRenderer(gl,mesh,tile,loose) {
    const program=gl.createProgram();
    for (const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
      const shader=gl.createShader(type);
      gl.shaderSource(shader,src);
      gl.compileShader(shader);
      gl.attachShader(program,shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.index,gl.STATIC_DRAW);
    function upload(data,layout) {
      gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
      for (const [loc,dim,offset] of layout) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc,dim,gl.FLOAT,false,stride*4,offset*4);
      }
    }
    upload(mesh.data,[[0,3,0],[1,3,3],[2,2,6],[3,1,8]]);
    if (loose) upload(loose.data,[[4,3,0],[5,3,3],[6,1,8]]);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,size,size,0,gl.RGBA,gl.UNSIGNED_BYTE,tile);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    const rot=gl.getUniformLocation(program,'rotation');
    const fit=gl.getUniformLocation(program,'fit');
    const slack=gl.getUniformLocation(program,'slack');
    const aspect=gl.getUniformLocation(program,'aspect');
    return (matrix,view,tension=0) => {
      const {width,height}=gl.canvas;
      gl.viewport(0,0,width,height);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.uniform1f(aspect,height/width);
      gl.uniform1f(slack,tension);
      gl.uniformMatrix3fv(rot,false,matrix);
      gl.uniform3fv(fit,view);
      gl.drawElements(gl.TRIANGLES,mesh.index.length,gl.UNSIGNED_SHORT,0);
    };
  }

  function rotation(x,y,z) {
    const a=cos(x), b=sin(x), c=cos(y), d=sin(y), e=cos(z), f=sin(z);
    return [c*e,c*f,-d, b*d*e-a*f,b*d*f+a*e,b*c, a*d*e+b*f,a*d*f-b*e,a*c];
  }

  // Frame the actual projection so the complete knot stays in view.
  function bounds(points,r) {
    let x0=10, y0=10, x1=-10, y1=-10;
    for(let i=0;i<points.length;i+=stride*8) {
      const x=r[0]*points[i]+r[3]*points[i+1]+r[6]*points[i+2];
      const y=r[1]*points[i]+r[4]*points[i+1]+r[7]*points[i+2];
      x0=min(x0,x); x1=max(x1,x); y0=min(y0,y); y1=max(y1,y);
    }
    return [(x0+x1)/2,(y0+y1)/2,1.94/max(x1-x0,y1-y0)];
  }

  // A single, software-rendered view for browsers without WebGL. Use the
  // same mesh and weave, with a small depth buffer and per-vertex lighting.
  function drawStill(target, mesh, tile, matrix, view) {
    const ctx=target.getContext('2d');
    const w=target.width, h=target.height, depth=new Float32Array(w*h);
    const frame=ctx.createImageData(w,h), pixels=frame.data;
    const {index,data}=mesh;
    const verts=new Float32Array(data.length);
    const m=matrix;
    for(let i=0; i<data.length; i+=stride) {
      for (let k=0;k<6;k+=3) {
        const j=i+k;
        for(let l=0;l<3;l++) verts[j+l]=data[j]*m[l]+data[j+1]*m[l+3]+data[j+2]*m[l+6];
      }
      verts[i]=(w+(verts[i]-view[0])*view[2]*h)/2;
      verts[i+1]=(1-(verts[i+1]-view[1])*view[2])*h/2;
      verts[i+2]+=5;
      const shade=clamp(0.38-0.31*verts[i+3]+0.48*verts[i+4]+0.42*verts[i+5]);
      const ao=data[i+8];
      verts[i+3]=Math.pow(shade*ao,0.63);
      verts[i+4]=0.54+0.48*ao;
    }
    for (let i=0; i<index.length; i+=3) {
      const a=index[i]*stride,b=index[i+1]*stride,c=index[i+2]*stride;
      const ax=verts[a], ay=verts[a+1], bx=verts[b], by=verts[b+1], cx=verts[c], cy=verts[c+1];
      const area=(bx-ax)*(cy-ay)-(cx-ax)*(by-ay);
      if (area>=0) continue;
      const x0=max(0,floor(min(ax,bx,cx))), x1=min(w-1,max(ax,bx,cx)), y1=min(h-1,max(ay,by,cy));
      for (let y=max(0,floor(min(ay,by,cy)));y<=y1;y++) {
        for (let x=x0;x<=x1;x++) {
          const v=((x-ax)*(cy-ay)-(y-ay)*(cx-ax))/area;
          const t=((bx-ax)*(y-ay)-(by-ay)*(x-ax))/area;
          const u=1-v-t;
          if (min(u,v,t)<-0.0001) continue;
          const z=verts[a+2]*u+verts[b+2]*v+verts[c+2]*t;
          const id=y*w+x;
          if (z<depth[id]) continue;
          depth[id]=z;
          const tx=floor((data[a+6]*u+data[b+6]*v+data[c+6]*t)*size)%size;
          const ty=floor((data[a+7]*u+data[b+7]*v+data[c+7]*t)*size)%size;
          const sample=4*(ty*size+tx);
          const f=verts[a+3]*u+verts[b+3]*v+verts[c+3]*t;
          const value=tile[sample]*(verts[a+4]*u+verts[b+4]*v+verts[c+4]*t);
          const dark=tile[sample+3]>0;
          pixels[id*4]=value*(dark ? 0.05+0.13*f : 0.32+0.92*f);
          pixels[id*4+1]=value*(dark ? 0.035+0.12*f : 0.018+0.34*f);
          pixels[id*4+2]=value*(dark ? 0.025+0.11*f : 0.055*f);
          pixels[id*4+3]=255;
        }
      }
    }
    ctx.putImageData(frame,0,0);
  }


  function makeLoop(slack) {
    return makeTube(t=>{
      const u=(t-0.5)*26;
      return [
        u-(2.53+slack*0.78)*u*Math.exp(-u*u/5.15),
        (1.45+0.12*slack)*cos(u*1.1)*Math.exp(-u*u/12)+0.4*sin(u*0.76),
        0.78*sin(u*0.65)
      ];
    },0.39,26,false);
  }

  let tile;
  function createRenderer(node,id) {
    tile ||= weave();
    const hero=id==='knot';
    const mesh=hero ? makeTube() : makeLoop(0);
    const gl=node.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'low-power'});
    const loose=!hero && gl ? makeLoop(1) : null;
    let render=gl && glRenderer(gl,mesh,tile,loose);
    let lastSize='', latest;
    function paint(state) {
      latest=state;
      const {width,height,progress,pitch,yaw,offset}=state;
      const key=width+','+height;
      if (lastSize!==key) {
        node.width=width;
        node.height=height;
        lastSize=key;
      } else if (!render) return;

      const p=render ? progress : 0;
      const matrix=hero
        ? rotation(0.31+p*0.66+pitch,-0.05+p*1.16+yaw,0.35-p*0.55)
        : rotation(0,0,0);
      const fit=hero ? bounds(mesh.data,matrix) : [offset,0,min(0.48,4.6*height/width)];
      if (render) render(matrix,fit,p);
      else drawStill(node,mesh,tile,matrix,fit);
    }
    if (gl) {
      node.addEventListener('webglcontextlost',e=>e.preventDefault());
      node.addEventListener('webglcontextrestored',()=>{
        render=glRenderer(gl,mesh,tile,loose);
        paint(latest);
      });
    }
    return {paint,interactive:!!gl};
  }

  if (typeof document==='undefined') {
    const views=new Map();
    self.onmessage=({data})=>{
      const {id,node,state}=data;
      if (node) {
        const view=createRenderer(node,id);
        views.set(id,view);
        self.postMessage({id,interactive:view.interactive});
      }
      views.get(id).paint(state);
    };
    self.postMessage({ready:true});
    return;
  }

  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const canvas=document.getElementById('knot');
  const loop=document.getElementById('loop');
  if (!canvas || !loop) return;
  const frozen=canvas.hasAttribute('data-frozen');

  // Defer transfer until worker startup succeeds. file://, blocked workers
  // and older browsers use exactly the same renderer on the main thread.
  function start(worker) {
    const views=new Map();
    let canTilt=false;
    if (worker) worker.onmessage=({data})=>{
      if (data.id==='knot') canTilt=data.interactive;
    };
    function draw(el,state) {
      const id=el.id;
      if (!views.has(id)) {
        if (worker) {
          const node=el.transferControlToOffscreen();
          worker.postMessage({id,node,state},[node]);
          views.set(id,null);
          return;
        }
        const view=createRenderer(el,id);
        views.set(id,view);
        if (el===canvas) canTilt=view.interactive;
      }
      if (worker) worker.postMessage({id,state});
      else views.get(id).paint(state);
    }

    let frame=0, prevTime=0, range=1, size=0, res=0;
    const yaw={value:0,target:0,velocity:0};
    const pitch={value:0,target:0,velocity:0};
    const omega=TAU/0.46;

    // Closed-form critical damping retains velocity when the pointer reverses
    // direction. The two axes settle independently of the display refresh rate.
    function advance(axis,dt,decay) {
      const delta=axis.value-axis.target;
      const c=axis.velocity+omega*delta;
      axis.value=axis.target+(delta+c*dt)*decay;
      axis.velocity=(axis.velocity-omega*c*dt)*decay;
      if (Math.abs(axis.value-axis.target)<0.00005 && Math.abs(axis.velocity)<0.0005) {
        axis.value=axis.target;
        axis.velocity=0;
      } else schedule();
    }
    function paint(now) {
      frame=0;
      if (document.hidden || !res) return;
      let progress=0;
      if (frozen || reduced.matches) {
        yaw.value=yaw.target=yaw.velocity=0;
        pitch.value=pitch.target=pitch.velocity=0;
      } else {
        const dt=min(0.05,max(0,(now-prevTime)/1000));
        const decay=Math.exp(-omega*dt);
        advance(yaw,dt,decay);
        advance(pitch,dt,decay);
        progress=clamp(scrollY/range);
      }
      prevTime=now;
      draw(canvas,{width:res,height:res,progress,pitch:pitch.value,yaw:yaw.value});
    }
    function schedule() {
      if (!frame) frame=requestAnimationFrame(paint);
    }
    function measure() {
      const rect=canvas.getBoundingClientRect();
      size=rect.width;
      range=max(1,rect.bottom+scrollY);
      const scale=min(2,max(1.5,devicePixelRatio));
      res=min(1600,Math.round(size*scale));
      schedule();
    }
    const observer=new ResizeObserver(measure);
    observer.observe(canvas.parentElement);
    function aim(x,y) {
      if (x===yaw.target && y===pitch.target) return;
      if (!frame) prevTime=performance.now();
      yaw.target=x;
      pitch.target=y;
      schedule();
    }
    function rest() {
      aim(0,0);
    }
    // Keep the 3D renderer and responsive sizing even with motion turned off.
    if (!frozen) {
      const hover=matchMedia('(any-hover: hover) and (any-pointer: fine)');
      observer.observe(canvas.closest('.hero'));
      window.addEventListener('scroll',()=>{
        if (!reduced.matches && scrollY<range) schedule();
      },{passive:true});
      canvas.addEventListener('pointermove',e=>{
        if (!canTilt || !hover.matches || reduced.matches || !size || e.pointerType!=='mouse' || e.buttons) return;
        const x=2*clamp(e.offsetX/size)-1;
        const y=2*clamp(e.offsetY/size)-1;
        aim(x*PI/60,y*PI/90);
      },{passive:true});
      canvas.addEventListener('pointerleave',rest);
      canvas.addEventListener('pointercancel',rest);
      window.addEventListener('blur',rest);
      hover.addEventListener('change',rest);
      reduced.addEventListener('change',schedule);
    }
    document.addEventListener('visibilitychange',()=>{
      if (document.hidden) rest();
      else schedule();
    });
    measure();

    // Below the fold, only build the two states of the open loop on approach.
    let inView=false, loopFrame=0;
    function scheduleLoop() {
      if (!inView || loopFrame) return;
      loopFrame=requestAnimationFrame(()=>{
        loopFrame=0;
        if (!inView || document.hidden) return;
        const {top,width:w,height:h}=loop.getBoundingClientRect();
        const ratio=min(2,2560/w);
        const progress=reduced.matches ? 0 : 1-clamp((innerHeight-top)/(h+120));
        draw(loop,{
          width:Math.round(w*ratio),height:Math.round(h*ratio),
          progress,offset:-2.4*clamp((w-480)/640)
        });
      });
    }
    new ResizeObserver(scheduleLoop).observe(loop);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry])=>{
        inView=entry.isIntersecting;
        scheduleLoop();
      },{rootMargin:'320px'}).observe(loop);
    } else {
      inView=true;
      scheduleLoop();
    }
    reduced.addEventListener('change',scheduleLoop);
    window.addEventListener('scroll',()=>{if (!reduced.matches) scheduleLoop()},{passive:true});
  }
  if (location.protocol!=='file:' && canvas.transferControlToOffscreen && window.Worker) {
    try {
      const worker=new Worker(document.currentScript.src);
      worker.onerror=()=>{
        worker.terminate();
        start(null);
      };
      worker.onmessage=({data})=>{
        if (!data.ready) return;
        worker.onerror=null;
        start(worker);
      };
      return;
    } catch { /* No transfer happened, so both canvases are still available. */ }
  }
  start(null);
})();
