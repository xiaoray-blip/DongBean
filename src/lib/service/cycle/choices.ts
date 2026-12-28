// Z works on the finite alternatives for ONE requested effect. Scorers
// see admitted alternatives only. The key identifies a version and its
// bindings, never an authority to execute. Recheck both when claiming a
// result: an intervening cancellation or a rejected version cannot return
// through an already ranked list. No queue or global cross-goal fallback.
export function readyChoices<T>(offers:readonly T[],key:(item:T)=>string,
  eligible:(item:T)=>boolean,compare?:(a:T,b:T)=>number){
  const versions=new Set<string>();
  const rows:{item:T;version:string}[]=[];
  for(const item of offers){
    if(!eligible(item))continue;
    const version=key(item);
    if(versions.has(version))continue;
    versions.add(version);
    rows.push({item,version});
  }
  // If scores are tied preserve the user's order or the verified incumbent.
  if(compare)rows.sort((a,b)=>compare(a.item,b.item));
  let cursor=0;
  const take=()=>{
    while(cursor<rows.length){
      const {item,version}=rows[cursor++];
      if(eligible(item)&&version===key(item))return item;
    }
  };
  return Object.freeze({size:rows.length,take});
}
