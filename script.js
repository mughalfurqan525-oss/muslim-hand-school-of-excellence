
(()=>{
  const root=document.documentElement;
  if(window.MHEnvironment)return;

  const motionPreference=window.matchMedia('(prefers-reduced-motion: reduce)');
  const modeNames=new Set(['calm','discovery','focus','celebration','transition']);
  const defaults={
    enabled:true,
    intensity:.72,
    particleDensity:1,
    lighting:.55,
    animationSpeed:1,
    scrollAnimationSpeed:.85,
    cursorEffects:true,
    threeDEffectIntensity:.65,
    transitionSpeed:.35,
    mobilePerformanceMode:true
  };
  const config={...defaults};
  const configLimits={
    intensity:[0,1.5],
    particleDensity:[0,2],
    lighting:[0,1.5],
    animationSpeed:[.1,2],
    scrollAnimationSpeed:[.1,2],
    threeDEffectIntensity:[0,1],
    transitionSpeed:[.1,2]
  };
  const initialConfig=window.MH_ENVIRONMENT_CONFIG;
  if(initialConfig&&typeof initialConfig==='object'&&!Array.isArray(initialConfig)){
    for(const [name,value] of Object.entries(initialConfig)){
      if(name==='enabled'||name==='cursorEffects'||name==='mobilePerformanceMode'){
        if(typeof value==='boolean')config[name]=value;
        else console.warn(`Ignoring invalid environment setting "${name}"; expected a boolean.`);
      }else if(name in configLimits&&Number.isFinite(value)){
        const [minimum,maximum]=configLimits[name];
        config[name]=Math.min(maximum,Math.max(minimum,value));
      }else if(name in configLimits){
        console.warn(`Ignoring invalid environment setting "${name}"; expected a number.`);
      }else{
        console.warn(`Ignoring unknown environment setting "${name}".`);
      }
    }
  }

  const listeners=new Map();
  const effects=new Set();
  let canvas=null;
  let context=null;
  let particles=[];
  let bursts=[];
  let frame=0;
  let lastTime=0;
  let lastScrollY=window.scrollY;
  let lastScrollAt=performance.now();
  let modeTimer=0;
  let activeSection=null;
  const pointer={
    x:innerWidth/2,y:innerHeight/2,
    targetX:innerWidth/2,targetY:innerHeight/2,
    normalizedX:0,normalizedY:0,
    active:false,interactive:false
  };
  const scroll={y:window.scrollY,velocity:0,progress:0};
  const state={
    mode:'calm',
    theme:root.dataset.theme==='light'?'light':'dark',
    reducedMotion:motionPreference.matches,
    time:0
  };

  const clamp=(value,minimum,maximum)=>Math.min(maximum,Math.max(minimum,value));
  const modeMotion={calm:.32,discovery:1.15,focus:.12,celebration:1.55,transition:.8};
  const modeLight={calm:.7,discovery:1.15,focus:.28,celebration:1.35,transition:.9};

  const snapshot=()=>({
    mode:state.mode,
    theme:state.theme,
    reducedMotion:state.reducedMotion,
    enabled:config.enabled,
    time:state.time,
    pointer:{...pointer},
    scroll:{...scroll},
    settings:{...config}
  });

  const emit=(name,detail={})=>{
    const callbacks=listeners.get(name);
    if(!callbacks)return;
    for(const callback of [...callbacks]){
      try{
        callback(detail);
      }catch(error){
        console.error(`The environment "${name}" subscriber failed and was removed.`,error);
        callbacks.delete(callback);
      }
    }
  };

  const updateVisualState=()=>{
    const multiplier=modeLight[state.mode];
    root.dataset.environmentState=state.mode;
    root.classList.toggle('environment-disabled',!config.enabled);
    root.classList.toggle('environment-reduced-motion',state.reducedMotion);
    root.style.setProperty('--mh-environment-intensity',String(config.enabled?config.intensity*multiplier:0));
    root.style.setProperty('--mh-environment-lighting',String(config.enabled?Math.min(.3,config.lighting*multiplier*.32):0));
    root.style.setProperty('--mh-animation-speed',String(config.animationSpeed));
    root.style.setProperty('--mh-animation-duration',String(1/config.animationSpeed));
    root.style.setProperty('--mh-scroll-animation-speed',String(config.scrollAnimationSpeed));
    root.style.setProperty('--mh-3d-intensity',String(config.threeDEffectIntensity));
    root.style.setProperty('--mh-transition-speed',`${config.transitionSpeed}s`);
    if(canvas){
      canvas.style.mixBlendMode=state.theme==='light'?'multiply':'screen';
      canvas.style.opacity=String(config.enabled?Math.min(state.theme==='light'?.22:.32,config.intensity*.36*multiplier):0);
    }
    if((!config.enabled||state.reducedMotion||config.threeDEffectIntensity===0)&&hoveredCard){
      hoveredCard.style.removeProperty('transform');
      hoveredCard.classList.remove('interactive-card');
      hoveredCard=null;
    }
    if((!config.enabled||state.reducedMotion||!config.cursorEffects)&&magneticTarget){
      magneticTarget.style.removeProperty('translate');
      magneticTarget=null;
    }
    emit('statechange',snapshot());
  };

  const listen=(name,callback)=>{
    if(typeof callback!=='function')throw new TypeError('Environment subscribers must be functions.');
    if(!listeners.has(name))listeners.set(name,new Set());
    const callbacks=listeners.get(name);
    callbacks.add(callback);
    return ()=>callbacks.delete(callback);
  };

  const setMode=(mode,{duration}={})=>{
    if(!modeNames.has(mode))throw new RangeError(`Unknown environment state: ${mode}`);
    const changed=state.mode!==mode;
    window.clearTimeout(modeTimer);
    state.mode=mode;
    if(changed)updateVisualState();
    requestRender();
    const defaultDuration={discovery:900,focus:2200,celebration:1700,transition:Math.round(config.transitionSpeed*1000)}[mode];
    const stateDuration=Number.isFinite(duration)?duration:defaultDuration;
    if(mode!=='calm'&&Number.isFinite(stateDuration)&&stateDuration>0){
      modeTimer=window.setTimeout(()=>{
        if(state.mode===mode)setMode('calm');
      },stateDuration);
    }
  };

  const createParticles=()=>{
    if(!canvas)return;
    const compact=config.mobilePerformanceMode&&matchMedia('(max-width: 700px), (pointer: coarse)').matches;
    const memory=Number(navigator.deviceMemory)||4;
    const hardware=Number(navigator.hardwareConcurrency)||4;
    const deviceFactor=clamp(Math.min(memory/8,hardware/8),.35,1);
    const targetCount=Math.round((compact?26:68)*config.particleDensity*deviceFactor);
    const count=Math.min(compact?48:120,targetCount);
    let seed=9031;
    const random=()=>{
      seed=(seed*1664525+1013904223)>>>0;
      return seed/4294967296;
    };
    particles=Array.from({length:count},()=>({
      x:random(),y:random(),depth:.25+random()*.75,
      phase:random()*Math.PI*2,speed:.12+random()*.32,
      radius:.6+random()*.8,blue:random()>.58
    }));
  };

  const ensureCanvas=()=>{
    if(canvas||!document.body)return;
    canvas=document.createElement('canvas');
    canvas.className='galaxy-canvas';
    canvas.setAttribute('aria-hidden','true');
    context=canvas.getContext('2d',{alpha:true,desynchronized:true});
    if(!context){
      canvas=null;
      console.warn('The global environment canvas is unavailable; page interactions remain active.');
      return;
    }
    document.body.append(canvas);
  };

  const resizeEffects=()=>{
    if(canvas&&context){
      const ratio=Math.min(devicePixelRatio||1,1.5);
      canvas.width=Math.max(1,Math.round(innerWidth*ratio));
      canvas.height=Math.max(1,Math.round(innerHeight*ratio));
      context.setTransform(ratio,0,0,ratio,0,0);
      createParticles();
    }
    const detail=snapshot();
    for(const effect of [...effects]){
      if(typeof effect.resize!=='function')continue;
      try{
        effect.resize(detail);
      }catch(error){
        console.error('A registered environment effect failed to resize and was removed.',error);
        effects.delete(effect);
        if(typeof effect.destroy==='function')effect.destroy();
      }
    }
    requestRender();
    emit('resize',detail);
  };

  const drawParticles=(now,delta)=>{
    if(!context||!canvas||!config.enabled)return;
    const width=innerWidth,height=innerHeight;
    context.clearRect(0,0,width,height);
    context.globalCompositeOperation='lighter';
    const countScale=state.mode==='focus' ? .28 : state.mode==='celebration' ? 1.25 : 1;
    const visibleCount=Math.min(particles.length,Math.ceil(particles.length*countScale));
    const dark=state.theme==='dark';
    for(let index=0;index<visibleCount;index++){
      const particle=particles[index];
      const x=(particle.x*width+Math.sin(state.time*particle.speed+particle.phase)*8
        +(pointer.active?(pointer.x-width/2)*.012*particle.depth:0)+width)%width;
      const y=(particle.y*height+Math.sin(state.time*.16+particle.phase)*5
        -scroll.velocity*18*particle.depth+height)%height;
      const pulse=state.reducedMotion ? .72 : .62+.38*Math.sin(state.time*particle.speed+particle.phase);
      const alpha=(state.mode==='focus' ? .12 : .22+.32*particle.depth)*pulse*config.intensity;
      context.beginPath();
      context.arc(x,y,particle.radius*particle.depth,0,Math.PI*2);
      context.fillStyle=dark
        ?`rgba(220,184,99,${alpha})`
        :`rgba(${particle.blue?'53,126,196':'95,166,224'},${alpha})`;
      context.fill();
      if(particle.depth>.86&&state.mode!=='focus'){
        context.strokeStyle=dark
          ?`rgba(238,216,156,${alpha*.44})`
          :`rgba(74,145,207,${alpha*.38})`;
        context.lineWidth=.6;
        context.beginPath();
        context.moveTo(x-2.5,y);
        context.lineTo(x+2.5,y);
        context.moveTo(x,y-2.5);
        context.lineTo(x,y+2.5);
        context.stroke();
      }
    }
    bursts=bursts.filter(burst=>burst.life>0);
    bursts.forEach(burst=>{
      burst.x+=burst.vx*delta;
      burst.y+=burst.vy*delta;
      burst.life-=delta;
      const radius=(1-burst.life)*3+1;
      context.beginPath();
      context.arc(burst.x*width,burst.y*height,radius,0,Math.PI*2);
      context.fillStyle=dark
        ?`rgba(238,216,156,${Math.max(0,burst.life)})`
        :`rgba(95,166,224,${Math.max(0,burst.life)})`;
      context.fill();
    });
    context.globalCompositeOperation='source-over';
  };

  const tick=(now,staticFrame=false)=>{
    frame=0;
    if(document.hidden||!config.enabled)return;
    const delta=lastTime?Math.min((now-lastTime)/1000,.05):0;
    lastTime=now;
    if(!staticFrame&&!state.reducedMotion){
      state.time+=delta*modeMotion[state.mode]*config.animationSpeed;
      pointer.x+=(pointer.targetX-pointer.x)*.24;
      pointer.y+=(pointer.targetY-pointer.y)*.24;
      pointer.normalizedX=pointer.x/Math.max(1,innerWidth)*2-1;
      pointer.normalizedY=1-pointer.y/Math.max(1,innerHeight)*2;
      scroll.velocity*=Math.exp(-delta*3.5);
    }
    drawParticles(now,delta);
    const detail={...snapshot(),now,delta};
    emit('frame',detail);
    for(const effect of [...effects]){
      try{
        effect.render(detail);
      }catch(error){
        console.error('A registered environment effect failed to render and was removed.',error);
        effects.delete(effect);
        if(typeof effect.destroy==='function')effect.destroy();
      }
    }
    if(!staticFrame&&!state.reducedMotion)frame=requestAnimationFrame(tick);
  };

  function requestRender(){
    if(!config.enabled||document.hidden)return;
    if(state.reducedMotion){
      if(!frame)frame=requestAnimationFrame(now=>tick(now,true));
      return;
    }
    if(!frame)frame=requestAnimationFrame(tick);
  }

  function resize(){
    resizeEffects();
  }

  const animate=()=>{if(config.enabled&&!state.reducedMotion)requestRender();};
  const setTheme=theme=>{
    const nextTheme=theme==='light'?'light':'dark';
    if(state.theme===nextTheme)return;
    state.theme=nextTheme;
    updateVisualState();
    emit('themechange',{theme:nextTheme});
    requestRender();
  };

  const burst=(x=pointer.x/Math.max(1,innerWidth),y=pointer.y/Math.max(1,innerHeight),count=28)=>{
    if(!config.enabled||state.reducedMotion)return;
    for(let index=0;index<count;index++){
      const angle=Math.random()*Math.PI*2;
      const velocity=.08+Math.random()*.32;
      bursts.push({x,y,vx:Math.cos(angle)*velocity,vy:Math.sin(angle)*velocity,life:.65+Math.random()*.55});
    }
  };

  const celebrate=label=>{
    setMode('celebration',{duration:1700});
    burst();
    emit('celebration',{label:typeof label==='string'?label:'success'});
  };

  const configure=updates=>{
    if(!updates||typeof updates!=='object'||Array.isArray(updates)){
      throw new TypeError('Environment settings must be provided as an object.');
    }
    const nextConfig={...config};
    for(const [name,value] of Object.entries(updates)){
      if(name==='enabled'||name==='cursorEffects'||name==='mobilePerformanceMode'){
        if(typeof value!=='boolean')throw new TypeError(`Environment setting "${name}" must be a boolean.`);
        nextConfig[name]=value;
      }else if(name in configLimits){
        if(!Number.isFinite(value))throw new TypeError(`Environment setting "${name}" must be a finite number.`);
        const [minimum,maximum]=configLimits[name];
        nextConfig[name]=clamp(value,minimum,maximum);
      }else{
        throw new RangeError(`Unknown environment setting: ${name}`);
      }
    }
    Object.assign(config,nextConfig);
    updateVisualState();
    resizeEffects();
    if(config.enabled)animate();
    else if(frame){cancelAnimationFrame(frame);frame=0;}
    return snapshot();
  };

  const registerEffect=effect=>{
    if(!effect||typeof effect.render!=='function')throw new TypeError('Environment effects require a render function.');
    effects.add(effect);
    if(typeof effect.resize==='function')effect.resize(snapshot());
    requestRender();
    return ()=>{
      if(!effects.delete(effect))return;
      if(typeof effect.destroy==='function')effect.destroy();
    };
  };

  const api={
    configure,
    setState:setMode,
    celebrate,
    subscribe:listen,
    registerEffect,
    requestRender,
    getSnapshot:snapshot,
    getSettings:()=>({...config})
  };
  Object.defineProperties(api,{
    state:{get:snapshot},
    settings:{get:()=>({...config})}
  });
  window.MHEnvironment=api;

  const enterDiscovery=duration=>{
    if(state.mode==='focus'||state.mode==='transition'||state.mode==='celebration')return;
    setMode('discovery',{duration});
  };
  let hoveredCard=null;
  let magneticTarget=null;
  const updatePointer=event=>{
    pointer.targetX=event.clientX;
    pointer.targetY=event.clientY;
    pointer.active=true;
    pointer.interactive=Boolean(event.target instanceof Element&&event.target.closest('a,button,[role="button"]'));
    if(event.pointerType==='mouse'&&event.target instanceof Element){
      const card=event.target.closest('.program-card,.feature-card,.value,.faq-item,.side-panel,.home-explore-tile');
      if(hoveredCard&&hoveredCard!==card){
        hoveredCard.style.removeProperty('transform');
        hoveredCard.classList.remove('interactive-card');
      }
      hoveredCard=card;
      if(card&&config.enabled&&!state.reducedMotion&&config.threeDEffectIntensity>0){
        const bounds=card.getBoundingClientRect();
        const horizontal=(event.clientX-bounds.left)/Math.max(1,bounds.width)-.5;
        const vertical=(event.clientY-bounds.top)/Math.max(1,bounds.height)-.5;
        const tilt=5*config.threeDEffectIntensity;
        card.style.transform=`perspective(900px) rotateX(${(-vertical*tilt).toFixed(2)}deg) rotateY(${(horizontal*tilt).toFixed(2)}deg) translateY(-5px) scale(1.012)`;
        card.classList.add('interactive-card');
      }else if(card){
        card.style.removeProperty('transform');
        card.classList.remove('interactive-card');
      }

      const magnet=event.target.closest('.home-apply,.home-hero-button,.btn,.nav-action');
      if(magneticTarget&&magneticTarget!==magnet)magneticTarget.style.removeProperty('translate');
      magneticTarget=magnet;
      if(magnet&&config.enabled&&config.cursorEffects&&!state.reducedMotion){
        const bounds=magnet.getBoundingClientRect();
        const x=(event.clientX-(bounds.left+bounds.width/2))*.08;
        const y=(event.clientY-(bounds.top+bounds.height/2))*.08;
        magnet.style.translate=`${x.toFixed(1)}px ${y.toFixed(1)}px`;
      }else if(magnet){
        magnet.style.removeProperty('translate');
      }
    }
    enterDiscovery(900);
    emit('pointermove',{event,pointer:{...pointer}});
  };
  const clearPointer=event=>{
    pointer.active=false;
    pointer.interactive=false;
    if(hoveredCard){
      hoveredCard.style.removeProperty('transform');
      hoveredCard.classList.remove('interactive-card');
      hoveredCard=null;
    }
    if(magneticTarget){
      magneticTarget.style.removeProperty('translate');
      magneticTarget=null;
    }
    emit('pointerleave',{event,pointer:{...pointer}});
  };
  const handlePointerOut=event=>{
    if(event.relatedTarget!==null)return;
    clearPointer(event);
  };
  const handlePointerUp=event=>{
    if(event.pointerType==='mouse')return;
    clearPointer(event);
  };
  const handleScroll=()=>{
    const now=performance.now();
    const currentY=window.scrollY;
    const elapsed=Math.max(1,now-lastScrollAt);
    scroll.velocity=(currentY-lastScrollY)/elapsed;
    scroll.y=currentY;
    scroll.progress=clamp(currentY/Math.max(1,document.documentElement.scrollHeight-innerHeight),0,1);
    lastScrollY=currentY;
    lastScrollAt=now;
    if(Math.abs(scroll.velocity)>.35)enterDiscovery(750);
    updateSection();
    emit('scroll',snapshot());
    requestRender();
  };

  const sections=Array.from(document.querySelectorAll('main > section'));
  const updateSection=()=>{
    if(!sections.length)return;
    const marker=innerHeight*.45;
    let selected=sections.find(section=>{
      const bounds=section.getBoundingClientRect();
      return bounds.top<=marker&&bounds.bottom>marker;
    });
    if(!selected){
      selected=sections.reduce((nearest,section)=>{
        const distance=Math.abs(section.getBoundingClientRect().top-marker);
        const nearestDistance=Math.abs(nearest.getBoundingClientRect().top-marker);
        return distance<nearestDistance?section:nearest;
      },sections[0]);
    }
    if(selected===activeSection)return;
    activeSection=selected;
    emit('sectionchange',{section:selected,index:sections.indexOf(selected)});
  };

  const captureRipple=event=>{
    if(event.button!==0||!(event.target instanceof Element))return;
    const target=event.target.closest('.home-apply,.home-hero-button,.btn,.nav-action,.menu-toggle,.gallery-lightbox button,button[type="submit"]');
    if(!target||target.disabled||state.reducedMotion||!config.enabled)return;
    const bounds=target.getBoundingClientRect();
    const size=Math.max(bounds.width,bounds.height)*1.6;
    const ripple=document.createElement('span');
    ripple.className='interaction-ripple';
    ripple.setAttribute('aria-hidden','true');
    ripple.style.width=`${size}px`;
    ripple.style.height=`${size}px`;
    ripple.style.left=`${event.clientX-bounds.left-size/2}px`;
    ripple.style.top=`${event.clientY-bounds.top-size/2}px`;
    target.classList.add('motion-ripple-host');
    target.append(ripple);
    window.setTimeout(()=>ripple.remove(),650);
  };

  const handleClick=event=>{
    if(!(event.target instanceof Element))return;
    const target=event.target;
    const card=target.closest('.program-card,.feature-card,.value,.faq-item,.side-panel,.home-explore-tile');
    if(card)enterDiscovery(1100);
    const link=target.closest('a[href]');
    if(!link||link.hasAttribute('download')||link.target==='_blank')return;
    let destination;
    try{destination=new URL(link.href,location.href);}catch(error){return;}
    if(destination.origin!==location.origin||destination.pathname===location.pathname)return;
    setMode('transition',{duration:Math.round(config.transitionSpeed*1000)});
    emit('navigation',{from:location.href,to:destination.href});
    try{sessionStorage.setItem('mh-environment-transition','true');}
    catch(error){console.warn('The page transition could not be continued to the next page.',error);}
  };

  const handleFocus=event=>{
    if(event.target instanceof Element&&event.target.matches('input,select,textarea,[contenteditable="true"]')){
      setMode('focus',{duration:2200});
    }
  };
  const handleFormSubmit=event=>{
    if(event.target instanceof HTMLFormElement)setMode('focus',{duration:1600});
  };

  const restoreTransition=()=>{
    try{
      if(sessionStorage.getItem('mh-environment-transition')!=='true')return;
      sessionStorage.removeItem('mh-environment-transition');
      setMode('transition',{duration:Math.round(config.transitionSpeed*1000)});
    }catch(error){
      console.warn('The previous page transition could not be restored.',error);
    }
  };

  const handleMotionChange=event=>{
    state.reducedMotion=event.matches;
    if(frame){cancelAnimationFrame(frame);frame=0;}
    updateVisualState();
    if(event.matches)tick(performance.now(),true);
    else animate();
    emit('motionchange',{reducedMotion:event.matches});
  };

  const handleVisibility=()=>{
    if(document.hidden){
      if(frame){cancelAnimationFrame(frame);frame=0;}
      return;
    }
    lastTime=0;
    requestRender();
  };

  ensureCanvas();
  updateVisualState();
  resizeEffects();
  updateSection();
  restoreTransition();
  window.addEventListener('pointermove',updatePointer,{passive:true});
  window.addEventListener('pointerout',handlePointerOut,{passive:true});
  window.addEventListener('pointerup',handlePointerUp,{passive:true});
  window.addEventListener('pointercancel',handlePointerUp,{passive:true});
  window.addEventListener('pointerdown',event=>{
    if(event.pointerType==='touch'||event.pointerType==='pen')emit('pointerdown',{event});
    enterDiscovery(1100);
  },{passive:true});
  window.addEventListener('scroll',handleScroll,{passive:true});
  window.addEventListener('resize',resize,{passive:true});
  window.addEventListener('click',handleClick,true);
  window.addEventListener('pointerdown',captureRipple,{passive:true});
  document.addEventListener('focusin',handleFocus,true);
  document.addEventListener('submit',handleFormSubmit,true);
  document.addEventListener('visibilitychange',handleVisibility);
  window.addEventListener('mh-theme-change',event=>setTheme(event.detail?.theme||root.dataset.theme));
  const themeObserver=new MutationObserver(()=>setTheme(root.dataset.theme));
  themeObserver.observe(root,{attributes:true,attributeFilter:['data-theme']});
  window.addEventListener('pagehide',event=>{
    if(frame)cancelAnimationFrame(frame);
    if(event.persisted)return;
    window.clearTimeout(modeTimer);
    for(const effect of [...effects]){
      if(typeof effect.destroy==='function')effect.destroy();
    }
    effects.clear();
    listeners.clear();
    themeObserver.disconnect();
  });
  window.addEventListener('pageshow',handleVisibility);
  if(motionPreference.addEventListener)motionPreference.addEventListener('change',handleMotionChange);
  else motionPreference.addListener(handleMotionChange);
  animate();
})();

(()=>{
  const root=document.documentElement;
  const nav=document.querySelector('.home-nav');

  if(nav&&!nav.querySelector('.theme-toggle')){
    const themeToggle=document.createElement('button');
    themeToggle.type='button';
    themeToggle.className='theme-toggle';
    themeToggle.setAttribute('aria-label','Switch to light mode');
    themeToggle.title='Switch to light mode';
    themeToggle.innerHTML='<span aria-hidden="true">☼</span>';
    const applyLink=nav.querySelector('.home-apply');
    nav.insertBefore(themeToggle,applyLink||nav.querySelector('.menu-toggle'));

    const updateThemeControl=()=>{
      const isDark=root.dataset.theme==='dark';
      themeToggle.setAttribute('aria-label',`Switch to ${isDark?'light':'dark'} mode`);
      themeToggle.title=`Switch to ${isDark?'light':'dark'} mode`;
      themeToggle.innerHTML=`<span aria-hidden="true">${isDark?'☼':'☾'}</span>`;
      const palette=document.querySelector('.footer-bottom span:last-child');
      if(palette&&(palette.textContent.includes('BLUE ·')||palette.textContent.includes('BLACK ·'))){
        palette.textContent=isDark?'BLACK · GOLD · WHITE':'BLUE · WHITE';
      }
    };

    themeToggle.addEventListener('click',()=>{
      const nextTheme=root.dataset.theme==='dark'?'light':'dark';
      root.dataset.theme=nextTheme;
      root.style.colorScheme=nextTheme;
      updateThemeControl();
      try{
        localStorage.setItem('mh-color-theme',nextTheme);
      }catch(error){
        console.warn('Theme preference could not be saved.',error);
      }
      window.dispatchEvent(new CustomEvent('mh-theme-change',{detail:{theme:nextTheme}}));
    });
    updateThemeControl();
  }

  const currentPage=location.pathname.split('/').pop()||'index.html';
  document.querySelectorAll('.home-main-nav a,.mobile-nav a').forEach(link=>{
    const target=new URL(link.href,location.href).pathname.split('/').pop()||'index.html';
    if(target===currentPage){
      link.classList.add('active');
      link.setAttribute('aria-current','page');
    }else{
      link.classList.remove('active');
      link.removeAttribute('aria-current');
    }
  });

  const primaryNav=document.querySelector('.home-main-nav');
  if(primaryNav){
    const dropdowns=[
      {label:'Academics',links:[['Academic Programs','academics.html'],['Classes & Courses','classes.html']]},
      {label:'Admissions',links:[['Admissions Information','admissions.html'],['Admission Enquiry','admission-form.html']]}
    ];
    dropdowns.forEach(dropdown=>{
      const link=Array.from(primaryNav.children).find(item=>item.matches('a')&&item.textContent.trim().startsWith(dropdown.label));
      if(!link)return;
      const wrapper=document.createElement('div');
      wrapper.className='home-nav-dropdown';
      primaryNav.insertBefore(wrapper,link);
      wrapper.append(link);
      const menu=document.createElement('div');
      menu.className='home-nav-dropdown-menu';
      dropdown.links.forEach(([label,href])=>{
        const item=document.createElement('a');
        item.href=href;
        item.textContent=label;
        menu.append(item);
      });
      wrapper.append(menu);
    });
  }

  const main=document.querySelector('main');
  if(main){
    if(!main.id)main.id='main-content';
    const skipLink=document.createElement('a');
    skipLink.className='skip-link';
    skipLink.href='#main-content';
    skipLink.textContent='Skip to main content';
    document.body.prepend(skipLink);
  }

  const heroImage=document.querySelector('.home-hero-image');
  if(heroImage)heroImage.fetchPriority='high';
  document.querySelectorAll('main img').forEach((image,index)=>{
    image.decoding='async';
    if(!image.hasAttribute('loading')&&!image.closest('.home-hero'))image.loading='lazy';
  });
})();

const toggle=document.querySelector('.menu-toggle'), mobile=document.querySelector('.mobile-nav');
if(toggle&&mobile){
  toggle.setAttribute('aria-controls','mobile-navigation');
  mobile.id='mobile-navigation';
  toggle.addEventListener('click',()=>{
    const isOpen=mobile.classList.toggle('open');
    toggle.setAttribute('aria-expanded',String(isOpen));
  });
  mobile.addEventListener('click',event=>{
    if(event.target instanceof HTMLAnchorElement){
      mobile.classList.remove('open');
      toggle.setAttribute('aria-expanded','false');
    }
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'){
      mobile.classList.remove('open');
      toggle.setAttribute('aria-expanded','false');
    }
  });
}
document.querySelectorAll('form').forEach(form=>form.addEventListener('submit',event=>{
  if(form.hasAttribute('data-api-form'))return;
  event.preventDefault();
  const response=form.querySelector('.form-response');
  if(response)response.textContent='This demonstration form does not send or store information. Please contact the school directly using its verified contact details.';
}));

const publicApiFormConfigs={
  admission:{endpoint:'/api/admissions',success:'Your admission enquiry was submitted successfully.'},
  contact:{endpoint:'/api/enquiries',success:'Your message was submitted successfully.'}
};
document.querySelectorAll('form[data-api-form]:not([data-api-form="teacher-application"])').forEach(form=>{
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const type=form.dataset.apiForm;
    const config=publicApiFormConfigs[type];
    if(!config)return;
    if(!form.reportValidity())return;
    const button=form.querySelector('[type="submit"]');
    const response=form.querySelector('.form-response');
    if(button)button.disabled=true;
    if(response)response.textContent='Submitting…';
    const body=Object.fromEntries(new FormData(form).entries());
    try{
      const result=await fetch(config.endpoint,{
        method:'POST',
        headers:{'Content-Type':'application/json',Accept:'application/json'},
        body:JSON.stringify(body)
      });
      const payload=await result.json().catch(()=>({}));
      if(!result.ok)throw new Error(payload.message||'Submission failed.');
      form.reset();
      if(response){
        const reference=type==='admission'&&typeof payload.applicationNumber==='string'
          ?` Reference number: ${payload.applicationNumber}.`
          :'';
        response.textContent=`${config.success}${reference}`;
      }
    }catch(error){
      if(response)response.textContent=error instanceof Error?error.message:'Submission failed.';
    }finally{
      if(button)button.disabled=false;
    }
  });
});

const appConfig=window.MH_APP_CONFIG||{};
const teacherForm=document.querySelector('#teacher-application-form');
const teacherResponse=document.querySelector('#teacher-application-response');
const teacherBackendNotice=document.querySelector('#teacher-backend-notice');
const maxUploadBytes=5*1024*1024;
const allowedTypes={
  cvResume:new Set(['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document']),
  educationalCertificates:new Set(['application/pdf','image/jpeg','image/png','image/webp']),
  recentPhotograph:new Set(['image/jpeg','image/png','image/webp'])
};
const allowedExtensions={
  cvResume:new Set(['pdf','doc','docx']),
  educationalCertificates:new Set(['pdf','jpg','jpeg','png','webp']),
  recentPhotograph:new Set(['jpg','jpeg','png','webp'])
};
const apiBase=typeof appConfig.teacherApplicationsApiBaseUrl==='string'
  ?appConfig.teacherApplicationsApiBaseUrl.replace(/\/+$/,'')
  :'';
const apiUrl=path=>`${apiBase}${path}`;
const announce=(element,message,isError=false)=>{
  if(!element)return;
  element.textContent=message;
  element.setAttribute('role',isError?'alert':'status');
};

if(teacherBackendNotice){
  announce(teacherBackendNotice,'Submit this application only when you are using the secure school server.');
}

if(teacherForm&&teacherResponse){
  teacherForm.elements.namedItem('dateOfBirth').max=new Date().toISOString().slice(0,10);
  teacherForm.addEventListener('reset',()=>announce(teacherResponse,'The teacher application form has been cleared.'));
  teacherForm.addEventListener('submit',async event=>{
    event.preventDefault();
    if(!teacherForm.reportValidity())return;
    for(const fieldName of Object.keys(allowedExtensions)){
      const input=teacherForm.elements.namedItem(fieldName);
      const files=Array.from(input.files||[]);
      if(fieldName==='educationalCertificates'&&files.length>10){
        input.setCustomValidity('Upload no more than 10 educational certificate files.');
        input.reportValidity();
        input.setCustomValidity('');
        return;
      }
      for(const file of files){
        const extension=file.name.split('.').pop().toLowerCase();
        if(file.size>maxUploadBytes){
          announce(teacherResponse,`${file.name} exceeds the 5 MB per-file limit. No application was sent.`,true);
          return;
        }
        if(!allowedExtensions[fieldName].has(extension)||(file.type&&!allowedTypes[fieldName].has(file.type))){
          announce(teacherResponse,`${file.name} has an unsupported file type. Please choose a permitted file and try again.`,true);
          return;
        }
      }
    }
    const submitButton=teacherForm.querySelector('[type="submit"]');
    submitButton.disabled=true;
    announce(teacherResponse,'Submitting securely…');
    try{
      const csrfResponse=await fetch(apiUrl('/api/teacher-applications/csrf'),{
        credentials:'include',
        headers:{Accept:'application/json'}
      });
      if(!csrfResponse.ok)throw new Error('The secure application service could not be reached.');
      const csrf=await csrfResponse.json();
      if(typeof csrf.csrfToken!=='string'||!csrf.csrfToken)throw new Error('The application service did not provide a security token.');
      const response=await fetch(apiUrl('/api/teacher-applications'),{
        method:'POST',
        credentials:'include',
        headers:{Accept:'application/json','X-CSRF-Token':csrf.csrfToken},
        body:new FormData(teacherForm)
      });
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(typeof result.message==='string'?result.message:'The application was not accepted. Please contact the school administration.');
      if(typeof result.applicationId!=='string'||!/^TH-[A-Z0-9-]{6,40}$/.test(result.applicationId))throw new Error('The server response did not contain a valid application ID.');
      const confirmation=`Your teacher application was submitted securely. Your application ID is ${result.applicationId}. Keep this ID for your records.`;
      teacherForm.reset();
      announce(teacherResponse,confirmation);
      window.MHEnvironment.celebrate('teacher-application');
    }catch(error){
      announce(teacherResponse,error instanceof Error?error.message:'The application could not be submitted. No confirmation was received.',true);
    }finally{
      submitButton.disabled=false;
    }
  });
}

const adminStatus=document.querySelector('#teacher-admin-status');
const adminResults=document.querySelector('#teacher-admin-results');
const adminFilter=document.querySelector('#teacher-admin-filter');
const applicationStatuses=['submitted','under_review','shortlisted','interview','offer','rejected'];
const statusLabels={submitted:'Submitted',under_review:'Under review',shortlisted:'Shortlisted',interview:'Interview',offer:'Offer',rejected:'Rejected'};

if(adminStatus&&adminResults&&adminFilter){
  const renderApplications=applications=>{
    adminResults.replaceChildren();
    if(!applications.length){
      const empty=document.createElement('p');
      empty.textContent='No teacher applications match this status.';
      adminResults.append(empty);
      return;
    }
    for(const application of applications){
      if(!application||typeof application.applicationId!=='string'||typeof application.fullName!=='string'||!applicationStatuses.includes(application.status))continue;
      const card=document.createElement('article');
      card.className='faq-item';
      const heading=document.createElement('h3');
      heading.textContent=application.fullName;
      const id=document.createElement('p');
      id.textContent=`Application ID: ${application.applicationId}`;
      const subject=document.createElement('p');
      subject.textContent=`Subject: ${typeof application.subjectSpecialization==='string'?application.subjectSpecialization:'Not provided'}`;
      const status=document.createElement('p');
      status.textContent=`Submitted: ${typeof application.submittedAt==='string'?application.submittedAt:'Date unavailable'}`;
      const privateDetails=document.createElement('details');
      const summary=document.createElement('summary');
      summary.textContent='View private applicant details';
      privateDetails.append(summary);
      for(const [label,key] of [
        ['Father’s name','fatherName'],
        ['Date of birth','dateOfBirth'],
        ['Gender','gender'],
        ['Phone','phoneNumber'],
        ['WhatsApp','whatsAppNumber'],
        ['Email','email'],
        ['Home address','homeAddress'],
        ['Qualification','educationalQualification'],
        ['Degree / certificates','degreeCertificateDetails'],
        ['Teaching experience','teachingExperience'],
        ['Previous school','previousSchoolName'],
        ['Classes','classesCanTeach'],
        ['Motivation','motivation']
      ]){
        if(typeof application[key]!=='string')continue;
        const detail=document.createElement('p');
        detail.textContent=`${label}: ${application[key]}`;
        privateDetails.append(detail);
      }
      if(Array.isArray(application.documents)){
        for(const documentInfo of application.documents){
          if(!documentInfo||typeof documentInfo.id!=='string'||typeof documentInfo.type!=='string')continue;
          const link=document.createElement('a');
          link.href=apiUrl(`/api/admin/teacher-applications/${encodeURIComponent(application.id)}/documents/${encodeURIComponent(documentInfo.id)}`);
          link.textContent=`Download ${documentInfo.type}`;
          link.rel='noopener noreferrer';
          link.style.display='block';
          privateDetails.append(link);
        }
      }
      const select=document.createElement('select');
      select.setAttribute('aria-label',`Application status for ${application.applicationId}`);
      for(const value of applicationStatuses){
        const option=document.createElement('option');
        option.value=value;
        option.textContent=statusLabels[value];
        option.selected=application.status===value;
        select.append(option);
      }
      select.addEventListener('change',()=>updateApplicationStatus(application.id,select.value,select));
      card.append(heading,id,subject,status,select,privateDetails);
      adminResults.append(card);
    }
  };
  const loadApplications=async()=>{
    adminFilter.disabled=true;
    try{
      const query=adminFilter.value?`?status=${encodeURIComponent(adminFilter.value)}`:'';
      const response=await fetch(apiUrl(`/api/admin/teacher-applications${query}`),{
        credentials:'include',
        headers:{Accept:'application/json'}
      });
      if(response.status===401||response.status===403)throw new Error('Staff sign-in is required. Sign in through the Admin Dashboard, then reload this page.');
      if(!response.ok)throw new Error('Teacher application records could not be loaded.');
      const result=await response.json();
      if(!Array.isArray(result.items))throw new Error('The server returned an invalid application list.');
      renderApplications(result.items.map(item=>({
        id:item.id,
        applicationId:item.application_number,
        fullName:item.full_name,
        fatherName:item.father_name,
        dateOfBirth:item.date_of_birth,
        gender:item.gender,
        phoneNumber:item.phone,
        whatsAppNumber:item.whatsapp,
        email:item.email,
        homeAddress:item.home_address,
        educationalQualification:item.qualification,
        degreeCertificateDetails:item.degree_details,
        teachingExperience:item.experience,
        previousSchoolName:item.previous_school,
        subjectSpecialization:item.subject,
        classesCanTeach:item.classes_can_teach,
        motivation:item.motivation,
        status:item.status,
        submittedAt:item.created_at,
        documents:[
          ...(item.has_cv? [{id:'cv',type:'CV / Resume'}]:[]),
          ...(item.has_photo? [{id:'photo',type:'Photograph'}]:[]),
          ...Array.from({length:Number(item.certificate_count)||0},(_,index)=>({id:`certificate-${index}`,type:`Certificate ${index+1}`}))
        ]
      })));
      announce(adminStatus,'Showing private teacher-recruitment applications. Student admissions are managed separately.');
      adminFilter.disabled=false;
    }catch(error){
      adminResults.replaceChildren();
      announce(adminStatus,error instanceof Error?error.message:'The teacher applications service is unavailable.',true);
    }
  };
  const updateApplicationStatus=async(applicationId,status,select)=>{
    select.disabled=true;
    try{
      const csrfResponse=await fetch(apiUrl('/api/admin/session'),{credentials:'include',headers:{Accept:'application/json'}});
      if(!csrfResponse.ok)throw new Error('Could not verify the staff session.');
      const csrf=await csrfResponse.json();
      if(typeof csrf.csrfToken!=='string'||!csrf.csrfToken)throw new Error('The staff session did not provide a security token.');
      const response=await fetch(apiUrl(`/api/admin/teacher-applications/${encodeURIComponent(applicationId)}/status`),{
        method:'PATCH',
        credentials:'include',
        headers:{Accept:'application/json','Content-Type':'application/json','X-CSRF-Token':csrf.csrfToken},
        body:JSON.stringify({status})
      });
      if(!response.ok)throw new Error('Status could not be updated. Please refresh and try again.');
      announce(adminStatus,`Application ${applicationId} status updated to ${statusLabels[status]}.`);
    }catch(error){
      announce(adminStatus,error instanceof Error?error.message:'The application status could not be updated.',true);
      await loadApplications();
    }finally{
      select.disabled=false;
    }
  };
  adminFilter.addEventListener('change',loadApplications);
  loadApplications();
}

(()=>{
  const body=document.body;
  const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const selectors=[
    '.announcement','header','.brand','.navlinks a','.nav-action','.theme-toggle','.menu-toggle',
    'main > section','.hero-content','.hero-panel','.hero-badge','.hero-note','.page-hero .container',
    'main h1','main h2','main h3','main p','main .kicker','main .gold-line',
    'main .btn','main .text-link','main .image-stack','main .content-image','main img',
    'main .gallery-grid > *','main .cards > *','main .program-grid > *',
    'main .values-grid > *','main .stats-grid > *','main .content-grid > *',
    'main .section-head','main .form-wrap','main .faq-item','main .side-panel',
    'main article','main .notice','main .form-grid','main .field','main .map-wrap','main .map-frame',
    'main .prose > *','main .check-list li','main .program-subjects li','main .actions > *',
    'main .form-response',
    'footer','footer .footer-grid > *','footer .footer-bottom'
  ];
  const selector=selectors.join(',');
  const seen=new WeakSet();
  const statCounters=Array.from(document.querySelectorAll('.stats-grid .stat[data-count-target]'));
  let observer=null;

  const animateStat=stat=>{
    const number=stat.querySelector('strong');
    const target=Number.parseInt(stat.dataset.countTarget||'',10);
    if(!number||!Number.isFinite(target))return;
    const duration=850;
    const start=performance.now();
    const tick=now=>{
      const progress=Math.min((now-start)/duration,1);
      const value=Math.floor(target*progress);
      number.textContent=String(progress===1?target:value).padStart(2,'0');
      if(progress<1)requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  const splitHeading=heading=>{
    if(!heading.matches('h1,h2')||Array.from(heading.children).some(child=>child.tagName!=='BR'))return;
    const accessibleHeading=heading.cloneNode(true);
    accessibleHeading.querySelectorAll('br').forEach(lineBreak=>lineBreak.replaceWith(' '));
    const label=accessibleHeading.textContent.replace(/\s+/g,' ').trim();
    if(!label||label.split(' ').length<2)return;
    const textNodes=[];
    const walker=document.createTreeWalker(heading,NodeFilter.SHOW_TEXT);
    while(walker.nextNode())textNodes.push(walker.currentNode);
    let wordIndex=0;
    textNodes.forEach(textNode=>{
      const fragment=document.createDocumentFragment();
      (textNode.textContent.match(/\s+|[^\s]+/g)||[]).forEach(part=>{
        if(/^\s+$/.test(part)){
          fragment.append(document.createTextNode(part));
          return;
        }
        const word=document.createElement('span');
        word.className='motion-word';
        word.setAttribute('aria-hidden','true');
        word.style.setProperty('--word-index',String(wordIndex++));
        word.textContent=part;
        fragment.append(word);
      });
      textNode.replaceWith(fragment);
    });
    if(!heading.hasAttribute('aria-label'))heading.setAttribute('aria-label',label);
    heading.classList.add('motion-text');
  };

  const register=element=>{
    if(!(element instanceof Element)||seen.has(element))return;
    seen.add(element);
    if(element.matches('main h1,main h2'))splitHeading(element);
    if(element.matches('main img'))element.classList.add('motion-image');
    const siblings=element.parentElement
      ?Array.from(element.parentElement.children).filter(sibling=>sibling.matches(selector))
      :[];
    const delay=Math.min(Math.max(siblings.indexOf(element),0)*65,325);
    element.style.setProperty('--motion-delay',`${delay}ms`);
    element.classList.add('motion-reveal');
    if(observer)observer.observe(element);
    else element.classList.add('is-visible');
  };

  const scan=root=>{
    if(root instanceof Element&&root.matches(selector))register(root);
    if(root.querySelectorAll)root.querySelectorAll(selector).forEach(register);
  };

  body.classList.add('motion-ready');
  if(reducedMotion||!('IntersectionObserver'in window)){
    scan(document);
    return;
  }

  observer=new IntersectionObserver(entries=>{
    entries.forEach(entry=>{
      if(!entry.isIntersecting)return;
      entry.target.classList.add('is-visible');
      if(entry.target.matches('.stats-grid .stat'))animateStat(entry.target);
      observer.unobserve(entry.target);
    });
  },{threshold:.12,rootMargin:'0px'});

  scan(document);
  const additions=new MutationObserver(records=>{
    records.forEach(record=>record.addedNodes.forEach(node=>{
      if(node instanceof Element)scan(node);
    }));
  });
  additions.observe(body,{childList:true,subtree:true});
})();

(()=>{
  if(window.MHEnvironment.settings.enabled===false)return;
  const introKey='mh-cinematic-intro-seen';
  try{
    if(sessionStorage.getItem(introKey)==='true')return;
    sessionStorage.setItem(introKey,'true');
  }catch(error){
    console.warn('The cinematic intro was skipped because session storage is unavailable.',error);
    return;
  }

  const startedAt=performance.now();
  const minimumDisplay=window.matchMedia('(prefers-reduced-motion: reduce)').matches?180:850;
  const loader=document.createElement('div');
  loader.className='site-loader';
  loader.setAttribute('role','dialog');
  loader.setAttribute('aria-modal','true');
  loader.setAttribute('aria-labelledby','site-loader-title');
  loader.innerHTML='<div class="site-loader-globe"><span class="site-loader-orbit site-loader-orbit-latitude"></span><span class="site-loader-orbit site-loader-orbit-longitude"></span><span class="site-loader-inner-grid"></span><img class="site-loader-mark" src="imag/logo-transparent.png" alt=""></div><span class="site-loader-kicker">Learning with purpose</span><span class="site-loader-title" id="site-loader-title">Muslim Hands</span><span class="site-loader-subtitle">School of Excellence</span><span class="site-loader-track" role="progressbar" aria-label="Intro progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span></span></span><button class="site-loader-skip" type="button">Skip intro</button>';
  document.body.append(loader);

  const skip=loader.querySelector('.site-loader-skip');
  const track=loader.querySelector('.site-loader-track');
  let finished=false;
  let timer=0;
  let progressFrame=0;
  let removeEnvironmentListener=()=>{};
  const finish=skipped=>{
    if(finished)return;
    finished=true;
    removeEnvironmentListener();
    window.clearTimeout(timer);
    if(progressFrame)cancelAnimationFrame(progressFrame);
    loader.classList.add('is-hidden');
    window.setTimeout(()=>{
      loader.remove();
      window.removeEventListener('keydown',handleKeydown);
      if(skipped){
        const heading=document.querySelector('main h1');
        if(heading){
          if(!heading.hasAttribute('tabindex'))heading.setAttribute('tabindex','-1');
          heading.focus({preventScroll:true});
        }
      }
    },window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:360);
  };
  removeEnvironmentListener=window.MHEnvironment.subscribe('statechange',detail=>{
    if(!detail.enabled)finish(false);
  });
  const handleKeydown=event=>{
    if(event.key==='Escape'){
      event.preventDefault();
      finish(true);
    }else if(event.key==='Tab'){
      event.preventDefault();
      skip.focus();
    }
  };
  skip.addEventListener('click',()=>finish(true));
  window.addEventListener('keydown',handleKeydown);
  skip.focus({preventScroll:true});

  const updateProgress=now=>{
    if(finished)return;
    const progress=Math.min(100,Math.round(((now-startedAt)/minimumDisplay)*100));
    track.setAttribute('aria-valuenow',String(progress));
    if(progress<100)progressFrame=requestAnimationFrame(updateProgress);
  };
  progressFrame=requestAnimationFrame(updateProgress);
  timer=window.setTimeout(()=>finish(false),Math.max(0,minimumDisplay-(performance.now()-startedAt)));
})();

(()=>{
  const finePointer=window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const environment=window.MHEnvironment;
  const progress=document.createElement('div');
  progress.className='reading-progress';
  progress.setAttribute('role','progressbar');
  progress.setAttribute('aria-label','Page reading progress');
  progress.setAttribute('aria-valuemin','0');
  progress.setAttribute('aria-valuemax','100');
  progress.setAttribute('aria-valuenow','0');
  document.body.append(progress);

  const updateProgress=()=>{
    const maxScroll=document.documentElement.scrollHeight-window.innerHeight;
    const value=maxScroll>0?Math.min(100,Math.max(0,Math.round((window.scrollY/maxScroll)*100))):0;
    progress.style.transform=`scaleX(${value/100})`;
    progress.setAttribute('aria-valuenow',String(value));
  };
  environment.subscribe('scroll',updateProgress);
  environment.subscribe('resize',updateProgress);
  updateProgress();

  if(finePointer){
    const cursor=document.createElement('span');
    cursor.className='custom-cursor';
    cursor.setAttribute('aria-hidden','true');
    cursor.innerHTML='<span class="custom-cursor-dot"></span><span class="custom-cursor-ring"></span>';
    document.body.append(cursor);
    const updateCursorState=detail=>{
      const active=detail.enabled&&detail.settings.cursorEffects&&!detail.reducedMotion;
      document.body.classList.toggle('has-custom-cursor',active);
      if(!active||!detail.pointer.active){
        cursor.classList.remove('is-visible','is-interactive');
        return;
      }
      cursor.style.setProperty('--cursor-x',`${detail.pointer.x.toFixed(1)}px`);
      cursor.style.setProperty('--cursor-y',`${detail.pointer.y.toFixed(1)}px`);
      cursor.classList.add('is-visible');
      cursor.classList.toggle('is-interactive',detail.pointer.interactive);
    };
    environment.subscribe('frame',updateCursorState);
    environment.subscribe('statechange',updateCursorState);
    environment.subscribe('pointerleave',()=>cursor.classList.remove('is-visible','is-interactive'));
    updateCursorState(environment.getSnapshot());
  }

  const parallaxElements=Array.from(document.querySelectorAll('.home-hero-image,.page-hero'));
  const updateParallax=detail=>{
    if(!parallaxElements.length)return;
    const settings=detail.settings;
    const reduced=detail.reducedMotion||!detail.enabled;
    const scrollOffset=reduced?0:Math.max(-24,Math.min(0,-detail.scroll.y*.045*settings.scrollAnimationSpeed));
    parallaxElements.forEach(element=>{
      if(element.matches('.home-hero-image')){
        if(reduced)element.style.removeProperty('translate');
        else element.style.translate=`0 ${scrollOffset.toFixed(1)}px`;
      }else if(reduced){
        element.style.removeProperty('--hero-parallax-y');
      }else{
        const rect=element.getBoundingClientRect();
        const offset=Math.max(-20,Math.min(20,-rect.top*.045*settings.scrollAnimationSpeed));
        element.style.setProperty('--hero-parallax-y',`${offset.toFixed(1)}px`);
      }
    });
  }
  environment.subscribe('scroll',updateParallax);
  environment.subscribe('resize',updateParallax);
  environment.subscribe('statechange',updateParallax);
  updateParallax(environment.getSnapshot());

  const gallery=document.querySelector('.gallery-grid');
  const galleryImages=gallery?Array.from(gallery.querySelectorAll('img')):[];
  if(galleryImages.length){
    const galleryItems=galleryImages.map(source=>{
      const description=(source.alt||'').toLowerCase();
      const category=description.includes('collaboration')
        ?'community'
        :description.includes('building')
          ?'campus'
          :'learning';
      return {source,category};
    });
    const galleryControls=document.createElement('div');
    galleryControls.className='gallery-filters';
    galleryControls.setAttribute('role','group');
    galleryControls.setAttribute('aria-label','Filter illustrative gallery images');
    const filters=[
      {label:'All moments',value:'all'},
      {label:'Learning',value:'learning'},
      {label:'Community',value:'community'},
      {label:'Campus',value:'campus'}
    ];
    let visibleItems=galleryItems;
    const filterButtons=filters.map((filter,index)=>{
      const button=document.createElement('button');
      button.type='button';
      button.className='gallery-filter';
      button.textContent=filter.label;
      button.dataset.galleryFilter=filter.value;
      button.setAttribute('aria-pressed',String(index===0));
      galleryControls.append(button);
      return button;
    });
    gallery.before(galleryControls);

    filterButtons.forEach(button=>button.addEventListener('click',()=>{
      const category=button.dataset.galleryFilter;
      visibleItems=category==='all'
        ?galleryItems
        :galleryItems.filter(item=>item.category===category);
      filterButtons.forEach(filter=>filter.setAttribute('aria-pressed',String(filter===button)));
      visibleItems.forEach((item,index)=>{
        const trigger=item.source.closest('.gallery-lightbox-trigger');
        const tile=trigger||item.source;
        tile.hidden=false;
        if(!reducedMotion&&typeof tile.animate==='function'){
          tile.animate(
            [{opacity:0,transform:'translateY(8px) scale(.985)'},{opacity:1,transform:'none'}],
            {duration:280,delay:Math.min(index*35,175),easing:'cubic-bezier(.2,.7,.2,1)'}
          );
        }
      });
      galleryItems.filter(item=>!visibleItems.includes(item)).forEach(item=>{
        const trigger=item.source.closest('.gallery-lightbox-trigger');
        (trigger||item.source).hidden=true;
      });
      const visibleIndex=new Map(visibleItems.map((item,index)=>[item.source,index]));
      galleryItems.forEach(item=>{
        const index=visibleIndex.get(item.source);
        const trigger=item.source.closest('.gallery-lightbox-trigger');
        if(index!==undefined&&trigger){
          trigger.setAttribute('aria-label',`View image ${index+1} of ${visibleItems.length}: ${item.source.alt||'school gallery image'}`);
        }
      });
    }));

    if(typeof HTMLDialogElement!=='undefined'&&HTMLDialogElement.prototype.showModal){
      const dialog=document.createElement('dialog');
      dialog.className='gallery-lightbox';
      dialog.setAttribute('aria-label','School gallery image viewer');
      const close=document.createElement('button');
      close.type='button';
      close.className='gallery-lightbox-close';
      close.setAttribute('aria-label','Close image viewer');
      close.textContent='×';
      const previous=document.createElement('button');
      previous.type='button';
      previous.className='gallery-lightbox-previous';
      previous.setAttribute('aria-label','Previous image');
      previous.textContent='←';
      const next=document.createElement('button');
      next.type='button';
      next.className='gallery-lightbox-next';
      next.setAttribute('aria-label','Next image');
      next.textContent='→';
      const figure=document.createElement('figure');
      const image=document.createElement('img');
      const caption=document.createElement('figcaption');
      figure.append(image,caption);
      dialog.append(close,previous,figure,next);
      document.body.append(dialog);
      let selectedIndex=0;
      let lastTrigger=null;

      const showImage=index=>{
        selectedIndex=(index+visibleItems.length)%visibleItems.length;
        const source=visibleItems[selectedIndex].source;
        image.src=source.currentSrc||source.src;
        image.alt=source.alt;
        caption.textContent=source.alt;
        previous.disabled=visibleItems.length<2;
        next.disabled=visibleItems.length<2;
        image.classList.remove('is-visible');
        requestAnimationFrame(()=>image.classList.add('is-visible'));
        if(!reducedMotion&&typeof image.animate==='function'){
          image.animate(
            [{opacity:0,transform:'scale(.985)'},{opacity:1,transform:'scale(1)'}],
            {duration:320,easing:'cubic-bezier(.2,.7,.2,1)'}
          );
        }
      };

      galleryItems.forEach((item,index)=>{
        const source=item.source;
        const trigger=document.createElement('button');
        trigger.type='button';
        trigger.className='gallery-lightbox-trigger';
        trigger.setAttribute('aria-label',`View image ${index+1} of ${galleryItems.length}: ${source.alt||'school gallery image'}`);
        source.parentNode.insertBefore(trigger,source);
        trigger.append(source);
        trigger.addEventListener('click',()=>{
          const visibleIndex=visibleItems.findIndex(visibleItem=>visibleItem.source===source);
          if(visibleIndex<0)return;
          lastTrigger=trigger;
          showImage(visibleIndex);
          dialog.showModal();
          close.focus();
        });
      });
      close.addEventListener('click',()=>dialog.close());
      previous.addEventListener('click',()=>showImage(selectedIndex-1));
      next.addEventListener('click',()=>showImage(selectedIndex+1));
      dialog.addEventListener('click',event=>{
        if(event.target===dialog)dialog.close();
      });
      dialog.addEventListener('keydown',event=>{
        if(event.key==='Escape'){event.preventDefault();dialog.close();return;}
        if(event.key==='ArrowLeft'){event.preventDefault();showImage(selectedIndex-1);}
        if(event.key==='ArrowRight'){event.preventDefault();showImage(selectedIndex+1);}
      });
      dialog.addEventListener('close',()=>{
        if(lastTrigger&&!lastTrigger.hidden)lastTrigger.focus();
        else galleryControls.querySelector('[aria-pressed="true"]')?.focus();
      });
    }
  }
})();

if(document.querySelector('.home-page .home-hero')){
  const sceneScript=document.createElement('script');
  sceneScript.src='assets/knowledge-universe.js';
  sceneScript.async=true;
  sceneScript.addEventListener('error',()=>{
    console.warn('The optional learning-universe scene could not be loaded; the homepage hero remains available.');
  },{once:true});
  document.head.append(sceneScript);
}

(()=> {
  const json=async url=>{
    const response=await fetch(url,{headers:{Accept:'application/json'},cache:'no-store'});
    if(!response.ok)throw new Error(`Content request failed (${response.status}).`);
    return response.json();
  };
  const element=(tag,className,text)=>{
    const node=document.createElement(tag);
    if(className)node.className=className;
    if(text)node.textContent=text;
    return node;
  };
  const renderPublicContent=async()=>{
    const pageName=location.pathname.split('/').pop().replace(/\.html$/,'')||'index';
    const pageSlug=pageName==='index'?'home':pageName;
    const contentTargets={
      home:{heroIntro:'.home-hero-copy > p:not(.home-eyebrow)'},
      about:{intro:'.section.white .prose > p:first-of-type'},
      admissions:{intro:'.page-hero p'},
      academics:{intro:'.page-hero p'},
      classes:{intro:'.page-hero p'},
      events:{intro:'.page-hero p'},
      contact:{intro:'.page-hero p'}
    };
    try{
      const {content}=await json(`/api/content/pages/${encodeURIComponent(pageSlug)}`);
      for(const [key,selector] of Object.entries(contentTargets[pageSlug]||{})){
        const target=document.querySelector(selector);
        if(target&&typeof content[key]==='string'&&content[key].trim())target.textContent=content[key];
      }
    }catch(error){console.warn('Optional school page content is unavailable.',error);}

    try{
      const {settings}=await json('/api/content/settings');
      if(pageSlug==='contact'){
        const values=Array.from(document.querySelectorAll('.values-grid .value'));
        const settingOrder=['contact_phone','contact_email','school_address','office_hours'];
        values.forEach((card,index)=>{
          const value=settings[settingOrder[index]];
          const text=card.querySelector('p');
          if(value&&text)text.textContent=value;
        });
        const map=document.querySelector('.map-frame');
        if(map&&settings.maps_embed_url&&/^https:\/\/www\.google\.com\/maps\/embed\?/.test(settings.maps_embed_url)){
          map.src=settings.maps_embed_url;
          map.title='Map showing the school location';
        }
        const notice=document.querySelector('.prose .notice');
        if(notice&&settingOrder.every(key=>Boolean(settings[key])))notice.hidden=true;
      }
      if(pageSlug==='home'&&settings.announcement_text){
        const topbar=document.querySelector('.home-topbar');
        if(topbar){
          const announcement=element('aside','site-announcement',settings.announcement_text);
          announcement.setAttribute('aria-label','School announcement');
          topbar.after(announcement);
        }
      }
    }catch(error){console.warn('Optional school settings are unavailable.',error);}

    try{
      if(pageSlug==='home'){
        const {items}=await json('/api/content/announcements');
        const topbar=document.querySelector('.home-topbar');
        if(items.length&&topbar){
          const section=element('section','site-announcements');
          section.setAttribute('aria-label','School announcements');
          items.forEach(item=>{
            const notice=element('article','site-announcement-item');
            notice.append(element('h2','',item.title),element('p','',item.content));
            section.append(notice);
          });
          topbar.after(section);
        }
      }
    }catch(error){console.warn('School announcements are unavailable.',error);}

    try{
      if(pageSlug==='events'){
        const {items}=await json('/api/content/events');
        if(items.length){
          const section=element('section','section white');
          const container=element('div','container');
          const heading=element('div','section-head');
          heading.append(element('div','kicker','School calendar'),element('h2','', 'Upcoming school events'));
          const cards=element('div','cards');
          items.forEach(item=>{
            const card=element('article','feature-card');
            if(typeof item.image_url==='string'&&/^https:\/\//i.test(item.image_url)){
              const image=element('img');
              image.src=item.image_url;
              image.alt=`School event: ${item.title}`;
              image.loading='lazy';
              card.append(image);
            }
            const body=element('div','feature-body');
            body.append(element('span','number',item.category||'SCHOOL EVENT'),element('h3','',item.title),element('p','',item.description||''));
            const date=element('p','event-date',item.event_date);
            body.append(date);
            card.append(body);
            cards.append(card);
          });
          container.append(heading,cards);
          section.append(container);
          const calendarHeading=Array.from(document.querySelectorAll('h2')).find(node=>node.textContent.trim()==='Events and important dates');
          calendarHeading?.closest('.section')?.after(section);
        }
      }
    }catch(error){console.warn('School event content is unavailable.',error);}

    try{
      if(pageSlug==='teachers'){
        const {items}=await json('/api/content/teachers');
        const section=Array.from(document.querySelectorAll('section')).find(node=>
          Array.from(node.querySelectorAll('.section-head h2')).some(heading=>heading.textContent.trim()==='Teacher profiles'));
        const cards=section?.querySelector('.cards');
        if(items.length&&cards){
          cards.replaceChildren();
          items.forEach(item=>{
            const card=element('article','feature-card');
            if(item.photo){
              const photo=element('img');
              photo.src=item.photo;
              photo.alt=`${item.full_name}, teacher`;
              photo.loading='lazy';
              card.append(photo);
            }
            const body=element('div','feature-body');
            body.append(element('span','number',item.subject||'TEACHER'),element('h3','',item.full_name),element('p','',item.qualification||''));
            card.append(body);
            cards.append(card);
          });
        }
      }
    }catch(error){console.warn('Teacher profiles are unavailable.',error);}

    try{
      if(pageSlug==='gallery'){
        const {items}=await json('/api/content/gallery');
        const grid=document.querySelector('.gallery-grid');
        if(items.length&&grid){
          document.querySelector('.gallery-filters')?.setAttribute('hidden','');
          grid.querySelectorAll('.gallery-lightbox-trigger').forEach(button=>{
            const image=button.querySelector('img');
            if(image)button.replaceWith(image);
          });
          grid.replaceChildren();
          items.forEach(item=>{
            const figure=element('figure','cms-gallery-item');
            const image=element('img');
            image.src=`/api/content/gallery/${item.id}/image`;
            image.alt=item.alt_text;
            image.loading='lazy';
            image.decoding='async';
            figure.append(image,element('figcaption','',item.title));
            grid.append(figure);
          });
        }
      }
    }catch(error){console.warn('School gallery content is unavailable.',error);}

    try{
      if(pageSlug==='faqs'){
        const {items}=await json('/api/content/faqs');
        if(items.length){
          document.querySelectorAll('main .faq-item').forEach(node=>node.remove());
          const cta=document.querySelector('main .cta-band');
          items.forEach(item=>{
            const block=element('article','faq-item');
            block.append(element('h3','',item.question),element('p','',item.answer));
            cta?.before(block);
          });
        }
      }
    }catch(error){console.warn('FAQ content is unavailable.',error);}
  };
  renderPublicContent();
})();
