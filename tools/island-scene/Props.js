import * as T from "three";
import {RoundedBoxGeometry} from "three/addons/geometries/RoundedBoxGeometry.js";

// Dimensions are local to the furniture. The last pass combines the little
// enamel and timber details into one indexed, vertex-coloured shadow caster.
const cream=0xfff0ce, milk=0xfffbee, mint=0x78dac0, teal=0x198979, pine=0x145b58;
const ink=0x243e49, dark=0x132e3d, peach=0xff936f, rose=0xec655e, honey=0xffc34f;
const sky=0x82ccdf, blue=0x467fa1, lime=0xb3da6d, lilac=0xb59bda;
const oak=0xd78e54, maple=0xf4bb78, bark=0x9c583a, toast=0xb57042;
const palette=[teal,peach,honey,sky,rose,mint,lilac,lime];
const half=Math.PI/2;
const sphere=new T.SphereGeometry(1,16,12);
const unitY=new T.Vector3(0,1,0);
const cylinder=new T.CylinderGeometry(1,1,1,20);
const library=new Map();

function make(kind){
  const root=new T.Group();
  let parent=root;
  function put(geo,c,x,y,z,rz=0,rx=0,ry=0){
    const item=new T.Object3D();
    item.geometry=geo; item.tint=c;
    item.position.set(x,y,z);item.rotation.set(rx,ry,rz);
    parent.add(item);return item;
  }
  function group(x,y,z,rx,ry,rz,draw){
    const saved=parent;parent=put(null,0,x,y,z,rz,rx,ry);draw();parent=saved;
  }
  function box(x,y,z,w,h,d,c,r=.03,rz=0,rx=0,ry=0){
    const corners=r?new RoundedBoxGeometry(w,h,d,Math.min(w,h,d)>.115?2:1,r):new T.BoxGeometry(w,h,d);
    return put(corners,c,x,y,z,rz,rx,ry);
  }
  function oval(x,y,z,w,h,d,c,rz=0,rx=0,ry=0){
    const shape=put(sphere,c,x,y,z,rz,rx,ry);shape.scale.set(w,h,d);return shape;
  }
  function cyl(x,y,z,r,h,c,rx=0,top=r){
    const obj=put(top===r?cylinder:new T.CylinderGeometry(top/r,1,1,24),c,x,y,z,0,rx);
    obj.scale.set(r,h,r);return obj;
  }
  function disk(x,y,z,r,d,c){cyl(x,y,z,r,d,c,half)}
  function rod(a,b,r,c){
    const from=new T.Vector3(...a),to=new T.Vector3(...b),dir=to.clone().sub(from),mid=from.lerp(to,.5);
    cyl(mid.x,mid.y,mid.z,r,dir.length(),c).quaternion.setFromUnitVectors(unitY,dir.normalize());
  }
  function arc(x,y,z,r,t,c,angle=Math.PI*2,rz=0,ry=0){
    put(new T.TorusGeometry(r,t,8,32,angle),c,x,y,z,rz,0,ry);
  }
  function plank(y,w=1.56,d=.92,x=0,z=0){
    box(x,y,z,w,.14,d,maple,.055);
    box(x,y-.045,z,w-.025,.088,d-.018,oak,.04);
    for(let j=0;j<4;j++){
      const off=(j-1.5)*d*.195;
      const points=Array.from({length:6},(_,i)=>new T.Vector3((i-2.5)*w*.154,0,Math.sin(i*1.9+j)*.009));
      put(new T.TubeGeometry(new T.CatmullRomCurve3(points),12,.0035,4,false),0xe9a665,x,y+.069,z+off);
    }
    oval(x-w*.23,y,z+d*.499,w*.15,.008,.004,oak);
    oval(x+w*.28,y+.018,z+d*.499,w*.086,.006,.004,oak);
  }
  function legs(y,w=.58,d=.32){
    for(const i of [-1,1])for(const j of [-1,1]){
      rod([i*(w+.06),.045,j*(d+.055)],[i*w,y,j*d],.074,toast);
      cyl(i*(w+.06),.043,j*(d+.055),.079,.086,pine);
    }
  }
  function plant(x,y,z,s=1){
    group(x,y,z,0,0,0,()=>{
      parent.scale.setScalar(s);
      cyl(0,.094,0,.119,.188,cream,0,.152);cyl(0,.183,0,.16,.052,peach);
      cyl(0,.21,0,.134,.009,bark);
      for(let i=0;i<6;i++){
        const a=i*2.4;
        group(0,.19,0,0,a,0,()=>oval(.086,.092+(i%2)*.023,0,.058,.151,.082,[teal,mint,lime][i%3],-.79));
      }
      oval(0,.36,0,.063,.15,.075,lime,.12);
    });
  }
  function book(x,y,z,w,h,c,lean=0){
    group(x,y,z,0,0,lean,()=>{
      box(0,h/2,0,w,h,.325,c,.026);box(0,h+.001,-.012,w*.72,.008,.251,cream,.003);
      box(0,h*.7,.164,w*.69,.036,.008,cream,.004);
      box(0,.067,.164,w*.79,.014,.009,honey,.003);
    });
  }
  function stack(x,y,z,n=2){
    for(let i=0;i<n;i++)group(x,y+.052+i*.11,z,0,i%2?.15:-.08,0,()=>{
      box(0,0,0,.42,.102,.3,[teal,peach,honey][i%3],.017);
      box(.012,0,.014,.395,.061,.286,milk,.009);
    });
  }
  function pens(x,y,z){
    cyl(x,y+.128,z,.112,.256,teal);cyl(x,y+.24,z,.119,.04,mint);cyl(x,y+.262,z,.102,.007,ink);
    for(let i=-1;i<=1;i++){
      const s=.47+(i+1)%2*.07;
      rod([x+i*.042,y+.235,z],[x+i*.107,y+s,z-i*.04],.024,palette[i+2]);
      oval(x+i*.107,y+s,z-i*.04,.024,.03,.024,cream);
    }
  }
  function face(x,y,z,s=1){
    for(const k of [-1,1]){
      oval(x+k*.106*s,y,z,.023*s,.036*s,.012*s,ink);
      oval(x+k*.157*s,y-.034*s,z-.003,.033*s,.018*s,.012*s,peach);
    }
    arc(x,y-.01*s,z,.042*s,.009*s,ink,Math.PI,Math.PI);
  }
  function clock(x,y,z,r){
    disk(x,y,z,r,.115,teal);disk(x,y,z+.059,r*.83,.025,milk);
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6;disk(x+Math.cos(a)*r*.685,y+Math.sin(a)*r*.685,z+.078,r*(i%3?.025:.045),.013,oak);
    }
    rod([x,y,z+.092],[x-.23*r,y+.26*r,z+.092],.013,ink);
    rod([x,y,z+.092],[x+.39*r,y+.24*r,z+.092],.011,ink);disk(x,y,z+.106,.026,.016,rose);
  }
  function check(x,y,z,s=1){
    box(x-.049*s,y-.022*s,z,.096*s,.035*s,.025,milk,.009,-.8);
    box(x+.027*s,y+.008*s,z,.178*s,.035*s,.025,milk,.009,.88);
  }
  function scenery(y,z,w,h){
    box(0,y,z,w,h,.041,sky,.02);
    oval(w*.246,y+h*.206,z+.025,h*.135,h*.135,.016,honey);
    oval(-w*.22,y+h*.2,z+.026,w*.12,h*.05,.012,milk);
    oval(-w*.23,y+h*.244,z+.026,w*.062,h*.063,.012,milk);
    oval(-w*.181,y-h*.235,z+.027,w*.301,h*.243,.018,teal);
    oval(w*.161,y-h*.3,z+.04,w*.318,h*.18,.015,lime);
    box(0,y-h*.424,z+.054,w*.94,h*.118,.021,mint,.01);
  }
  function desk(){legs(.48,.61,.38);plank(.5,1.6,1.11);box(0,.379,.373,1.21,.143,.155,oak);box(0,.385,.45,.51,.121,.048,maple);oval(0,.39,.48,.06,.021,.025,bark)}
  function keys(z,y,w){
    for(let j=0;j<3;j++)for(let i=-4;i<=4;i++)
      box(i*w*.1,y,z+j*.076,w*.085,.019,.058,(i===4&&j===2)?honey:cream,.009);
    box(0,y,z+.227,w*.35,.019,.052,milk,.009);
  }
  if(kind==="library"){
    legs(.2,.56,.137);
    box(0,.696,-.176,1.35,1,.08,bark);
    for(const i of [-1,1])box(i*.706,.694,.006,.121,1.039,.531,oak,.047);
    for(const y of [.185,.681,1.195])plank(y,y>.9?1.575:1.515,.566);
    for(let i=0;i<6;i++)book(-.55+i*.18,.75,.045,.156,.291+(i*3%5)*.019,palette[i]);
    book(.49,.75,.04,.124,.293,lime,-.24);
    for(let i=0;i<3;i++)book(.158+i*.17,.254,.046,.145,.25+.043*i,palette[6-i]);
    stack(-.33,.256,.045,3);plant(-.507,1.264,0,.83);
    box(.236,1.303,.01,.474,.075,.323,teal,.02);clock(.227,1.489,.01,.159);
  }else if(kind==="pad"||kind==="record"){
    desk();
    group(-.044,.575,.156,0,-.13,0,()=>{
      box(0,.026,0,.831,.05,.488,teal);
      for(const k of [-1,1]){
        box(k*.203,.069,0,.39,.066,.447,milk,.027,0,0);
        for(let i=0;i<4;i++)box(k*.2,.104,-.13+i*.077,.26-i%2*.047,.006,.012,0x98c5be,.002);
      }
      box(.29,.103,.208,.036,.009,.132,rose,.004);
    });
    if(kind==="pad"){
      pens(.575,.57,-.224);
      cyl(-.55,.61,-.282,.155,.08,honey);rod([-.55,.65,-.28],[-.62,1.058,-.237],.034,pine);
      rod([-.62,1.058,-.237],[-.35,1.323,-.237],.034,pine);
      oval(-.62,1.058,-.237,.063,.063,.063,honey);
      group(-.314,1.26,-.237,0,0,.32,()=>{
        cyl(0,0,0,.204,.182,honey,0,.106);cyl(0,-.084,0,.209,.038,peach);oval(0,-.092,0,.124,.064,.124,milk);
      });
      rod([.456,.594,.294],[.633,.594,.054],.021,rose);
    }else{
      stack(-.485,.575,-.305,3);
      for(const k of [-1,1]){
        const x=.247+k*.189,r=k===1?.172:.14;
        oval(x,.576+r,-.252,r,r,r,mint);cyl(x,.853,-.252,r*.42,.35,cream);
        cyl(x,1.021,-.252,r*.54,.056,teal);
        oval(x,.58+r*.81,-.239,r*.976,r*.758,r,k===1?teal:blue);
        oval(x-.063,.6+r,-.115,.018,.044,.014,milk,-.3);
      }
    }
  }else if(["dev","terminal","web","data"].includes(kind)){
    desk();
    group(-.118,.573,.015,0,0,0,()=>{
      box(0,.056,.046,1.114,.11,.691,kind==="terminal"?ink:teal,.047);
      box(0,.11,.041,1.062,.042,.634,mint,.021);keys(-.123,.137,1);
      box(0,.132,.252,.323,.011,.127,cream,.005);
      group(0,.111,-.226,-.144,0,0,()=>{
        box(0,.376,0,1.116,.765,.109,kind==="terminal"?pine:teal,.056);
        box(0,.377,.05,1.04,.687,.043,ink,.022);
        disk(0,.73,.06,.013,.013,mint);
        if(kind==="web")scenery(.335,.087,.975,.505);
        else if(kind==="data"){
          for(let i=0;i<6;i++){
            const h=[.212,.292,.173,.362,.269,.43][i];
            box(-.386+i*.151,.118+h/2,.086,.092,h,.024,palette[i],.01);
          }
          box(0,.101,.089,.9,.017,.025,milk,.008);
        }else{
          for(let i=0;i<6;i++){
            const left=i%3===0?-.427:-.312,u=.17+(i%2)*.106;
            box(left+u/2,.551-i*.082,.082,u,.03,.01,[mint,honey,peach][i%3],.005);
            box(left+u+.179,.551-i*.082,.082,.281-i%3*.062,.03,.01,i%2?sky:cream,.005);
          }
        }
        for(let i=0;i<3;i++)disk(-.422+i*.062,.65,.085,.019,.01,[peach,honey,mint][i]);
        if(kind==="web")box(.124,.65,.083,.633,.043,.012,milk,.006);
      });
    });
    if(kind==="web")plant(.61,.573,-.13,.78);
    else if(kind==="data")pens(.61,.57,-.16);
    else{
      cyl(.602,.709,-.169,.111,.264,kind==="terminal"?mint:honey);cyl(.602,.842,-.169,.099,.007,bark);
      arc(.705,.726,-.169,.074,.022,kind==="terminal"?mint:honey);
    }
    oval(.585,.637,.229,.095,.067,.139,milk);box(.585,.7,.198,.016,.01,.045,teal);
  }else if(kind==="player"||kind==="game"){
    const game=kind==="game";
    legs(.242,.543,.235);plank(.253,1.579,.829);
    box(0,.804,-.101,1.48,1.012,.526,game?teal:peach,.123);
    box(0,.802,.145,1.37,.886,.129,game?pine:cream,.064);
    if(game){
      for(let i=0;i<7;i++)for(let j=0;j<6;j++){
        const fill=j<[2,1,3,5,3,2,1][i];
        disk((i-3)*.168,.484+j*.13,.219,.058,.028,fill?((i+j)%2?honey:rose):ink);
        if(fill)disk((i-3)*.168-.013,.5+j*.13,.236,.018,.008,cream);
      }
      box(0,.375,.311,1.37,.114,.249,mint,.05);
      cyl(-.431,.48,.354,.029,.109,ink);oval(-.431,.551,.354,.081,.081,.081,rose);
      cyl(.381,.461,.346,.074,.068,honey);cyl(.546,.461,.346,.074,.068,rose);
    }else{
      box(-.116,.803,.204,1.014,.771,.087,ink,.042);
      scenery(.8,.25,.93,.668);
      for(const y of [1.04,.836]){disk(.516,y,.225,.085,.062,ink);disk(.516,y,.26,.054,.023,honey)}
      for(let j=0;j<5;j++)box(.517,.506+.045*j,.221,.174,.019,.027,toast,.009);
      oval(0,1.303,-.105,.134,.087,.1,ink);
      for(const i of [-1,1]){rod([0,1.32,-.1],[i*.34,1.614,-.1],.017,ink);oval(i*.34,1.614,-.1,.037,.037,.037,teal)}
    }
  }else if(kind==="board"){
    for(const i of [-1,1])rod([i*.527,.048,.21],[i*.176,1.492,-.103],.055,toast);
    rod([0,.052,-.505],[0,1.52,-.064],.057,bark);
    box(0,1.415,-.144,.133,.49,.128,maple,.044);
    group(0,.512,.225,-.22,0,0,()=>{
      box(0,.493,0,1.253,1.052,.103,maple,.043);box(0,.493,.055,1.189,.995,.062,milk);
      scenery(.499,.105,1.035,.832);
      box(0,1.016,.093,.272,.087,.114,teal);
      plank(-.07,1.403,.392,0,.044);
      for(let i=0;i<5;i++)cyl(-.45+i*.152,.028,.176,.062,.103,palette[i]);
    });
    pens(.636,0,.395);
  }else if(kind==="life"||kind==="todo"||kind==="records"){
    legs(.179,.506,.18);plank(.176,1.464,.747);
    if(kind==="records"){
      box(0,.753,0,1.263,1.042,.648,teal,.078);
      for(let i=0;i<3;i++)for(const j of [-1,1]){
        const y=.441+i*.309,x=.29*j;
        box(x,y,.32,.542,.277,.096,[mint,cream,peach][i],.04);
        box(x,y+.041,.375,.189,.074,.028,milk,.01);
        oval(x,y-.054,.39,.091,.031,.031,pine);
      }
      plank(1.288,1.366,.748);stack(-.238,1.36,0);plant(.378,1.36,0,.663);
    }else{
      box(0,.867,-.038,1.234,1.248,.276,kind==="life"?rose:teal,.097);
      box(0,.812,.09,1.126,1.045,.067,cream);
      for(const k of [-1,1])arc(k*.337,1.462,-.031,.133,.032,honey,Math.PI*2,0,half);
      if(kind==="life")clock(0,.834,.154,.455);
      else for(let i=0;i<3;i++){
        const y=1.127-i*.302;
        box(-.348,y,.14,.231,.232,.056,i===2?maple:mint,.028);
        if(i<2)check(-.348,y,.173);
        box(.143,y+.044,.139,.508,.051,.036,pine,.018);
        box(.065,y-.058,.139,.352,.04,.036,oak,.017);
      }
    }
  }else if(kind==="forge"){
    legs(.181,.489,.197);plank(.191,1.515,.814);
    box(0,.602,0,1.34,.694,.597,peach,.08);box(0,.956,0,1.422,.158,.666,rose,.052);
    for(const i of [-1,1]){
      box(i*.293,1.194,0,.073,.367,.104,ink);box(i*.424,.882,.354,.145,.247,.08,honey);
      disk(i*.424,.882,.405,.04,.026,bark);
    }
    box(0,1.373,0,.677,.12,.14,bark,.058);
    arc(0,.609,.327,.119,.055,cream);
    for(let i=0;i<8;i++){const a=i*Math.PI/4;box(Math.sin(a)*.178,.609+Math.cos(a)*.178,.332,.077,.095,.061,cream,.015,-a)}
  }else{
    // Companion speaker or launch console.
    legs(.243,.424,.198);plank(.25,1.35,.768);
    box(0,.81,0,1.26,1.024,.681,kind==="talk"?mint:honey,.172);
    box(0,.896,.312,1.086,.641,.13,kind==="talk"?cream:ink,.065);
    if(kind==="talk"){
      face(0,.945,.381,2.12);
      rod([0,1.294,0],[0,1.463,0],.033,pine);
      oval(-.103,1.485,0,.15,.063,.078,lime,-.49);oval(.111,1.52,0,.166,.071,.082,teal,.535);
      for(const i of [-1,1])oval(i*.632,.886,.016,.111,.215,.223,peach);
    }else for(let i=0;i<8;i++)box((i%4-1.5)*.233,i<4?.773:1.012,.406,.184,.184,.071,palette[i],.035);
    for(let i=0;i<6;i++)box(-.183+i*.074,.462,.344,.029,.099,.026,pine,.013);
  }
  root.updateMatrixWorld(true);
  const pos=[],norm=[],color=[],index=[],p=new T.Vector3(),n=new T.Vector3(),tint=new T.Color(),nm=new T.Matrix3();
  root.traverse(obj=>{
    if(!obj.geometry)return;
    const {attributes:a,index:indices}=obj.geometry,base=pos.length/3;
    nm.getNormalMatrix(obj.matrixWorld);tint.setHex(obj.tint);
    for(let i=0;i<a.position.count;i++){
      p.fromBufferAttribute(a.position,i).applyMatrix4(obj.matrixWorld);
      n.fromBufferAttribute(a.normal,i).applyMatrix3(nm).normalize();
      const light=.89+.085*Math.min(1,p.y)+.025*n.y;
      pos.push(p.x,p.y,p.z);norm.push(n.x,n.y,n.z);color.push(tint.r*light,tint.g*light,tint.b*light);
    }
    for(let i=0;i<(indices?.count??a.position.count);i++)index.push(base+(indices?indices.getX(i):i));
  });
  const geometry=new T.BufferGeometry();
  for(const [name,values] of [["position",pos],["normal",norm],["color",color]])geometry.setAttribute(name,new T.Float32BufferAttribute(values,3));
  geometry.setIndex(index);geometry.computeBoundingBox();
  const bb=geometry.boundingBox,center=bb.getCenter(new T.Vector3()),size=bb.getSize(new T.Vector3());
  const scale=Math.min(1.695/size.x,1.345/size.z,1.695/size.y);
  geometry.translate(-center.x,-bb.min.y,-center.z);geometry.scale(scale,scale,scale);geometry.computeBoundingSphere();
  return geometry;
}

const enamel=new T.MeshStandardMaterial({vertexColors:true,roughness:.62,metalness:0});
export function furniture(kind){
  if(!library.has(kind))library.set(kind,make(kind));
  const group=new T.Group(),mesh=new T.Mesh(library.get(kind),enamel);
  mesh.castShadow=true;mesh.receiveShadow=true;mesh.name=kind;group.name="furniture-"+kind;
  group.add(mesh);
  return group;
}
