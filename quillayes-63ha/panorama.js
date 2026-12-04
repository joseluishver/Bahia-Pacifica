(() => {
  const shots = [
    ['0099', 'Vista hacia el lago', -0.75],
    ['0089', 'Caminos y quebradas', -1.45],
    ['0101', 'Laderas interiores', 0.6]
  ];
  const byId = id => document.getElementById(id);
  const viewer = byId('viewer');
  const canvas = byId('sphere');
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
  const radians = Math.PI / 180;
  let yaw, pitch, fov, selected = 0, frame = 0, ready = false;
  let draw, upload;
  const sourceUrl = id => 'assets/vista-' + id + '.jpg';
  const loads = new Map();
  function loadScene(id) {
    if (!loads.has(id)) {
      const image = new Image();
      const loaded = new Promise((resolve, reject) => {
        image.onload = () => resolve(image);
        image.onerror = () => { loads.delete(id); reject(new Error('Panorama')); };
      });
      loads.set(id, loaded);
      image.src = sourceUrl(id);
    }
    return loads.get(id);
  }

  // A ray per screen pixel, rotated by pitch and yaw, then mapped to longitude and latitude.
  function setupGL(gl) {
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, 'attribute vec2 point; varying vec2 screen; void main(){screen=point;gl_Position=vec4(point,0.,1.);}'],
      [gl.FRAGMENT_SHADER, `precision highp float;
        varying vec2 screen;
        uniform sampler2D photo;
        uniform vec4 camera;
        void main(){
          vec2 p=screen*camera.z*vec2(camera.w,1.);
          float c=cos(camera.y),s=sin(camera.y);
          vec3 ray=normalize(vec3(p.x,p.y*c+s,c-p.y*s));
          float longitude=atan(ray.x,ray.z)+camera.x;
          vec2 uv=vec2(fract(0.5+longitude/6.283185307),0.5-asin(clamp(ray.y,-1.,1.))/3.141592654);
          gl_FragColor=texture2D(photo,uv);
        }`]
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('Shader');
    gl.useProgram(program);
    const vertices = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, 'point');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const camera = gl.getUniformLocation(program, 'camera');
    upload = img => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    draw = () => {
      resize(Math.min(devicePixelRatio || 1, 2));
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform4f(camera, yaw, pitch, Math.tan(fov*radians/2), canvas.width/canvas.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
  }

  function resize(scale) {
    const w=Math.max(1,Math.round(viewer.clientWidth*scale)), h=Math.max(1,Math.round(viewer.clientHeight*scale));
    if(canvas.width!==w || canvas.height!==h){canvas.width=w;canvas.height=h;}
  }

  function setupCPU() {
    const ctx = canvas.getContext('2d');
    let texture, w, h;
    upload = img => {
      w=img.naturalWidth || img.width; h=img.naturalHeight || img.height;
      const buffer=document.createElement('canvas');
      buffer.width=w;buffer.height=h;
      const context=buffer.getContext('2d',{willReadFrequently:true});
      context.drawImage(img,0,0);texture=context.getImageData(0,0,w,h).data;
      buffer.width=buffer.height=1;
    };
    draw = () => {
      resize(Math.min(1,720/viewer.clientWidth));
      const out=ctx.createImageData(canvas.width,canvas.height);
      const pixels=new Uint32Array(out.data.buffer), source=new Uint32Array(texture.buffer);
      const scale=2*Math.tan(fov*radians/2)/canvas.height, c=Math.cos(pitch), s=Math.sin(pitch);
      for(let y=0,i=0;y<canvas.height;y++){
        const dy=(canvas.height/2-y-0.5)*scale, ry=dy*c+s, rz=c-dy*s;
        for(let x=0;x<canvas.width;x++,i++){
          const rx=(x+0.5-canvas.width/2)*scale;
          const u=0.5+(Math.atan2(rx,rz)+yaw)/(2*Math.PI);
          const v=0.5-Math.atan2(ry,Math.sqrt(rx*rx+rz*rz))/Math.PI;
          pixels[i]=source[Math.min(h-1,Math.floor(v*h))*w+Math.floor((u-Math.floor(u))*w)];
        }
      }
      ctx.putImageData(out,0,0);
    };
  }
  const gl=canvas.getContext('webgl',{alpha:false,antialias:false});
  if(gl) setupGL(gl); else setupCPU();
  function paint(){
    if(ready && !frame) frame=requestAnimationFrame(()=>{frame=0;draw();});
  }
  function reset(){
    yaw=shots[selected][2];pitch=-0.16;fov=75;paint();
  }
  const buttons=shots.map(([id,label],i)=>{
    const b=document.createElement('button'), img=new Image(), title=document.createElement('span');
    b.type='button';b.className='scene-button';img.src='assets/thumb-'+id+'.jpg';img.alt='';img.loading='lazy';
    title.textContent=label;b.append(img,title);b.onclick=()=>select(i);byId('scenes').append(b);return b;
  });
  let currentPhoto;
  function applyTrace() {
    const show = byId('trace').checked && selected === 0;
    if (!show) {
      upload(currentPhoto);
    } else {
      const overlay = document.createElement('canvas');
      overlay.width = currentPhoto.naturalWidth;
      overlay.height = currentPhoto.naturalHeight;
      const ctx = overlay.getContext('2d');
      ctx.drawImage(currentPhoto, 0, 0);
      ctx.scale(overlay.width / 1024, overlay.height / 512);
      ctx.beginPath();
      ctx.moveTo(470, 335);
      ctx.bezierCurveTo(507, 324, 529, 319, 546, 320);
      ctx.bezierCurveTo(570, 339, 597, 343, 623, 341);
      ctx.bezierCurveTo(645, 339, 684, 343, 725, 330);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(32,47,29,.75)';
      ctx.stroke();
      ctx.setLineDash([5, 3]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#f7e6af';
      ctx.stroke();
      upload(overlay);
      yaw = 0.55;
      pitch = -0.45;
    }
    paint();
  }
  byId('trace').onchange = applyTrace;
  let generation=0;
  async function select(index){
    byId("traceControl").hidden=true;
    byId("trace").checked=false;
    selected=(index+shots.length)%shots.length;
    const request=++generation,[id,label]=shots[selected];
    buttons.forEach((b,i)=>{b.classList.toggle('active',selected===i);b.setAttribute('aria-pressed',String(i===selected));});
    byId('sceneLabel').textContent='Cargando…';
    const link=byId('panoDownload');link.hidden=true;
    try{
      const image=await loadScene(id);
      if(request!==generation)return;
      currentPhoto=image;
      byId("traceControl").hidden=selected!==0;
      upload(image);
      ready=true;
      reset();
      link.href=sourceUrl(id);
      link.download='Los-Quillayes-'+id+'-360.jpg';
      link.hidden=false;
      byId('sceneLabel').textContent=label;
    }catch{if(request===generation)byId('sceneLabel').textContent='Error al cargar. Vuelve a elegir esta vista.';}
  }
  function zoom(amount){fov=clamp(fov+amount,35,100);paint();}
  byId('plus').onclick=()=>zoom(-8);byId('minus').onclick=()=>zoom(8);byId('reset').onclick=reset;
  byId('prev').onclick=()=>select(selected-1);byId('next').onclick=()=>select(selected+1);
  byId('full').onclick=async()=>{
    if(document.fullscreenElement) return document.exitFullscreen();
    if(viewer.requestFullscreen && !viewer.classList.contains('expanded')){
      try{await viewer.requestFullscreen();return;}catch{}
    }
    viewer.classList.toggle('expanded');paint();
  };
  const pointers=new Map();
  const distance=()=>{const [a,b]=pointers.values();return Math.hypot(a.x-b.x,a.y-b.y);};
  viewer.addEventListener('pointerdown',e=>{
    if(e.target.closest('button')||!ready)return;
    viewer.focus({preventScroll:true});viewer.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  });
  viewer.addEventListener('pointermove',e=>{
    const old=pointers.get(e.pointerId);if(!old)return;
    const previousSpan=pointers.size===2?distance():0;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(previousSpan && distance()>0){zoom(fov*(previousSpan/distance()-1));return;}
    const sensitivity=fov*radians/viewer.clientHeight;
    yaw-=(e.clientX-old.x)*sensitivity;pitch=clamp(pitch+(e.clientY-old.y)*sensitivity,-Math.PI/2,Math.PI/2);paint();
  });
  ['pointerup','pointercancel','lostpointercapture'].forEach(name=>viewer.addEventListener(name,e=>pointers.delete(e.pointerId)));
  viewer.addEventListener('keydown',e=>{
    if(e.key==='Escape'){viewer.classList.remove('expanded');paint();return;}
    if(e.target!==viewer||!ready)return;
    switch(e.key){
      case 'ArrowLeft':yaw-=0.12;break;case 'ArrowRight':yaw+=0.12;break;
      case 'ArrowUp':pitch=Math.min(Math.PI/2,pitch+0.12);break;
      case 'ArrowDown':pitch=Math.max(-Math.PI/2,pitch-0.12);break;
      case '+':zoom(-8);break;case '-':zoom(8);break;default:return;
    }
    e.preventDefault();paint();
  });
  new ResizeObserver(paint).observe(viewer);
  select(0).then(() => {
    for(const [id] of shots.slice(1)) loadScene(id).catch(() => {});
  });
})();
