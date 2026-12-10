import logos from './streaming-logos.js';

export function stockIndicator(stock){
  const badge=document.createElement('span');
  let state='empty',label='(0) Sin stock disponible';
  if(stock>=5){state='available';label='('+stock+') disponibles'}
  else if(stock>=2){state='low';label='('+stock+') Pocas unidades disponibles'}
  else if(stock===1){state='last';label='(1) Última disponible'}
  badge.className='stock-indicator stock-'+state;
  badge.textContent=label;
  return badge;
}

function startBubbles(){
  if(!logos.length) return;
  const canvas=document.createElement('canvas');
  const context=canvas.getContext('2d');
  if(!context) return;
  canvas.className='streaming-bubbles';
  canvas.setAttribute('aria-hidden','true');
  document.body.prepend(canvas);

  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const bubbles=logos.map((source,index)=>{
    const logo=new Image();
    logo.src=source;
    const angle=index*2.39996+.5;
    return {logo,radius:0,size:.65+.35*((index*.618034)%1),x:0,y:0,vx:Math.cos(angle)*32,vy:Math.sin(angle)*32};
  });
  let width,height,radius,frame,last;

  function draw(){
    context.clearRect(0,0,width,height);
    for(const {logo,x,y,radius} of bubbles){
      context.save();
      context.beginPath();
      context.arc(x,y,radius,0,Math.PI*2);
      context.clip();
      if(logo.complete&&logo.naturalWidth){
        const scale=1.12*radius/Math.max(logo.naturalWidth,logo.naturalHeight);
        const w=logo.naturalWidth*scale,h=logo.naturalHeight*scale;
        context.globalAlpha=.46;
        context.drawImage(logo,x-w/2,y-h/2,w,h);
        context.globalAlpha=1;
      }

      const rim=context.createRadialGradient(x,y,radius*.55,x,y,radius);
      rim.addColorStop(0,'rgba(161,211,243,0)');
      rim.addColorStop(.48,'rgba(140,206,245,.045)');
      rim.addColorStop(.8,'rgba(165,222,255,.21)');
      rim.addColorStop(.96,'rgba(212,240,255,.52)');
      rim.addColorStop(1,'rgba(218,243,255,.12)');
      context.fillStyle=rim;
      context.fillRect(x-radius,y-radius,radius*2,radius*2);

      for(const [dx,dy,size,alpha] of [[-.50,-.68,.55,.44],[.30,.89,.55,.27],[.81,-.28,.32,.16]]){
        const hx=x+dx*radius,hy=y+dy*radius;
        const light=context.createRadialGradient(hx,hy,0,hx,hy,size*radius);
        light.addColorStop(0,'rgba(241,249,255,'+alpha+')');
        light.addColorStop(.38,'rgba(184,227,255,'+alpha*.55+')');
        light.addColorStop(1,'rgba(165,217,255,0)');
        context.fillStyle=light;
        context.fillRect(x-radius,y-radius,radius*2,radius*2);
      }
      context.restore();
    }
  }

  function clamp(bubble,reflect){
    const {radius}=bubble;
    for(const [axis,velocity,limit] of [['x','vx',width],['y','vy',height]]){
      if(bubble[axis]<radius){
        bubble[axis]=radius;
        if(reflect) bubble[velocity]=Math.abs(bubble[velocity]);
      }else if(bubble[axis]>limit-radius){
        bubble[axis]=limit-radius;
        if(reflect) bubble[velocity]=-Math.abs(bubble[velocity]);
      }
    }
  }

  function step(time){
    const dt=last===undefined?0:Math.min((time-last)/1000,.032);
    last=time;
    for(const bubble of bubbles){
      bubble.x+=bubble.vx*dt;
      bubble.y+=bubble.vy*dt;
      clamp(bubble,true);
    }
    for(let i=0;i<bubbles.length;i++){
      for(let j=i+1;j<bubbles.length;j++){
        const a=bubbles[i],b=bubbles[j];
        const dx=b.x-a.x,dy=b.y-a.y;
        const distance=Math.hypot(dx,dy);
        const overlap=a.radius+b.radius-distance;
        if(overlap<=0) continue;

        const nx=distance?dx/distance:1,ny=distance?dy/distance:0;
        const massA=a.radius**2,massB=b.radius**2;
        const shareA=massB/(massA+massB),shareB=1-shareA;
        a.x-=nx*overlap*shareA;
        a.y-=ny*overlap*shareA;
        b.x+=nx*overlap*shareB;
        b.y+=ny*overlap*shareB;

        const speed=(a.vx-b.vx)*nx+(a.vy-b.vy)*ny;
        if(speed>0){
          a.vx-=2*speed*shareA*nx;
          a.vy-=2*speed*shareA*ny;
          b.vx+=2*speed*shareB*nx;
          b.vy+=2*speed*shareB*ny;
        }
      }
    }
    for(const bubble of bubbles) clamp(bubble,true);
    draw();
    frame=requestAnimationFrame(step);
  }

  function resize(){
    const oldWidth=width,oldHeight=height;
    width=canvas.clientWidth;
    height=canvas.clientHeight;
    const density=Math.min(devicePixelRatio||1,2);
    canvas.width=width*density;
    canvas.height=height*density;
    context.setTransform(density,0,0,density,0,0);
    const columns=Math.max(1,Math.ceil(Math.sqrt(bubbles.length*width/Math.max(1,height))));
    const rows=Math.ceil(bubbles.length/columns);
    radius=Math.min(width<600?60:100,width/(columns*2.4),height/(rows*2.4));
    bubbles.forEach((bubble,i)=>{
      bubble.radius=radius*bubble.size;
      bubble.x=oldWidth?bubble.x/oldWidth*width:(i%columns+.5)*width/columns;
      bubble.y=oldHeight?bubble.y/oldHeight*height:(Math.floor(i/columns)+.5)*height/rows;
      clamp(bubble,false);
    });
    draw();
  }

  function syncMotion(){
    cancelAnimationFrame(frame);
    last=undefined;
    if(motion.matches) draw();
    else frame=requestAnimationFrame(step);
  }

  bubbles.forEach(({logo})=>logo.addEventListener('load',draw));
  window.addEventListener('resize',resize,{passive:true});
  motion.addEventListener('change',syncMotion);
  resize();
  syncMotion();
}

startBubbles();
