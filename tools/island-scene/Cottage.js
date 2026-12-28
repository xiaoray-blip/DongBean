// Render-only trim. The two structural solids remain the only editable parts.
// Walk the same quarter turns and mirrors as the recipe so each repeated
// cottage keeps its own façade, including after export and replay.
export function cottageDetails(parts,recipe){
  if(recipe?.spec.preset!=="house")return [];
  let right=[1,0],front=[0,1];
  for(const {op} of recipe.steps){
    if(op==="turn"||op==="mirror"){
      const map=([x,z])=>op==="turn"?[z,-x]:[-x,z];
      right=map(right);
      front=map(front);
    }
  }
  const extra=[];
  for(let i=0;i<parts.length-1;i++){
    const wall=parts[i],roof=parts[i+1];
    // Added pieces sit above a support. Only the original, grounded box
    // under a cone (and copies of it) may have a façade.
    if(wall.shape!=="box"||roof.shape!=="cone"||Math.abs(wall.position[1]-wall.size[1]/2)>1e-6)continue;
    const across=right[0]?0:2,along=2-across;
    const [x,,z]=wall.position;
    const w=wall.size[across],d=wall.size[along],h=wall.size[1];
    const [rx,ry,rz]=roof.position;
    const rw=roof.size[across],rd=roof.size[along],rh=roof.size[1];
    // Arbitrary valid imports can be slender or off-centre. Keep all trim
    // within the original roof footprint and avoid unsupported details.
    if(Math.abs(x-rx)+wall.size[0]*.58>roof.size[0]/2 ||
       Math.abs(z-rz)+wall.size[2]*.58>roof.size[2]/2)continue;
    function put(shape,position,size,color){
      extra.push({shape,position,size,color});
    }
    const oriented=(a,b,c)=>right[0]?[a,b,c]:[c,b,a];
    function trim(u,v,t,a,b,c,color,shape="box"){
      put(shape,[x+u*w*right[0]+t*d*front[0],v*h,z+u*w*right[1]+t*d*front[1]],oriented(a*w,b*h,c*d),color);
    }
    const cream="#fff1ca",wood="#734435",glass="#ffd068",honey="#cc7748";
    // Plinth and two steps, with a full arch over a panelled door.
    trim(0,.048,0,1.025,.096,1.025,cream);
    trim(0,.025,.54,.37,.05,.08,wood);
    trim(0,.065,.532,.32,.045,.069,cream);
    for(const [width,t,color] of [[.286,.51,cream],[.234,.525,wood],[.185,.538,honey]]){
      trim(0,.321,t,width,.475,.025,color);
      trim(0,.556,t,width,width*1.44,.034,color,"sphere");
    }
    trim(0,.56,.557,.107,.148,.021,glass,"sphere");
    trim(.058,.31,.56,.038,.057,.046,"#ffbe58","sphere");
    // Lit windows on all sides. Each frame and its mullions share the same
    // primitive batch as the walls, even when several houses are repeated.
    function windowAt(u,sign,side=false){
      const frame=(t,v,a,b,c,color)=>side?
        trim(t*sign,v,u,c,b,a,color):trim(u,v,t*sign,a,b,c,color);
      frame(.508,.503,.214,.385,.036,cream);
      frame(.53,.503,.172,.32,.014,glass);
      frame(.54,.503,.017,.339,.011,wood);
      frame(.54,.503,.18,.026,.011,wood);
      frame(.526,.302,.25,.05,.069,honey);
    }
    for(const sign of [-1,1]){
      windowAt(-.316,sign);windowAt(.316,sign);windowAt(0,sign,true);
    }
    // A dark lip under the roof and a capped chimney on its far slope.
    put("cylinder",[rx,ry-rh*.5,rz],oriented(rw,rh*.073,rd),wood);
    const chimney=(v,a,b,color)=>put("box",
      [rx+rw*.245*right[0]-rd*.09*front[0],ry+rh*v,rz+rw*.245*right[1]-rd*.09*front[1]],
      oriented(rw*a,rh*b,rd*a),color);
    chimney(.03,.106,.55,cream);
    chimney(.319,.145,.075,honey);
    chimney(.357,.088,.012,wood);
  }
  return extra;
}
