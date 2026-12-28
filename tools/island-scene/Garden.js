import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

// All foliage is deterministic. The meadow stays still when a scene is remounted.
export function garden(scene){
  const {sin,cos,PI}=Math, tau=2*PI, V=T.Vector3
  let seed=370024
  const rand=()=> (seed=seed*16807%2147483647)/2147483647
  const range=(a,b)=>a+(b-a)*rand(), pick=a=>a[Math.floor(rand()*a.length)]
  const land=new T.Group()
  land.name='Garden · meadow'
  scene.add(land)
  const material=new T.MeshLambertMaterial({vertexColors:true})
  const instances=new Map()
  // A little baked ambient occlusion near the base of each volume.
  function tint(g,base=.74,top=1.05){
    const p=g.attributes.position, colors=[]
    for(let i=0;i<p.count;i++){
      const k=base+(top-base)*(.5+.5*p.getY(i))
      colors.push(k,k,k)
    }
    g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    instances.set(g,[])
    return g
  }
  const pearl=tint(new T.SphereGeometry(1,9,6))
  const round=tint(new T.SphereGeometry(1,18,12),.62,1.06)
  const smooth=tint(new T.SphereGeometry(1,26,16))
  const stone=tint(new T.DodecahedronGeometry(1,0),.68)
  const stick=tint(new T.CylinderGeometry(.87,1,2,9))
  const beam=tint(new RoundedBoxGeometry(2,2,2,1,.26))
  const bladeShape=new T.SphereGeometry(1,7,5),bp=bladeShape.attributes.position
  for(let i=0;i<bp.count;i++){
    const u=bp.getY(i)
    bp.setXYZ(i,bp.getX(i)*(1-.53*u),u,bp.getZ(i)+.93*u*u)
  }
  bladeShape.computeVertexNormals()
  const leaf=tint(bladeShape,.47,1.08)
  const obj=new T.Object3D(),up=new V(0,1,0)
  function put(g,x,y,z,w,h,d,color,rotX=0,rotY=0,rotZ=0){
    obj.position.set(x,y,z)
    obj.scale.set(w,h,d)
    if(rotX instanceof T.Quaternion)obj.quaternion.copy(rotX)
    else obj.rotation.set(rotX,rotY,rotZ,'YXZ')
    obj.updateMatrix()
    instances.get(g).push([obj.matrix.clone(),new T.Color(color)])
  }
  function rod(a,b,r,col,g=stick){
    const v=new V().subVectors(b,a), mid=a.clone().lerp(b,.5),len=v.length()
    put(g,mid.x,mid.y,mid.z,r,len*.5,r,col,new T.Quaternion().setFromUnitVectors(up,v.normalize()))
  }
  const green=['#77bd37','#99ce35','#55b448','#b5df49','#60b73d']
  const rocks=['#d1bd9b','#f3dfbe','#c4bd9d','#e3cb9d','#b8af91']
  // Ring profiles use a shared non-circular rim. Normals are smoothed across the seam.
  const edge=a=>.046*sin(5*a+.9)+.037*cos(9*a)+.028*sin(16*a)+.014*sin(28*a)
  function shell(rings,meadow){
    const pos=[],rgb=[],index=[],n=144
    rings.forEach(([radius,y,paint],j)=>{
      for(let i=0;i<n;i++){
        const a=i*tau/n,r=radius+Math.min(1,radius/5)**3*edge(a)
        const x=r*sin(a),z=r*cos(a)
        const flutter=(.45*sin(3*a)+.32*sin(8*a)+.23*cos(25*a))
        pos.push(x,y+(y<-.01?.065*flutter:0),z)
        const shade=new T.Color(paint)
        if(meadow&&y>=-.01){
          const k=.5+.14*sin(x*1.67+z)+.17*sin(1.6*z-.8*x)+.06*sin(5*x+z*4)
          shade.lerp(new T.Color('#b8db57'),k).multiplyScalar(range(.975,1.024))
        }else shade.multiplyScalar(1+.06*cos(8*a)+.04*sin(17*a))
        rgb.push(shade.r,shade.g,shade.b)
        if(j){
          const p=(j-1)*n+i,q=(j-1)*n+(i+1)%n
          index.push(p,p+n,q,q,p+n,q+n)
        }
      }
    })
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    geo.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
    geo.setIndex(index);geo.computeVertexNormals()
    const mesh=new T.Mesh(geo,material)
    mesh.castShadow=!meadow;mesh.receiveShadow=true
    land.add(mesh)
  }
  const turf=Array.from({length:30},(_,j)=>[4.9*j/29,0,'#86c451'])
  shell([...turf,[5.04,-.025,'#9ad044'],[5.13,-.106,'#8abf3d'],[5.135,-.195,'#70ac32'],[5.05,-.304,'#5e982e'],[4.87,-.34,'#467b27'],[4.65,-.32,'#527929']],true)
  shell([[4.89,-.2,'#a0612b'],[4.95,-.36,'#c7773c'],[4.81,-.57,'#db9350'],[4.43,-.79,'#c67c41'],[3.8,-.98,'#b66a37'],[2.62,-1.16,'#9e552f'],[1.45,-1.23,'#a15c34'],[0,-1.29,'#8a482d']],false)
  function sprigs(x,z,size,n=5){
    for(let j=0;j<n;j++){
      const a=j*2.4+size*4,h=size*range(.6,1.2), tilt=range(.35,1.24)
      put(leaf,x+.49*h*sin(a)*sin(tilt),.44*h*cos(tilt),z+.49*h*cos(a)*sin(tilt),h*.19,h*.59,h*.076,pick(green),tilt,a)
    }
  }
  function flower(x,z,h,r,col){
    const a=range(-.95,.95),base=new V(x,0,z),tip=new V(x+.17*h*sin(a),h,z+.06*h)
    rod(base,tip,.015,'#629729')
    const f=new T.Quaternion().setFromEuler(new T.Euler(-.63+range(-.22,.21),a,0,'YXZ'))
    const n=col==='#fffce4'?8:5
    for(let j=0;j<n;j++){
      const b=tau*j/n
      const v=new V(.57*r*cos(b),.57*r*sin(b),.03*r).applyQuaternion(f).add(tip)
      put(pearl,v.x,v.y,v.z,.57*r,(n===8?.27:.43)*r,.21*r,col,f.clone().multiply(new T.Quaternion().setFromAxisAngle(new V(0,0,1),b)))
    }
    const center=tip.add(new V(0,0,.22*r).applyQuaternion(f))
    put(pearl,center.x,center.y,center.z,.36*r,.36*r,.29*r,'#ffb72d',f)
  }
  function mushroom(x,z,h,cap){
    put(round,x,.29*h,z,.196*h,.36*h,.19*h,'#ffe5b4',0,0,.09)
    put(round,x,.577*h,z,.43*h,.115*h,.43*h,'#ffdcaa')
    put(smooth,x,.681*h,z,.478*h,.32*h,.478*h,cap)
    for(let j=0;j<9;j++){
      const a=j*2.4,angle=.33+j*.113,r=.472*h*sin(angle),s=.055*h*range(.72,1.24)
      put(pearl,x+r*sin(a),h*(.681+.316*cos(angle)),z+r*cos(a),s,.038*h,s,'#fff4cd',angle,a)
    }
  }
  // Moss tufts, exposed pebbles and free hanging little heart leaves.
  for(let j=0;j<106;j++){
    const a=j*tau/106,r=4.987+edge(a),s=range(.12,.262)
    put(pearl,r*sin(a),-.19,r*cos(a),s*1.18,s*.69,.144,'#82ba36',0,a)
    if(j%2===0){
      const radius=r-.23,h=range(.09,.23)
      put(stone,radius*sin(a),range(-.61,-.49),radius*cos(a),h*1.53,h,.155,pick(rocks),.15,a,.26)
    }
    if(j%11===3){
      const x=(r+.135)*sin(a),z=(r+.135)*cos(a),l=range(.49,.94)
      rod(new V(x,-.15,z),new V(x,-l,z),.016,'#659132')
      for(let k=0;k<7;k++){
        const d=(k%2?1:-1)*.071*(1-.05*k)
        put(leaf,x+d*cos(a),-.22-(l-.18)*k/7,z-d*sin(a),.084,.13,.037,pick(green),-.09,a,PI+Math.sign(d)*.75)
      }
    }
  }
  // Sun-dappled flecks and a short, loose stepping-stone trail.
  for(let j=0;j<350;j++){
    const a=rand()*tau,r=Math.sqrt(rand())*4.83,x=r*sin(a),z=r*cos(a),s=range(.015,.055)
    put(pearl,x,.001,z,s*1.4,.005,s*.58,pick(['#c3de66','#8dc947','#b4d658','#9cca49']),0,a)
    if(j%16===0&&r>1.85)sprigs(x,z,.085,3)
  }
  for(let j=0;j<6;j++){
    const z=4.55-j*.48,x=-.31-.52*sin(j*.75)+.095*cos(PI*j)
    put(round,x,-.024,z,range(.23,.35),.055,range(.138,.21),pick(['#f2deac','#ead59c','#eadfba']),0,range(-.52,.39))
    put(pearl,x+.4,.004,z+.078,.07,.021,.056,'#e5d594')
  }
  for(let j=0;j<35;j++){
    const a=j*tau/35+range(-.026,.026),r=range(4.46,4.84)
    const x=r*sin(a),z=r*cos(a),size=(z>2.6?.21:.42)*range(.7,1.3)
    sprigs(x,z,size,6);sprigs(x+.16,z+.045,size*.7,4)
    if(j%3===1)put(stone,x-.12,.033,z,size*.54,size*.39,size*.48,pick(rocks),0,a,.12)
    if(j%3!==0){
      const col=pick(['#fffce4','#fffce4','#ff8962','#ffcb43','#ffb5b3'])
      for(let k=0;k<3;k++)flower(x+(k-1)*.137,z+.074*cos(k*3),size*range(.54,1.22),size*range(.2,.36),col)
    }
  }
  mushroom(-4.17,.65,.71,'#fa6e31');mushroom(-4.38,.97,.455,'#ff984b')
  mushroom(4.25,-.28,.5,'#eb573d');mushroom(4.47,-.09,.318,'#ff9b38')
  function fence(start,count){
    let prev
    for(let j=0;j<count;j++){
      const a=start+j*.147,x=4.66*sin(a),z=4.66*cos(a),h=range(.56,.76)
      put(beam,x,h/2,z,.095,h/2,.074,'#d9964e',0,a,.05*sin(11*a))
      if(prev)for(const y of [.19,.43]){
        rod(new V(prev.x,y,prev.z),new V(x,y,z),.047,'#e9ab62',beam)
      }
      prev={x,z}
    }
  }
  fence(2.29,5);fence(3.15,5)
  function tree(x,z,h,bright){
    const at=(dx,y,dz)=>new V(x+h*dx,y*h,z+h*dz)
    const junction=at(.015,.36,0)
    rod(at(0,-.02,0),junction,h*.056,'#9e602f')
    for(const d of [-1,1])rod(at(0,.24,0),at(.146*d,.58,.02),h*.031,'#a86c36')
    const foliage=bright?['#78bf39','#86c841','#b3db44','#9dd345']:['#409958','#64b946','#8bcc40','#68be3d']
    for(const [dx,y,dz,r,k] of [[0,.61,-.03,.293,0],[-.161,.57,.02,.181,1],[.17,.61,.047,.172,1],[-.046,.78,0,.232,2],[.104,.733,.089,.17,3],[-.089,.615,.149,.159,1]]){
      const p=at(dx,y,dz)
      put(smooth,p.x,p.y,p.z,h*r,h*r*.958,h*r,foliage[k])
    }
    for(const [dx,y,dz] of [[-.2,.62,.196],[.08,.68,.25],[.22,.55,.203],[-.044,.84,.21],[-.087,.53,.284]]){
      const p=at(dx,y,dz),r=.039*h
      put(round,p.x,p.y,p.z,r,r,r,bright?'#ff9437':'#ffc244')
      put(leaf,p.x+.46*r,p.y+r,p.z,r*.42,r*.7,r*.25,'#52852c',0,.35,-.69)
    }
    sprigs(x,z+.21,.54,9)
  }
  tree(-3.38,-3.09,2.59,true);tree(-2.36,-4.07,1.94,false);tree(3.05,-3.44,2.36,false)
  for(const [g,items] of instances){
    const mesh=new T.InstancedMesh(g,material,items.length)
    items.forEach(([matrix,col],i)=>{mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,col)})
    mesh.castShadow=true;mesh.receiveShadow=true
    land.add(mesh)
  }
  const clouds=new T.InstancedMesh(round,new T.MeshLambertMaterial({color:'#fffdfa',vertexColors:true,emissive:'#484b52'}),12)
  let p=0
  for(const [x,y,z,s] of [[-7.8,-1.5,-8.5,1.14],[6.1,-1.74,-9.2,.92],[-1,-2.6,-13.6,.71]]){
    for(const [u,v,r] of [[-1,.02,.85],[0,.28,1.08],[1,0,.76],[0,-.23,1.32]]){
      obj.position.set(x+u*s,y+v*s,z)
      obj.rotation.set(0,0,0);obj.scale.set(s*r,s*r*(v<0?.36:.73),s*r*.81);obj.updateMatrix();clouds.setMatrixAt(p++,obj.matrix)
    }
  }
  scene.add(clouds)
  return (seconds,sky)=>{clouds.visible=!sky||sky==="none";clouds.position.x=.42*sin(seconds*.12);clouds.position.y=.062*sin(seconds*.32)}
}
