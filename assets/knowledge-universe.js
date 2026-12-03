(()=>{
const initializeKnowledgeUniverse=()=>{
  const hero=document.querySelector('.home-page .home-hero');
  const environment=window.MHEnvironment;
  if(!hero||!environment)return;
  createCampusTour(hero,environment);
  if(!environment.state.enabled)return;

  const stage=document.createElement('div');
  stage.className='knowledge-universe';
  stage.setAttribute('aria-hidden','true');
  const canvas=document.createElement('canvas');
  canvas.className='knowledge-universe-canvas';
  canvas.setAttribute('aria-hidden','true');
  stage.append(canvas);

  const controls=document.createElement('div');
  controls.className='knowledge-universe-controls';
  controls.setAttribute('role','group');
  controls.setAttribute('aria-label','Explore the learning illustration');
  const status=document.createElement('span');
  status.className='knowledge-universe-status';
  status.setAttribute('aria-hidden','true');
  const liveStatus=document.createElement('span');
  liveStatus.className='knowledge-universe-sr-only';
  liveStatus.setAttribute('aria-live','polite');
  liveStatus.setAttribute('aria-atomic','true');
  const cycle=document.createElement('button');
  cycle.type='button';
  cycle.className='knowledge-universe-cycle';
  cycle.setAttribute('aria-label','Change the learning illustration');
  cycle.title='Change the learning illustration';
  cycle.textContent='↻';
  controls.append(status,liveStatus,cycle);
  hero.append(stage,controls);

  const gl=canvas.getContext('webgl',{
    alpha:true,
    antialias:false,
    depth:false,
    powerPreference:'low-power',
    preserveDrawingBuffer:false
  });
  if(!gl){
    console.warn('The learning universe needs WebGL; the existing hero remains available.');
    stage.remove();
    controls.remove();
    return;
  }

  const mobileViewport=window.matchMedia('(max-width: 700px)');
  const particleCount=mobileViewport.matches?420:920;
  const forms=[
    {label:'Orbit of ideas',paths:makeOrbit()},
    {label:'Open book',paths:makeBook()},
    {label:'Knowledge tree',paths:makeTree()},
    {label:'Campus wireframe concept',paths:makeCampus(false)},
    {label:'Campus detail concept',paths:makeCampus(true)}
  ].map((form,index)=>({label:form.label,points:samplePaths(form.paths,particleCount,31+index*19)}));
  const state={form:0};
  let currentFrom=-1;
  let currentTo=-1;
  let manualUntil=0;
  let formTween=null;
  let lastTrailAt=0;
  const trails=[];
  const maxTrail=48;
  const sceneBuffers={from:gl.createBuffer(),to:gl.createBuffer(),seed:gl.createBuffer()};
  const trailBuffers={from:gl.createBuffer(),to:gl.createBuffer(),seed:gl.createBuffer()};
  const random=seededRandom(4729);
  const seeds=new Float32Array(particleCount);
  for(let i=0;i<particleCount;i++)seeds[i]=.45+random()*.55;
  const stateUniforms={};
  const shapes=forms.map(form=>form.points);
  const sceneStatus=()=>{
    const index=((Math.round(state.form)%forms.length)+forms.length)%forms.length;
    status.textContent=`${String(index+1).padStart(2,'0')} / ${forms[index].label}`;
    return index;
  };

  try{
    const program=createProgram(gl,vertexShader,fragmentShader);
    gl.useProgram(program);
    const attributes={
      from:gl.getAttribLocation(program,'aFrom'),
      to:gl.getAttribLocation(program,'aTo'),
      seed:gl.getAttribLocation(program,'aSeed')
    };
    const uniforms=[
      'uMorph','uTime','uDpr','uLight','uPointer','uPointerStrength',
      'uScene','uTrailMode'
    ];
    uniforms.forEach(name=>stateUniforms[name]=gl.getUniformLocation(program,name));
    if(Object.values(attributes).some(value=>value<0)||Object.values(stateUniforms).some(value=>value===null)){
      throw new Error('The WebGL shader did not expose its expected attributes and uniforms.');
    }

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA,gl.ONE);
    gl.clearColor(0,0,0,0);

    const setAttribute=(buffer,location,data,usage=gl.STATIC_DRAW)=>{
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,data,usage);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location,location===attributes.seed?1:3,gl.FLOAT,false,0,0);
    };
    const updateShapeBuffers=(fromIndex,toIndex)=>{
      if(fromIndex===currentFrom&&toIndex===currentTo)return;
      setAttribute(sceneBuffers.from,attributes.from,shapes[fromIndex]);
      setAttribute(sceneBuffers.to,attributes.to,shapes[toIndex]);
      setAttribute(sceneBuffers.seed,attributes.seed,seeds);
      currentFrom=fromIndex;
      currentTo=toIndex;
    };
    const resize=()=>{
      const bounds=hero.getBoundingClientRect();
      const mobile=mobileViewport.matches;
      const ratio=Math.min(window.devicePixelRatio||1,mobile?1:1.35);
      canvas.width=Math.max(1,Math.round(bounds.width*ratio));
      canvas.height=Math.max(1,Math.round(bounds.height*ratio));
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.uniform1f(stateUniforms.uDpr,ratio);
      gl.uniform4f(stateUniforms.uScene,mobile ? .48 : .34,mobile ? .34 : .53,mobile ? 0 : .44,mobile ? -.61 : 0);
    };

    const render=detail=>{
      if(!detail.enabled)return;
      const {now,delta,reducedMotion,pointer,theme,settings}=detail;
      const bounds=hero.getBoundingClientRect();
      if(bounds.bottom<0||bounds.top>window.innerHeight)return;

      if(formTween){
        if(reducedMotion){
          state.form=formTween.target;
          formTween=null;
          updateStatus(true);
        }else{
          const progress=Math.min(1,(now-formTween.start)/formTween.duration);
          const eased=progress<.5?4*progress*progress*progress:1-Math.pow(-2*progress+2,3)/2;
          state.form=formTween.from+(formTween.target-formTween.from)*eased;
          updateStatus(false);
          if(progress===1){
            formTween=null;
            updateStatus(true);
          }
        }
      }else if(!reducedMotion&&now>=manualUntil){
        const progress=Math.max(0,Math.min(1,-bounds.top/Math.max(1,bounds.height)));
        state.form=progress*(forms.length-1);
        updateStatus(false);
      }

      const pointerX=(pointer.x-bounds.left)/Math.max(1,bounds.width)*2-1;
      const pointerY=1-(pointer.y-bounds.top)/Math.max(1,bounds.height)*2;
      const pointerActive=pointer.active
        &&pointer.x>=bounds.left&&pointer.x<=bounds.right
        &&pointer.y>=bounds.top&&pointer.y<=bounds.bottom;
      trails.forEach(trail=>trail.life-=delta*1.35);
      while(trails.length&&trails[0].life<=0)trails.shift();

      const wrapped=((state.form%forms.length)+forms.length)%forms.length;
      const fromIndex=Math.floor(wrapped);
      const toIndex=(fromIndex+1)%forms.length;
      updateShapeBuffers(fromIndex,toIndex);
      gl.uniform1f(stateUniforms.uMorph,wrapped-fromIndex);
      gl.uniform1f(stateUniforms.uTime,detail.time);
      gl.uniform2f(stateUniforms.uPointer,pointerX,pointerY);
      gl.uniform1f(stateUniforms.uPointerStrength,pointerActive ? 0.9*settings.threeDEffectIntensity : 0);
      gl.uniform1f(stateUniforms.uTrailMode,0);
      gl.uniform1f(stateUniforms.uLight,theme==='light'?1:0);
      const mobile=mobileViewport.matches;
      gl.uniform4f(stateUniforms.uScene,mobile ? .48 : .34,mobile ? .34 : .53,mobile ? 0 : .44,mobile ? -.61 : 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.POINTS,0,particleCount);

      if(trails.length){
        const trailPositions=new Float32Array(trails.length*3);
        const trailSeeds=new Float32Array(trails.length);
        trails.forEach((trail,index)=>{
          trailPositions.set([trail.x,trail.y,trail.z],index*3);
          trailSeeds[index]=trail.life;
        });
        setAttribute(trailBuffers.from,attributes.from,trailPositions,gl.DYNAMIC_DRAW);
        setAttribute(trailBuffers.to,attributes.to,trailPositions,gl.DYNAMIC_DRAW);
        setAttribute(trailBuffers.seed,attributes.seed,trailSeeds,gl.DYNAMIC_DRAW);
        gl.uniform1f(stateUniforms.uMorph,0);
        gl.uniform1f(stateUniforms.uTrailMode,1);
        gl.uniform1f(stateUniforms.uPointerStrength,0);
        gl.uniform4f(stateUniforms.uScene,1,1,0,0);
        gl.drawArrays(gl.POINTS,0,trails.length);
        currentFrom=-1;
        currentTo=-1;
      }
    };
    const updateStatus=announce=>{
      const index=sceneStatus();
      if(announce)liveStatus.textContent=`The illustration is now showing ${forms[index].label}.`;
    };
    const animateNext=()=>{
      const target=Math.floor(state.form+1.001);
      if(environment.state.reducedMotion||!environment.state.enabled){
        state.form=target;
        manualUntil=0;
        updateStatus(true);
        environment.requestRender();
        return;
      }
      const duration=950/environment.settings.animationSpeed;
      formTween={from:state.form,target,start:performance.now(),duration};
      manualUntil=performance.now()+duration+300;
      environment.setState('discovery',{duration:Math.max(950,duration+400)});
    };

    const addTrail=event=>{
      if(environment.state.reducedMotion||!environment.state.enabled||(event.pointerType==='mouse'&&event.buttons!==0))return;
      const bounds=hero.getBoundingClientRect();
      if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)return;
      const now=performance.now();
      if(now-lastTrailAt<18)return;
      const x=(event.clientX-bounds.left)/bounds.width*2-1;
      const y=1-(event.clientY-bounds.top)/bounds.height*2;
      const previous=trails[trails.length-1];
      if(previous&&Math.hypot(previous.x-x,previous.y-y)<.035)return;
      trails.push({x,y,z:.08,life:1});
      if(trails.length>maxTrail)trails.shift();
      lastTrailAt=now;
    };

    updateStatus(false);
    let unregisterEffect=()=>{};
    let removePointerMove=()=>{};
    let removePointerDown=()=>{};
    const effect={
      render,
      resize,
      destroy:()=>{
        removePointerMove();
        removePointerDown();
        stage.remove();
        controls.remove();
        if(!gl.isContextLost()){
          Object.values(sceneBuffers).concat(Object.values(trailBuffers)).forEach(buffer=>gl.deleteBuffer(buffer));
          gl.deleteProgram(program);
        }
      }
    };
    cycle.addEventListener('click',animateNext);
    removePointerMove=environment.subscribe('pointermove',detail=>addTrail(detail.event));
    removePointerDown=environment.subscribe('pointerdown',detail=>addTrail(detail.event));
    unregisterEffect=environment.registerEffect(effect);

    canvas.addEventListener('webglcontextlost',event=>{
      event.preventDefault();
      unregisterEffect();
      console.warn('The learning universe paused after its WebGL context was lost.');
    });
  }catch(error){
    console.warn('The learning universe could not initialize; the original homepage remains available.',error);
    stage.remove();
    controls.remove();
  }
};

function createCampusTour(hero,environment){
  if(document.getElementById('campus-tour'))return;
  const section=document.createElement('section');
  section.id='campus-tour';
  section.className='campus-tour-section';
  section.setAttribute('aria-labelledby','campus-tour-heading');
  section.innerHTML=`
    <div class="container">
      <div class="campus-tour-intro">
        <p class="campus-tour-kicker">PHOTO-BASED VIRTUAL TOUR</p>
        <h2 id="campus-tour-heading">Explore the school exterior in 3D</h2>
        <p>Move your pointer across the photo or choose a viewpoint to explore the campus image.</p>
      </div>
      <div class="campus-tour-layout">
        <div class="campus-tour-viewer" role="group" aria-label="Interactive 3D view of the school exterior">
          <div class="campus-tour-camera">
            <div class="campus-tour-photo-plane">
              <img src="imag/school.imag.png.png" alt="Exterior of Muslim Hands School of Excellence" loading="lazy" decoding="async">
              <button class="campus-tour-hotspot" type="button" data-tour-stop="1" style="--tour-x:51%;--tour-y:79%" aria-label="Zoom in on the school entrance">01</button>
              <button class="campus-tour-hotspot" type="button" data-tour-stop="2" style="--tour-x:55%;--tour-y:57%" aria-label="Zoom in on the school sign">02</button>
            </div>
          </div>
          <span class="campus-tour-photo-label">MUSLIM HANDS SCHOOL · EXTERIOR PHOTO</span>
        </div>
        <div class="campus-tour-panel">
          <p class="campus-tour-panel-kicker">CHOOSE A VIEWPOINT</p>
          <h3 class="campus-tour-stop-title">Campus exterior</h3>
          <p class="campus-tour-stop-description" role="status" aria-live="polite">A full view of the school's exterior.</p>
          <div class="campus-tour-stop-list" role="group" aria-label="Campus photo tour viewpoints">
            <button type="button" class="campus-tour-stop" data-tour-stop="0" aria-pressed="true"><span>01</span> Full exterior</button>
            <button type="button" class="campus-tour-stop" data-tour-stop="1" aria-pressed="false"><span>02</span> Main entrance</button>
            <button type="button" class="campus-tour-stop" data-tour-stop="2" aria-pressed="false"><span>03</span> School sign</button>
          </div>
          <p class="campus-tour-note">This interactive preview uses the available exterior photo; indoor and 360° views need additional school photos.</p>
        </div>
      </div>
    </div>`;
  const about=document.querySelector('.home-about');
  if(about)about.after(section);
  else hero.after(section);

  const viewer=section.querySelector('.campus-tour-viewer');
  const camera=section.querySelector('.campus-tour-camera');
  const image=section.querySelector('.campus-tour-photo-plane img');
  const title=section.querySelector('.campus-tour-stop-title');
  const description=section.querySelector('.campus-tour-stop-description');
  const controls=Array.from(section.querySelectorAll('[data-tour-stop]'));
  const stops=[
    {title:'Campus exterior',description:"A full view of the school's exterior.",zoom:1,origin:'50% 50%'},
    {title:'Main entrance',description:'Closer view of the main entrance shown in the photo.',zoom:1.75,origin:'51% 79%'},
    {title:'School sign',description:'Closer view of the school sign shown on the facade.',zoom:1.85,origin:'55% 57%'}
  ];
  const selectStop=index=>{
    const stop=stops[index];
    if(!stop)return;
    viewer.dataset.tourStop=String(index);
    image.style.setProperty('--tour-zoom',String(stop.zoom));
    image.style.transformOrigin=stop.origin;
    title.textContent=stop.title;
    description.textContent=stop.description;
    controls.forEach(control=>control.setAttribute('aria-pressed',String(Number(control.dataset.tourStop)===index)));
    if(environment.state.enabled&&!environment.state.reducedMotion){
      environment.setState('discovery',{duration:900});
    }
  };
  controls.forEach(control=>control.addEventListener('click',()=>selectStop(Number(control.dataset.tourStop))));

  environment.registerEffect({
    render(detail){
      const {pointer,settings}=detail;
      const bounds=viewer.getBoundingClientRect();
      const active=detail.enabled&&!detail.reducedMotion&&settings.threeDEffectIntensity>0
        &&pointer.active&&pointer.x>=bounds.left&&pointer.x<=bounds.right
        &&pointer.y>=bounds.top&&pointer.y<=bounds.bottom;
      if(!active){
        camera.style.setProperty('--tour-rotate-x','0deg');
        camera.style.setProperty('--tour-rotate-y','0deg');
        return;
      }
      const x=(pointer.x-bounds.left)/Math.max(1,bounds.width)-.5;
      const y=(pointer.y-bounds.top)/Math.max(1,bounds.height)-.5;
      const strength=3*settings.threeDEffectIntensity;
      camera.style.setProperty('--tour-rotate-x',`${(-y*strength).toFixed(2)}deg`);
      camera.style.setProperty('--tour-rotate-y',`${(x*strength).toFixed(2)}deg`);
    },
    destroy:()=>section.remove()
  });
}

function createProgram(gl,vertexSource,fragmentSource){
  const compile=(type,source)=>{
    const shader=gl.createShader(type);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){
      const message=gl.getShaderInfoLog(shader)||'Unknown shader compilation error.';
      gl.deleteShader(shader);
      throw new Error(message);
    }
    return shader;
  };
  const program=gl.createProgram();
  const vertex=compile(gl.VERTEX_SHADER,vertexSource);
  const fragment=compile(gl.FRAGMENT_SHADER,fragmentSource);
  gl.attachShader(program,vertex);
  gl.attachShader(program,fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
    const message=gl.getProgramInfoLog(program)||'Unknown shader linking error.';
    gl.deleteProgram(program);
    throw new Error(message);
  }
  return program;
}

function seededRandom(seed){
  let value=seed>>>0;
  return ()=>{
    value+=0x6D2B79F5;
    let result=value;
    result=Math.imul(result^result>>>15,result|1);
    result^=result+Math.imul(result^result>>>7,result|61);
    return ((result^result>>>14)>>>0)/4294967296;
  };
}

function samplePaths(paths,count,seed){
  const random=seededRandom(seed);
  const segments=[];
  let total=0;
  paths.forEach(path=>{
    for(let i=1;i<path.length;i++){
      const start=path[i-1];
      const end=path[i];
      const length=Math.hypot(end[0]-start[0],end[1]-start[1],end[2]-start[2]);
      if(length<.0001)continue;
      segments.push({start,end,length,offset:total});
      total+=length;
    }
  });
  const points=new Float32Array(count*3);
  if(!segments.length)return points;
  for(let i=0;i<count;i++){
    const distance=((i+random())/count)*total;
    let segment=segments[segments.length-1];
    for(const candidate of segments){
      if(distance<=candidate.offset+candidate.length){segment=candidate;break;}
    }
    const amount=Math.max(0,Math.min(1,(distance-segment.offset)/segment.length));
    const noise=(random()-.5)*.012;
    const pointIndex=i*3;
    points[pointIndex]=segment.start[0]+(segment.end[0]-segment.start[0])*amount+noise;
    points[pointIndex+1]=segment.start[1]+(segment.end[1]-segment.start[1])*amount+noise;
    points[pointIndex+2]=segment.start[2]+(segment.end[2]-segment.start[2])*amount+noise;
  }
  return points;
}

function linePath(start,end,steps=18){
  return Array.from({length:steps+1},(_,index)=>{
    const amount=index/steps;
    return [
      start[0]+(end[0]-start[0])*amount,
      start[1]+(end[1]-start[1])*amount,
      start[2]+(end[2]-start[2])*amount
    ];
  });
}

function ellipsePath(centerX,centerY,radiusX,radiusY,radiusZ=0,steps=96,phase=0){
  return Array.from({length:steps+1},(_,index)=>{
    const angle=index/steps*Math.PI*2;
    return [
      centerX+Math.cos(angle)*radiusX,
      centerY+Math.sin(angle)*radiusY,
      Math.sin(angle*2+phase)*radiusZ
    ];
  });
}

function makeOrbit(){
  return [
    ellipsePath(0,0,.92,.58,.36,150,0),
    ellipsePath(0,0,.72,.92,.2,150,1.2),
    ellipsePath(0,0,.3,.3,.04,64,.4),
    linePath([-.78,.66,-.16],[.78,-.66,.16],90),
    linePath([-.78,-.66,.16],[.78,.66,-.16],90)
  ];
}

function makeBook(){
  return [
    [[-.94,-.66,0],[-.86,.68,0],[-.12,.84,.05],[-.08,-.46,.06],[-.94,-.66,0]],
    [[.94,-.66,0],[.86,.68,0],[.12,.84,.05],[.08,-.46,.06],[.94,-.66,0]],
    linePath([-.05,-.51,0],[-.05,.86,0],48),
    linePath([.05,-.51,0],[.05,.86,0],48),
    ...[-.32,-.05,.22,.46].flatMap(y=>[
      linePath([-.75,y,.02],[-.2,y+.08,.03],34),
      linePath([.2,y+.08,.03],[.75,y,.02],34)
    ]),
    ellipsePath(0,-.68,.94,.12,.02,80,.2)
  ];
}

function makeTree(){
  const paths=[
    linePath([0,-.9,0],[0,.32,0],56),
    linePath([0,-.32,0],[-.62,.38,.04],42),
    linePath([0,-.12,0],[.62,.56,-.04],42),
    linePath([0,.14,0],[-.4,.78,-.06],36),
    linePath([0,.12,0],[.38,.83,.06],36),
    linePath([-.62,.38,.04],[-.8,.64,.02],24),
    linePath([.62,.56,-.04],[.82,.75,-.02],24),
    linePath([-.4,.78,-.06],[-.56,.94,-.04],20),
    linePath([.38,.83,.06],[.54,.96,.04],20),
    linePath([-.3,-.88,0],[.3,-.88,0],20)
  ];
  [[-.62,.48],[.62,.63],[-.4,.84],[.4,.88],[0,.55],[-.78,.7],[.8,.8]].forEach(([x,y],index)=>{
    paths.push(ellipsePath(x,y,.19,.16,.08,48,index*.55));
  });
  return paths;
}

function makeCampus(detailed){
  const paths=[
    [[-.86,-.58,-.16],[-.86,.18,-.16],[-.5,.75,-.16],[.5,.75,-.16],[.86,.18,-.16],[.86,-.58,-.16],[-.86,-.58,-.16]],
    [[-.86,-.58,.18],[-.86,.18,.18],[-.5,.75,.18],[.5,.75,.18],[.86,.18,.18],[.86,-.58,.18],[-.86,-.58,.18]],
    linePath([-.86,-.58,-.16],[-.86,-.58,.18],14),
    linePath([.86,-.58,-.16],[.86,-.58,.18],14),
    linePath([-.86,.18,-.16],[-.86,.18,.18],14),
    linePath([.86,.18,-.16],[.86,.18,.18],14),
    linePath([-.5,.75,-.16],[-.5,.75,.18],12),
    linePath([.5,.75,-.16],[.5,.75,.18],12),
    [[-.24,-.58,.2],[-.24,.38,.2],[0,.64,.2],[.24,.38,.2],[.24,-.58,.2]],
    linePath([-.72,.05,.22],[.72,.05,.22],28),
    linePath([-.78,-.58,.22],[.78,-.58,.22],28)
  ];
  for(let x=-.7;x<=.71;x+=.23){
    paths.push(linePath([x,-.55,.2],[x,.0,.2],20));
    paths.push(linePath([x,-.55,-.18],[x,.0,-.18],20));
  }
  for(let x=-.77;x<=.78;x+=.12)paths.push(linePath([x,-.58,.22],[x,-.58,.3],7));
  if(detailed){
    for(let x=-.76;x<=.77;x+=.085){
      for(let y=-.42;y<=-.04;y+=.095){
        paths.push(linePath([x,y,.205],[x+.035,y,.205],3));
      }
    }
    for(let x=-.82;x<=.83;x+=.13){
      paths.push(linePath([x,.18,.2],[x,.26,.2],5));
    }
    paths.push(ellipsePath(0,.1,.13,.17,.02,48,.3));
    paths.push(ellipsePath(0,-.72,.95,.1,.03,100,.4));
  }
  return paths;
}

const vertexShader=`
attribute vec3 aFrom;
attribute vec3 aTo;
attribute float aSeed;
uniform float uMorph;
uniform float uTime;
uniform float uDpr;
uniform float uLight;
uniform vec2 uPointer;
uniform float uPointerStrength;
uniform vec4 uScene;
uniform float uTrailMode;
varying vec3 vColor;
varying float vAlpha;
void main(){
  vec3 point=mix(aFrom,aTo,uMorph);
  float rotation=uTime*.1;
  float cosine=cos(rotation);
  float sine=sin(rotation);
  point.xz=mat2(cosine,-sine,sine,cosine)*point.xz;
  float tilt=sin(uTime*.14)*.07;
  float vertical=point.y*cos(tilt)-point.z*sin(tilt);
  point.z=point.y*sin(tilt)+point.z*cos(tilt);
  point.y=vertical;
  vec2 position=point.xy*uScene.xy+uScene.zw;
  float distanceToPointer=length(position-uPointer);
  vec2 direction=(position-uPointer)/max(distanceToPointer,.001);
  position+=direction*exp(-distanceToPointer*5.5)*uPointerStrength*.12;
  point.z+=sin(uTime*1.25+aSeed*8.)*.018;
  float perspective=3.2/(3.8-point.z);
  gl_Position=vec4(position*perspective,point.z*.12,1.);
  float seed=mix(.7,aSeed,uTrailMode);
  gl_PointSize=clamp((1.4+2.6*seed)*uDpr*perspective,1.,5.6);
  vec3 gold=mix(vec3(.58,.36,.13),vec3(1.,.84,.48),aSeed);
  vec3 blue=mix(vec3(.08,.27,.5),vec3(.3,.72,1.),aSeed);
  vColor=mix(gold,blue,uLight);
  float sparkle=.72+.28*sin(uTime*1.7+aSeed*19.);
  vAlpha=(.3+.64*seed)*sparkle*mix(1.,aSeed,uTrailMode);
}
`;

const fragmentShader=`
precision mediump float;
varying vec3 vColor;
varying float vAlpha;
void main(){
  float radius=length(gl_PointCoord-vec2(.5));
  float glow=1.-smoothstep(.08,.5,radius);
  gl_FragColor=vec4(vColor,glow*vAlpha);
}
`;
initializeKnowledgeUniverse();
})();
