import { colors, eyes, type Identity } from "../lib/identity";
import type { Solid } from "./beanRaster";

export type Mode = "idle" | "greet" | "rest" | "read" | "point" | "drag" | "think";
type Vec = number[];
type Frame = { origin: Vec; basis: Vec[] };
const { sin, cos, PI } = Math;
const zero: Frame = { origin: [0,0,0], basis: [[1,0,0], [0,1,0], [0,0,1]] };
const mul = (a: Vec, s: number) => [a[0]*s,a[1]*s,a[2]*s];
const add = (a: Vec, b: Vec) => [a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const cross = (a: Vec, b: Vec) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const norm = (a: Vec) => mul(a, 1/Math.max(.0001,Math.hypot(...a)));
function rotate(f: Frame, a: Vec) {
  return add(add(mul(f.basis[0],a[0]),mul(f.basis[1],a[1])),mul(f.basis[2],a[2]));
}
function local(f: Frame, p: Vec, rz=0, ry=0, rx=0): Frame {
  const u = [cos(ry)*cos(rz),sin(rz),-sin(ry)*cos(rz)];
  const v = [-cos(ry)*sin(rz),cos(rz),sin(ry)*sin(rz)];
  const w = [sin(ry),0,cos(ry)];
  return {
    origin: add(f.origin,rotate(f,p)),
    basis: [rotate(f,u),rotate(f,add(mul(v,cos(rx)),mul(w,sin(rx)))),
      rotate(f,add(mul(v,-sin(rx)),mul(w,cos(rx))))]
  };
}


// The existing appearance keys are kept so saved profiles can dress the new mascot.
const shells = {
  jade: ["#fff3d7","#fff9e9"], gold: ["#ffcb67","#fff1bb"],
  rose: ["#ffab9d","#ffe2cf"], mist: ["#c4b6ed","#f1e6ff"]
};
const mint = {
  mint: ["#39bb93","#65d8a5","#097f70"], sea: ["#56a9e2","#90d8f6","#21639c"],
  peach: ["#fe8851","#ffb572","#bd4f30"], iris: ["#a08aea","#c3afff","#6a4fb3"]
};
const honey="#ffaf2a", cream="#fff4d6", peach="#ff6d49", green="#278c4f";
export type Pose = {
  mode:Mode; t:number; side:number; gazeX:number; gazeY:number; stride:number; blink:number;
  turn?:number;
};

export function model(id:Identity, pose:Pose): Solid[] {
  const solids: Solid[] = [];
  const { mode,t,side,gazeX,gazeY,stride,blink,turn=0 } = pose;
  const rest=mode==="rest", read=mode==="read", point=mode==="point";
  const greet=mode==="greet", think=mode==="think", held=mode==="drag";
  const [bean,face] = shells[id.hair];
  const [,pupil,iris] = eyes[id.eyes];
  const [cloth,light,dark]=mint[id.color];
  const [,trim]=colors[id.color];
  const air=sin(t*2.1);
  function orb(f:Frame, xyz:Vec, radii:Vec, color:string, shine=.13, rz=0,ry=0,rx=0) {
    const q = local(f,xyz,rz,ry,rx);
    const solid={center:q.origin, axes:q.basis.map((v,i)=>mul(v,radii[i])), color, shine};
    solids.push(solid);
    return solid as Solid;
  }
  function bead(f:Frame, p:Vec, r:number, color:string, shine=.16) {
    orb(f,p,[r,r,r],color,shine);
  }
  function link(f:Frame, a:Vec, b:Vec, r:number, color:string, shine=.12, extra=.75) {
    const diff=add(b,mul(a,-1));
    const axis=norm(diff), u=norm(cross(axis,Math.abs(axis[2])>.9 ? [0,1,0]:[0,0,1]));
    const v=cross(axis,u);
    solids.push({center:add(f.origin,rotate(f,mul(add(a,b),.5))),
      axes:[rotate(f,mul(u,r)),rotate(f,mul(v,r)),rotate(f,mul(axis,Math.hypot(...diff)*.5+r*extra))],
      color,shine});
  }
  function arc(f:Frame, p:Vec, span:number, rise:number, r:number, color:string) {
    const q=local(f,p);
    const pts = [-1,-.5,0,.5,1].map(s=>[s*span,rise*s*s,-s*s*.014]);
    for (let j=0;j<4;j++) link(q,pts[j],pts[j+1],r,color,.06,1.5);
    for(const a of pts) bead(q,a,r*.92,color,.05);
  }
  function charm(f:Frame,p:Vec,r:number) {
    const g=local(f,p,-.18);
    if(id.pin==="none") return;
    if(id.pin==="leaf"){
      orb(g,[.05,.01,0],[r*.49,r*.92,r*.28],"#a2e979",.31,-.6);
      orb(g,[-.04,0,0],[r*.4,r*.74,r*.26],cream,.32,.75);
      return;
    }
    const bloom=id.pin==="bloom";
    for(let i=0;i<5;i++){
      const a=2*PI*i/5;
      orb(g,[-sin(a)*r*.49,cos(a)*r*.49,0],[r*(bloom?.39:.27),r*.57,r*.27],bloom?"#ffb2c6":honey,.22,a);
    }
    bead(g,[0,0,.025],r*.51,bloom?honey:"#ffd145",.25);
  }

  const facing = point ? side*.42 : gazeX*.16;
  const yaw=turn+facing+(held?.18*sin(t*5):0);
  const root=local(zero,[0,Math.abs(stride)*.122,0],0,yaw);
  const bend=(held?.14*sin(t*5):point?-side*.08:rest?.08:.018*sin(t*1.5));
  const body=local(root,[0,(rest?1.123:1.32)+air*.027,0],bend);
  const nod=rest?.28:read?.29:greet?-.06:gazeY*.17;
  const tilt=rest?.22:think?-.2:greet?-.14:point?side*.09:.044+sin(t*1.35)*.032;
  const head=local(body,[0,1.555+air*.022,.045],tilt,point?side*.12:gazeX*.245,nod);

  // Two tiny feet take alternating, heel-to-toe steps.
  for(const d of [-1,1]) {
    const step=local(root,[d*(rest?.669:.48),.816,0],d*(rest?.29:held?.23:.07),d*.19,rest?-1.16:d*stride*.89);
    orb(step,[0,-.346,.01],[.33,.362,.335],bean);
    orb(step,[0,-.475,.145],[.397,.306,.538],honey,.20);
    orb(step,[0,-.616,.191],[.352,.165,.45],"#ed7825",.13);
    if(rest) orb(step,[0,-.763,.21],[.204,.05,.264],"#ffbb52",.16);
  }
  orb(body,[0,-.062,0],[1.024,.993,.897],cloth,.17);
  orb(body,[0,-.227,.34],[.815,.769,.648],bean,.143);
  orb(body,[0,-.24,-.89],[.265,.246,.311],cream,.19);
  // Rounded leaf hood and silky porcelain face.
  orb(head,[0,.058,-.14],[1.683,1.482,1.455],cloth,.20);
  orb(head,[0,.002,.22],[1.638,1.423,1.37],light,.22);
  orb(head,[0,-.106,.438],[1.548,1.266,1.266],dark,.1);
  orb(head,[0,-.128,.51],[1.527,1.238,1.28],face,.127).blush=true;
  // Two small glossy eyes, a tiny smile and flush painted directly on the bean.
  const mouth="#522e28";
  for(const d of [-1,1]){
    const eye=local(head,[d*.592,-.105,1.688],-.045*d,d*.342);
    const openness=1-blink;
    if(rest || openness<.2) arc(eye,[0,-.032,.036],.149,.059,.031,mouth);
    else {
      const look=local(eye,[gazeX*.037,-gazeY*.041-(read?.055:0),.018]);
      orb(look,[0,0,0],[.161,.23*openness,.083],pupil,.30);
      orb(look,[0,-.105*openness,.037],[.129,.11*openness,.032],iris,.26);
      orb(look,[0,.029*openness,.043],[.143,.181*openness,.069],"#271b20",.25);
      orb(look,[-.046,.091*openness,.107],[.049,.049*openness,.022],"#fffefe",.035);
      bead(look,[.05,-.102*openness,.083],.021,"#ffd398",.17);
    }
  }
  if(greet || point) {
    orb(head,[0,-.342,1.778],[.172,.139,.046],mouth,.08,0,0,.2);
    orb(head,[0,-.402,1.808],[.105,.061,.016],"#fb7c68",.12,0,0,.24);
  } else if(rest||think) {
    orb(head,[0,-.31,1.782],[.075,.061,.023],mouth,.075);
  } else {
    arc(head,[0,-.344,1.772],.136,.072,.029,mouth);
  }

  // A flexible shoot is the silhouette of the mascot, even when seen from behind.
  const shoot=local(head,[0,1.436,.004],-.14+.076*sin(t*1.98)+stride*.11);
  const little=id.hairstyle==="bob";
  const length=little?.16:.29;
  link(shoot,[0,-.03,0],[.016,length+.028,0],.092,green,.19,1);
  for(const d of [-1,1]){
    const size = (d===1?.864:1.02)*(little?.66:1);
    const leaf=local(shoot,[0,length,.012],d*(d===1?.69:.45)+.033*air, d*.20,-.08);
    const a=id.hairstyle==="silk"?d*.332:d*.48;
    orb(leaf,[a*size,0,0],[.573*size,.281*size,.21*size],d===1?"#81d53e":"#41b759",.245,0,.03,.21);
    orb(leaf,[a*size,.049*size,.195*size],[.36*size,.017*size,.021*size],d===1?"#b4e86a":"#84d85a",.10);
    if(id.hairstyle==="twin")
      orb(shoot,[d*.386,.121,-.24],[.42,.282,.186],"#2fa359",.2,-d*.25);
    if(id.hairstyle==="silk")
      orb(leaf,[a*1.88,-.109,-.072],[.394,.159,.177],"#6bc649",.16,-d*.66);
  }
  const scarf=id.coat==="scarf";
  const hood=id.coat==="hood" || rest;
  if(hood){
    orb(body,[0,.48,-.11],[1.18,.50,.98],trim);
    orb(body,[0,.344,.08],[1.123,.29,1.045],light);
    for(const d of [-1,1]){
      link(body,[d*.24,.257,1.034],[d*.305,-.23,.993],.039,cream);
      bead(body,[d*.304,-.235,1.0],.064,honey);
    }
    orb(body,[0,-.53,.86],[.53,.281,.141],cloth);
  } else if(scarf){
    orb(body,[0,.334,.02],[1.114,.316,1.032],"#d9452d");
    orb(body,[0,.392,.08],[1.14,.201,1.04],"#ff9445");
    orb(body,[.59,-.017,.949],[.212,.56,.116],"#f7612b",.11,.38);
    orb(body,[.758,-.367,.993],[.198,.068,.083],cream,.15,.38);
  } else if (id.coat==="classic"){
    for (const d of [-1,1]) orb(body,[d*.204,.211,1.02],[.248,.175,.107],trim,.17,-d*.23);
    bead(body,[0,.23,1.14],.128,honey);
    bead(body,[0,-.151,.992],.056,dark);
    bead(body,[0,-.334,.962],.056,dark);
  } else {
    link(body,[-.74,.39,.79],[.538,-.41,1.04],.086,"#a75a23",.11,1.8);
    const bag=local(body,[.524,-.342,.903],-.24,.31);
    orb(bag,[0,0,0],[.505,.367,.204],"#dc651f",.19);
    orb(bag,[0,.064,.05],[.501,.301,.186],"#ffad2b",.21);
    bead(bag,[0,-.069,.217],.086,cream,.31);
  }
  charm(local(head,[1.091,.866,.924],.12,.51,.2),[0,0,0],.214);
  for(const d of [-1,1]) {
    const wave=greet && d===1;
    const pointing=point && d===side;
    const paw = read?[d*.798,-.262,1.29] : rest?[d*.319,-.319,.911] :
      pointing?[d*1.64,.47,.58]:wave?[1.58+.064*sin(t*6),.656+.072*cos(t*5),.84]:
      held?[d*1.37,.149,.419]:think && d===1?[.527,.205,1.204]:[d*1.124,-.266,.424-d*stride*.55];
    const origin=[d*.821,.16,.18];
    link(body,origin,add(mul(origin,.23),mul(paw,.77)),.314,cloth,.14,.58);
    orb(body,paw,[.24,.302,.257],bean,.178,pointing?-d*.92:wave?-.34:.086*d);
    if (wave) {
      bead(body,add(paw,[.011,0,.219]),.102,"#ffaf7f");
      for (const j of [-1,0,1]) bead(body,add(paw,[j*.09,.147,.174]),.045,"#ffaf7f");
    }
  }
  if (read) {
    const book=local(body,[0,-.275,1.084],0,0,.112);
    for(const d of [-1,1]) {
      const page=local(book,[d*.435,0,.049],d*.091,d*.23);
      orb(page,[0,0,0],[.571,.533,.173],"#ca4933");
      orb(page,[0,.326,.028],[.456,.172,.129],cream);
      orb(page,[0,-.047,.106],[.53,.449,.123],peach);
      if(d===1) charm(page,[0,-.04,.244],.135);
    }
    orb(book,[0,-.004,.236],[.068,.468,.067],honey);
  }
  return solids;
}


