import * as T from "three";
import {cottageDetails} from "./Cottage";

// All input is already checked by the recipe compiler. Both the preview and
// the existing island use unit primitives and a single draw call per shape.
const primitives={
  box:()=>new T.BoxGeometry(1,1,1),
  sphere:()=>new T.SphereGeometry(.5,24,16),
  cylinder:()=>new T.CylinderGeometry(.5,.5,1,24),
  cone:()=>new T.CylinderGeometry(0,.5,1,24)
};

function build(parts,recipe){
  const root=new T.Group();
  const center=new T.Box3(),size=new T.Vector3(),point=new T.Vector3();
  for(const p of parts){
    size.fromArray(p.size).multiplyScalar(.5);
    center.expandByPoint(point.fromArray(p.position).add(size));
    center.expandByPoint(point.fromArray(p.position).sub(size));
  }
  const offset=center.getCenter(new T.Vector3());
  offset.y=0;
  const dimensions=center.getSize(new T.Vector3());
  const halfDiagonal=Math.hypot(dimensions.x,dimensions.z);
  root.scale.setScalar(1/Math.max(.05,halfDiagonal,dimensions.y));
  const surfaces=parts.concat(cottageDetails(parts,recipe));
  const matrix=new T.Matrix4(),color=new T.Color();
  for(const [shape,geometry] of Object.entries(primitives)){
    const group=surfaces.filter(p=>p.shape===shape);
    if(!group.length)continue;
    const mesh=new T.InstancedMesh(geometry(),new T.MeshStandardMaterial({roughness:.65}),group.length);
    group.forEach((p,index)=>{
      matrix.makeScale(...p.size).setPosition(point.fromArray(p.position).sub(offset));
      mesh.setMatrixAt(index,matrix);mesh.setColorAt(index,color.set(p.color));
    });
    mesh.castShadow=mesh.receiveShadow=true;
    root.add(mesh);
  }
  return root;
}

function remove(object){
  if(!object)return;
  object.removeFromParent();
  for(const child of object.children){
    child.geometry.dispose();
    child.material.dispose();
    child.dispose();
  }
}

export function scenery(scene,props){
  let current;
  let preferred=0;
  // Prefer the back lawn. Re-evaluate after furniture moves instead of
  // changing the user's layout, the hero, picking targets or camera.
  function place(){
    if(!current)return;
    let score=-Infinity;
    for(let i=-10;i<=10;i++){
      const angle=i*Math.PI/15,x=3.2*Math.sin(angle),z=-3.2*Math.cos(angle);
      const space=Math.min(2.6,...props.map(p=>Math.hypot(x-p.root.position.x,z-p.root.position.z)));
      const free=space-.12*Math.abs(angle-preferred);
      if(free>score){
        score=free;
        current.position.set(x,.045,z);
        current.rotation.y=-angle*.32;
      }
    }
  }
  return {place,update(parts,recipe){
    remove(current);
    current=undefined;
    if(parts.length){
      // Keep a small front door clear of the central character's leaves.
      preferred=recipe?.spec.preset==="house"?Math.PI*2/15:0;
      current=build(parts,recipe);
      current.scale.multiplyScalar(1.88);
      scene.add(current);
      place();
    }
  }};
}

// A demand-rendered turntable. No animation loop or new contexts are
// created until the user explicitly opens the 3D tool.
export function createPreview(el){
  const renderer=new T.WebGLRenderer({canvas:el,alpha:true,antialias:true});
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.05,10);
  const sun=new T.DirectionalLight(0xfff1d5,2.2);
  sun.position.set(2,4,3);
  const rim=new T.DirectionalLight(0xd9eaff,1.15);
  rim.position.set(-2,1,-3);
  const floor=new T.GridHelper(2.4,16,0x72aaa0,0xa4cabe);
  scene.add(sun,rim,new T.HemisphereLight(0xfffdf9,0xd5f4e1,1.6),floor);
  let source,object,target=.25;
  return {
    draw(parts,yaw,pitch,zoom,recipe){
      const w=el.clientWidth,h=el.clientHeight;
      if(!w||!h)return;
      if(source!==parts){
        remove(object);source=parts;object=build(parts,recipe);scene.add(object);
        target=new T.Box3().setFromObject(object).getCenter(new T.Vector3()).y;
      }
      const ratio=w/h,half=.72*Math.max(1,1/ratio)/zoom;
      Object.assign(camera,{left:-half*ratio,right:half*ratio,top:half,bottom:-half});
      camera.position.set(3*Math.sin(yaw)*Math.cos(pitch),target+3*Math.sin(pitch),3*Math.cos(yaw)*Math.cos(pitch));
      camera.lookAt(0,target,0);camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(2,devicePixelRatio,Math.sqrt(1600000/(w*h))));
      renderer.setSize(w,h,false);
      renderer.render(scene,camera);
    },
    dispose(){remove(object);floor.dispose();renderer.dispose()}
  };
}
