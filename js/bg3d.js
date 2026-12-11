/* 3D-фон: волнистое поле из светящихся точек в перспективе и медленная «пыль» над ним.
   Чистый WebGL без библиотек: один шейдер, два вызова отрисовки, ~5–10 тыс. точек.
   Цвета следуют теме (тёмно-синяя / светлая). Камера чуть следует за курсором и прокруткой.
   Пауза, когда вкладка скрыта; при «уменьшении движения» — один неподвижный кадр.
   Если WebGL недоступен, остаётся обычный CSS-фон (свечение .bgfx). */
(function(){
"use strict";
var cv=document.getElementById("bg3d");if(!cv)return;
var root=document.documentElement,
    mq=window.matchMedia?matchMedia("(prefers-reduced-motion: reduce)"):{matches:false},
    coarse=window.matchMedia?matchMedia("(pointer: coarse)").matches:false,
    gl=null;
try{gl=cv.getContext("webgl",{alpha:true,antialias:false,depth:false,stencil:false,premultipliedAlpha:true,powerPreference:"low-power"})}catch(e){}
if(!gl)return;

var VS=[
"precision highp float;",
"attribute vec3 aP;",
"uniform float uT,uAsp,uK,uDpr;",
"uniform vec2 uCam;",
"varying float vA,vH;",
"float wave(vec2 q,float t){",
"  return .55*sin(q.x*.36+t*.5)*cos(q.y*.3-t*.36)+.3*sin((q.x+q.y)*.6-t*.72)+.13*sin(q.x*1.1-q.y*.8+t*1.2);",
"}",
"void main(){",
"  vec3 p;float h,s;",
"  if(uK<.5){",
"    float z=aP.y,x=aP.x*(z*.62+1.6)*max(uAsp,.62);",
"    h=wave(vec2(x,z),uT);p=vec3(x,h-2.7,-z);s=1.;",
"  }else{",
"    float seed=fract(sin(dot(aP.xz,vec2(12.9898,78.233)))*43758.5453);",
"    p=aP;p.y=mod(p.y+uT*(.12+.1*seed)+8.,16.)-8.;p.x+=sin(uT*.2+seed*6.283)*.6;",
"    h=.35+.65*(.5+.5*sin(uT*(.6+seed)+seed*30.));s=.6+seed*.8;",
"  }",
"  float cy=cos(uCam.x),sy=sin(uCam.x);p.xz=vec2(cy*p.x+sy*p.z,-sy*p.x+cy*p.z);",
"  float cp=cos(uCam.y),sp=sin(uCam.y);p.yz=vec2(cp*p.y-sp*p.z,sp*p.y+cp*p.z);",
"  float d=-p.z;",
"  if(d<.5){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=0.;vA=0.;vH=0.;return;}",
"  gl_Position=vec4(p.x*1.7/uAsp,p.y*1.7,0.,d);",
"  if(uK<.5){",
"    gl_PointSize=clamp(15./d,1.,5.5)*uDpr;",
"    vA=(1.-smoothstep(7.,36.,d))*smoothstep(1.2,4.,d)*(.22+.78*smoothstep(-.7,.95,h));vH=h;",
"  }else{",
"    gl_PointSize=clamp(22.*s/d,1.,6.)*uDpr;",
"    vA=.5*h*(1.-smoothstep(10.,34.,d))*smoothstep(2.,6.,d);vH=2.;",
"  }",
"}"].join("\n");
var FS=[
"precision mediump float;",
"uniform vec3 uC1,uC2,uC3;uniform float uI;",
"varying float vA,vH;",
"void main(){",
"  vec2 c=gl_PointCoord-.5;float r=dot(c,c)*4.;",
"  if(r>1.)discard;",
"  float a=1.-r;a=a*a*vA*uI;",
"  vec3 col=vH>1.5?uC3:mix(uC1,uC2,clamp(vH*.55+.5,0.,1.));",
"  gl_FragColor=vec4(col*a,a);",
"}"].join("\n");

var prog,loc={},bufW,bufD,nW=0,nD=0,raf=0,lost=false,started=false,last=0,
    dpr=1,cam={x:0,y:.2},ptr={x:0,y:0},scr=0,col;

function sh(type,src){var s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s}
function init(){
  prog=gl.createProgram();
  gl.attachShader(prog,sh(gl.VERTEX_SHADER,VS));gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,FS));
  gl.linkProgram(prog);if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  ["uT","uAsp","uK","uDpr","uCam","uC1","uC2","uC3","uI"].forEach(function(n){loc[n]=gl.getUniformLocation(prog,n)});
  loc.aP=gl.getAttribLocation(prog,"aP");
  // поле: столбцы по ширине экрана (u от -1.1 до 1.1), ряды в глубину; нечётные ряды сдвинуты — узор мягче
  var small=Math.min(innerWidth,innerHeight)<600,cols=small?84:132,rows=small?58:76,a=[],i,j;
  for(j=0;j<rows;j++){var k=j/(rows-1),z=1.6+34.4*Math.pow(k,1.45),off=(j%2)*.5;
    for(i=0;i<cols;i++)a.push(-1.1+2.2*(i+off)/(cols-1),z,0)}
  nW=a.length/3;bufW=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,bufW);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(a),gl.STATIC_DRAW);
  // пыль: редкие точки в объёме перед и над полем
  var d=[],m=small?80:150;
  for(i=0;i<m;i++)d.push((Math.random()*2-1)*15,(Math.random()*2-1)*8,-(5+Math.random()*27));
  nD=m;bufD=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,bufD);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(d),gl.STATIC_DRAW);
  gl.enableVertexAttribArray(loc.aP);
  gl.disable(gl.DEPTH_TEST);gl.enable(gl.BLEND);
  paint();
}
function paint(){ // цвета темы
  var dark=root.getAttribute("data-theme")!=="light";
  col=dark?{c1:[.13,.32,.86],c2:[.6,.78,1],c3:[.66,.7,1],i:1,add:true}
          :{c1:[.12,.23,.6],c2:[.31,.27,.9],c3:[.3,.36,.78],i:.62,add:false};
  if(!prog)return;
  gl.uniform3fv(loc.uC1,col.c1);gl.uniform3fv(loc.uC2,col.c2);gl.uniform3fv(loc.uC3,col.c3);gl.uniform1f(loc.uI,col.i);
  if(col.add)gl.blendFunc(gl.ONE,gl.ONE);else gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
}
function size(){
  dpr=Math.min(window.devicePixelRatio||1,coarse?1.5:1.75);
  var w=cv.clientWidth||innerWidth,h=cv.clientHeight||innerHeight;
  cv.width=Math.max(1,Math.round(w*dpr));cv.height=Math.max(1,Math.round(h*dpr));
  gl.viewport(0,0,cv.width,cv.height);
}
function draw(t){
  cam.x+=(ptr.x*.1-cam.x)*.04;
  cam.y+=(.2+ptr.y*.05+scr*.07-cam.y)*.04;
  gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
  gl.uniform1f(loc.uT,t);gl.uniform1f(loc.uAsp,cv.width/cv.height);gl.uniform1f(loc.uDpr,dpr);gl.uniform2f(loc.uCam,cam.x,cam.y);
  gl.uniform1f(loc.uK,0);gl.bindBuffer(gl.ARRAY_BUFFER,bufW);gl.vertexAttribPointer(loc.aP,3,gl.FLOAT,false,0,0);gl.drawArrays(gl.POINTS,0,nW);
  gl.uniform1f(loc.uK,1);gl.bindBuffer(gl.ARRAY_BUFFER,bufD);gl.vertexAttribPointer(loc.aP,3,gl.FLOAT,false,0,0);gl.drawArrays(gl.POINTS,0,nD);
  if(!started){started=true;cv.classList.add("on");root.classList.add("has3d")}
}
var T0=performance.now(),still=12;
function frame(now){
  raf=0;if(lost||document.hidden)return;
  if(mq.matches){draw(still);return}           // меньше движения: один кадр
  raf=requestAnimationFrame(frame);
  if(coarse&&now-last<30)return;                // на телефоне ~30 кадров/с — бережём батарею
  last=now;draw((now-T0)/1000*.85+still);
}
function kick(){if(!raf&&!lost)raf=requestAnimationFrame(frame)}

try{init();size()}catch(e){return}
addEventListener("resize",function(){size();if(mq.matches)kick()});
addEventListener("pointermove",function(e){ptr.x=e.clientX/innerWidth*2-1;ptr.y=e.clientY/innerHeight*2-1},{passive:true});
addEventListener("scroll",function(){scr=Math.min(1,(window.scrollY||0)/Math.max(1,innerHeight))},{passive:true});
document.addEventListener("visibilitychange",function(){if(!document.hidden)kick()});
if(mq.addEventListener)mq.addEventListener("change",kick);
new MutationObserver(function(){paint();if(mq.matches)kick()}).observe(root,{attributes:true,attributeFilter:["data-theme"]});
cv.addEventListener("webglcontextlost",function(e){e.preventDefault();lost=true;if(raf)cancelAnimationFrame(raf);raf=0},false);
cv.addEventListener("webglcontextrestored",function(){lost=false;try{init();size();kick()}catch(e){}},false);
kick();
})();
