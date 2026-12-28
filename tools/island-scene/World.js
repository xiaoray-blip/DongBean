import * as T from "three";
import {scenery} from "./Scenery";
export {createPreview} from "./Scenery";
import {garden} from "./Garden";
import {furniture} from "./Props";

const V=T.Vector3;
const tau=2*Math.PI;
function shadow(radius){
 const c=document.createElement("canvas");c.width=c.height=64;const g=c.getContext("2d");
 const grad=g.createRadialGradient(32,32,0,32,32,32);grad.addColorStop(0,"rgba(36,68,32,.46)");grad.addColorStop(.55,"rgba(39,67,32,.18)");grad.addColorStop(1,"rgba(44,58,23,0)");g.fillStyle=grad;g.fillRect(0,0,64,64);
 const mat=new T.MeshBasicMaterial({transparent:true,map:new T.CanvasTexture(c),depthWrite:false});
 const mesh=new T.Mesh(new T.PlaneGeometry(radius*2,radius*2),mat);mesh.rotation.x=-Math.PI/2;mesh.position.y=.045;return mesh;
}
export function createWorld({el,items,labels,pose,choose,feedback,reduced,layout,askBean}){
 const renderer=new T.WebGLRenderer({canvas:el,antialias:true,alpha:true,powerPreference:"high-performance"});
 renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
 const scene=new T.Scene(),camera=new T.OrthographicCamera(-8,8,5,-5,.1,60);
 const hemi=new T.HemisphereLight(0xfffdf6,0xcaeed9,1.65);
 const light=new T.DirectionalLight(0xfff4de,2.15);light.position.set(-4,10,6);
 light.castShadow=true;Object.assign(light.shadow.camera,{left:-7,right:7,top:7,bottom:-7,near:.2,far:27});
 light.shadow.mapSize.set(1024,1024);light.shadow.normalBias=.018;light.shadow.bias=-.00045;
 const rim=new T.DirectionalLight(0xffefc4,1.1);rim.position.set(4,4,-8);
 scene.add(hemi,light,rim);
 const breeze=garden(scene);
 const lantern=new T.PointLight(0xffbb58,0,6.2,1.55);
 lantern.position.set(0,2.45,.45);scene.add(lantern);
 const glow=document.createElement("canvas");glow.width=glow.height=64;
 const brush=glow.getContext("2d"),dot=brush.createRadialGradient(32,32,0,32,32,32);
 for(const [s,c] of [[0,"#ffffff"],[.13,"#fff9bf"],[.25,"#ffcf5c9c"],[.6,"#ffcb5030"],[1,"#fcca4400"]])dot.addColorStop(s,c);
 brush.fillStyle=dot;brush.fillRect(0,0,64,64);
 const points=new T.BufferGeometry(),sparks=new T.BufferAttribute(new Float32Array(45*3),3);
 points.setAttribute("position",sparks);
 const flies=new T.Points(points,new T.PointsMaterial({map:new T.CanvasTexture(glow),transparent:true,blending:T.AdditiveBlending,size:22,depthWrite:false}));
 flies.frustumCulled=false;scene.add(flies);
 let lastSky=null;
 function atmosphere(t){
   const sky=el.parentElement.querySelector(".db-island-wall")?.dataset.wall||"none";
   if(sky!==lastSky){
    lastSky=sky;
    const night=sky==="moon"||sky==="ink"||sky==="dusk",warm=sky==="peach";
    hemi.color.set(night?0x86b3ff:0xfffdf6);hemi.groundColor.set(night?0x5478be:0xcaeed9);
    hemi.intensity=night?1.08:1.65;
    light.color.set(night?0x89c7ff:warm?0xffbb89:0xfff4de);
    light.intensity=night?1.52:2.15;
    rim.color.set(night?0x9cceff:0xffefc4);rim.intensity=night?2.3:1.1;
    lantern.intensity=night?6.3:0;flies.visible=night;
   }
   breeze(t,sky);
   if(flies.visible){
    for(let i=0;i<sparks.count;i++){
      const a=i*2.4+.078*t,r=4.6+Math.sin(i*5.7+t*.4)*.54;
      sparks.setXYZ(i,r*Math.cos(a),.55+.7*Math.sin(i*12.4+t*.58)+.64*Math.cos(i*7.13),r*Math.sin(a));
    }
    sparks.needsUpdate=true;
   }
 }
 const ripple=new T.Mesh(new T.RingGeometry(.86,1,48),new T.MeshBasicMaterial({color:0xfffede,transparent:true,depthWrite:false,side:T.DoubleSide}));
 ripple.rotation.x=-Math.PI/2;ripple.visible=false;scene.add(ripple);
 let tapped=-10;
 const props=items.map((cell,i)=>{
   const n=items.length;
   const pos=n===1?[-1.6,-.1]:n===2?[[ -2.1,-.48],[2.1,-.48]][i]:n===3?[[-2.65,.55],[0,-2.1],[2.65,.55]][i]
    :n===4?[[-2,-1.88],[2,-1.88],[-2.62,1.54],[2.62,1.54]][i]:[Math.sin(i*tau/n)*3.13,-Math.cos(i*tau/n)*3.13];
   const point=layout.get(cell.id)||pos;
   const root=new T.Group(),body=furniture(cell.kind);
   root.position.set(point[0],.01,point[1]);root.rotation.y=-point[0]*.12;
   root.add(body,shadow(1.38));scene.add(root);
   const sc=Math.min(1.2,1.44-n*.06,6.4/n);
   root.scale.setScalar(sc);
   const height=new T.Box3().setFromObject(root).max.y;
   return {root,body,sc,height,cell,label:labels[i],pos};
 });
 const decor=scenery(scene,props);
 const bean=new T.InstancedMesh(new T.SphereGeometry(1,24,16),new T.MeshStandardMaterial({roughness:.48}),154);
 bean.frustumCulled=false;bean.castShadow=true;bean.receiveShadow=true;
 const hero=new T.Group(),spot=shadow(.82);hero.add(bean,spot);hero.position.set(items.length===1?1.2:0,.03,.96);scene.add(hero);bean.scale.setScalar(.395);
 const target=hero.position.clone(),mat=new T.Matrix4(),tint=new T.Color(),ray=new T.Raycaster(),plane=new T.Plane(new V(0,1,0),0);
 let width=0,height=0,angle=0,zoom=1,tilt=.50,active=false,raf=0,then=0,yaw=0,time=0,walk=0,opening=-1,hover=-1,edit=false,drag,started=-100;
 const keys=new Set();
 const small=()=>width<650;
 function resize(){
   const w=el.clientWidth,h=el.clientHeight;
   if(!w||!h)return;
   if(w!==width||h!==height){width=w;height=h;renderer.setPixelRatio(Math.min(1.65,devicePixelRatio,Math.sqrt(2400000/(width*height))));renderer.setSize(w,h,false)}
   const ratio=width/height,half=Math.max(4.62,5.94/ratio)/zoom;
   Object.assign(camera,{left:-half*ratio,right:half*ratio,top:half,bottom:-half});
   const focus=height<450?.2:.34;
   camera.position.set(17*Math.sin(angle)*Math.cos(tilt),focus+17*Math.sin(tilt),17*Math.cos(angle)*Math.cos(tilt));
   camera.lookAt(0,focus,0);camera.updateProjectionMatrix();camera.updateMatrixWorld();
 }
 function pick(e,ground=false){
   const r=el.getBoundingClientRect();
   ray.setFromCamera({x:(e.clientX-r.left)/r.width*2-1,y:1-(e.clientY-r.top)/r.height*2},camera);
   if(ground)return ray.ray.intersectPlane(plane,new V());
   return props.map((p,i)=>[i,ray.intersectObject(p.body,true)[0]?.distance??Infinity]).filter(p=>isFinite(p[1])).sort((a,b)=>a[1]-b[1])[0]?.[0]??-1;
 }
 function move(pt){
   if(!active||edit||!pt)return;
   pt.y=0;pt.clampLength(0,4.08);target.copy(pt);target.y=.03;opening=-1;
 }
 function approach(index){
   if(!active||!props[index]||edit)return;
   const p=props[index].root.position.clone();const offset=p.clone().multiplyScalar(-1);offset.y=0;
   if(offset.length()<.01)offset.z=1;
   p.addScaledVector(offset.normalize(),1.05);
   move(p);opening=index;feedback("pick");started=time;
 }
 function down(e){
   if(e.button!==0||!active)return;
   el.focus({preventScroll:true});el.setPointerCapture(e.pointerId);const i=pick(e);
   drag={i,x:e.clientX,y:e.clientY,a:angle,t:tilt,moved:false,id:e.pointerId};
 }
 function pointer(e){
   if(!active)return;
   if(!drag){hover=pick(e);el.style.cursor=hover<0?"grab":edit?"move":"pointer";return;}
   const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
   if(Math.hypot(dx,dy)>4)drag.moved=true;
   if(!drag.moved)return;
   if(edit&&drag.i>=0){
    const p=pick(e,true);if(!p)return;p.y=0;p.clampLength(1.16,3.8);
    if(!props.some((o,j)=>j!==drag.i&&o.root.position.distanceTo(p)<1.67*Math.min(o.sc,1))){
      const r=props[drag.i].root;r.position.set(p.x,.01,p.z);r.rotation.y=-p.x*.12;
      layout.set(items[drag.i].id,[p.x,p.z]);decor.place();
    }
   }else{angle=drag.a-dx*.007;tilt=T.MathUtils.clamp(drag.t+dy*.004,.27,.91);resize()}
 }
 function up(e){
   if(!drag||drag.id!==e.pointerId)return;
   const {i,moved}=drag;drag=null;
   if(!moved&&!edit&&e.type!=="pointercancel"){
    // Test the animated companion after release, never during a drag. Keep
    // the nearest furniture pick if it obscures the companion.
    const ground=pick(e,true);
    if(askBean){
      bean.computeBoundingSphere();
      const hit=ray.intersectObject(bean,false)[0];
      if(hit&&(i<0||hit.distance<(ray.intersectObject(props[i].body,true)[0]?.distance??Infinity))){
        opening=-1;target.copy(hero.position);askBean();return;
      }
    }
    if(i>=0)approach(i);
    else{
     move(ground);tapped=time;ripple.position.set(target.x,.068,target.z);
    }
   }
 }
 function wheel(e){if(e.ctrlKey)return;e.preventDefault();zoom=T.MathUtils.clamp(zoom*Math.exp(-e.deltaY*.001),.78,1.72);resize()}
 function key(e){
   if(!active||edit||e.ctrlKey||e.metaKey||e.altKey)return;
   const k=e.key.toLowerCase();
   if(/^(w|a|s|d|arrowup|arrowdown|arrowleft|arrowright|enter| )$/.test(k)){
    e.preventDefault();e.stopPropagation();
    if(e.type==="keyup"){keys.delete(k);return}
    if(k==="enter"||k===" "){if(!e.repeat)approach(props.map((p,i)=>({i,d:p.root.position.distanceTo(hero.position)})).sort((a,b)=>a.d-b.d)[0]?.i);return}
    keys.add(k);
   }
 }
 const clear=()=>{keys.clear();drag=null;hover=-1};
 const handlers={pointerdown:down,pointermove:pointer,pointerup:up,pointercancel:up,pointerleave:()=>hover=-1,wheel,keydown:key,keyup:key,blur:clear,webglcontextlost:e=>{e.preventDefault();feedback("lost")}};
 for(const [k,f]of Object.entries(handlers))el.addEventListener(k,f,{passive:false});
 const watcher=new ResizeObserver(resize);watcher.observe(el);
 const point=new V();
 function tick(now){
   if(!active)return;
   raf=requestAnimationFrame(tick);if(now-then<(reduced&&!keys.size&&opening<0?80:29))return;
   const dt=Math.min(.07,(now-then)/1000);then=now;time+=dt;
   if(!width||!height){resize();return}
   const held=(k,q)=>Number(keys.has(k)||keys.has(q));
   let dx=held("d","arrowright")-held("a","arrowleft"),dz=held("s","arrowdown")-held("w","arrowup");
   if(dx||dz){move(new V(dx,0,dz).normalize().applyAxisAngle(new V(0,1,0),angle).multiplyScalar(4.8*dt).add(hero.position))}
   const diff=target.clone().sub(hero.position),dist=diff.length(),moving=dist>.009;
   if(moving){
    hero.position.addScaledVector(diff,Math.min(1,(reduced?1:dt*(opening>=0?6.5:4.7))/dist));
    yaw=Math.atan2(diff.x,diff.z);walk+=dt*12;
   }else yaw+=Math.atan2(Math.sin(angle-yaw),Math.cos(angle-yaw))*Math.min(1,dt*5);
   if(opening>=0&&(!moving||time-started>.9)){
     const id=items[opening].id;opening=-1;target.copy(hero.position);choose(id);
   }
   const solids=pose(reduced?0:time,yaw,reduced?0:moving?Math.sin(walk):0);
   bean.count=solids.length;
   solids.forEach(({axes:[a,b,c],center:p,color},i)=>{
    mat.set(a[0],b[0],c[0],p[0],a[1],b[1],c[1],p[1],a[2],b[2],c[2],p[2],0,0,0,1);
    bean.setMatrixAt(i,mat);bean.setColorAt(i,tint.set(color));
   });
   bean.instanceMatrix.needsUpdate=true;bean.instanceColor.needsUpdate=true;
   const age=time-tapped;
   ripple.visible=age<.62&&!edit;
   if(ripple.visible){ripple.scale.setScalar(reduced?.3:.12+age*.69);ripple.material.opacity=1-age/.62}
   atmosphere(reduced?0:time);
   props.forEach(({root,body,sc,height:h,label},i)=>{
    const hot=hover===i||opening===i||edit&&drag?.i===i;
    body.position.y+=(Number(hot)*.11-body.position.y)*Math.min(1,dt*10);
    if(!label)return;
    point.copy(root.position);point.y+=h+.13;point.project(camera);
    const x=T.MathUtils.clamp((point.x+1)*width/2,52,width-52),y=T.MathUtils.clamp((1-point.y)*height/2,33,height-32);
    label.style.left=Math.round(x)+"px";label.style.top=Math.round(y)+"px";label.style.zIndex=String(Math.floor((1-point.z)*100));label.hidden=Math.abs(point.x)>1.08||Math.abs(point.y)>1.06;
    label.dataset.hot=String(hot);label.dataset.compact=String(items.length>5||small());
   });
   renderer.render(scene,camera);
 }
 function run(value){
   active=value&&!document.hidden;
   cancelAnimationFrame(raf);clear();
   if(active){resize();then=performance.now()-100;raf=requestAnimationFrame(tick)}else opening=-1;
 }
 return {run,approach,decorate:decor.update,edit(value){edit=value;clear();opening=-1;target.copy(hero.position)},reset(){
    zoom=1;angle=0;tilt=.5;resize();
    if(edit){props.forEach(({root,pos,cell})=>{root.position.set(pos[0],.01,pos[1]);root.rotation.y=-pos[0]*.12;layout.delete(cell.id)});decor.place()}
   },dispose(){
    run(false);watcher.disconnect();
    for(const [k,f]of Object.entries(handlers))el.removeEventListener(k,f);
    const done=new Set();
    function release(x){if(x&&!done.has(x)){done.add(x);x.dispose?.()}}
    scene.traverse(n=>{release(n.geometry);for(const m of [].concat(n.material||[])){release(m.map);release(m)}if(n.isInstancedMesh)release(n)});
    light.shadow.dispose();renderer.dispose();
   }};
}

