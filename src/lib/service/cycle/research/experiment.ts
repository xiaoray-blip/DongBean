import type {Goal} from "./filter";

export type Edge={exact:boolean;related:boolean;next:boolean;weight:number;local:boolean};
export type Policy=Readonly<Record<Goal,number>>;
export const baseline:Policy=Object.freeze({intent:0,exact:0,continuity:0});

// The entire search space is three bounded integers. No access to adapters,
// material, permissions, training pipelines, filesystem or network.
export function score(p:Policy,x:Edge){
  if(x.local!==true||!Number.isSafeInteger(x.weight)||x.weight<0||x.weight>17)return x.weight;
  const bonus=x.next?p.intent:x.exact?(x.related?p.continuity:p.exact):0;
  return x.weight+bonus;
}

export type Pair=readonly [preferred:Edge,alternative:Edge];
export function edge(weight:number,exact=false,related=false,next=false,local=true):Edge{
  return {weight,exact,related,next,local};
}

// A tie does not guarantee that the preferred edge survives queue truncation.
// Count strict pairwise wins, never treat fixture wins as user acceptances.
export function compare(cases:readonly Pair[],current:Policy,proposal:Policy){
  let before=0,after=0,regressions=0;
  for(const [a,b] of cases){
    const old=score(current,a)>score(current,b),updated=score(proposal,a)>score(proposal,b);
    if(old)before++;
    if(updated)after++;
    if(old&&!updated)regressions++;
  }
  return {pairs:cases.length,before,after,regressions};
}

// Synthetic weights mirror platform/improve.edges: exact +3, related +2,
// projection/explicit context +6, consumed -2. The targets model different
// requirements, not the numerical score the candidate is supposed to emit.
const development:Record<Goal,Pair[]>={
  intent:[
    [edge(4,false,false,true),edge(5,true,true)],
    [edge(6,false,false,true),edge(8,false,true)],
    [edge(4,false,false,true),edge(8,false,true)]
  ],
  exact:[
    [edge(3,true),edge(4)],
    [edge(3,true),edge(6)],
    [edge(1,true),edge(4)]
  ],
  continuity:[
    [edge(5,true,true),edge(6)],
    [edge(3,true,true),edge(4)],
    [edge(3,true,true),edge(6)]
  ]
};

export function experiment(goal:Goal,current:Policy){
  const cases=development[goal];
  let best=current;
  let result=compare(cases,current,current),trials=0;
  // Try the smallest change first. Protect an explicit next step from
  // incidental displacement when testing a stronger type/domain preference.
  for(let strength=current[goal]+1;strength<=5&&result.after<cases.length;strength++){
    const candidate:Policy={
      intent:Math.max(current.intent,strength),
      continuity:goal==="intent"?current.continuity:Math.max(current.continuity,strength),
      exact:goal==="exact"?strength:current.exact
    };
    const measured=compare(cases,current,candidate);
    trials++;
    if(measured.regressions===0&&measured.after>result.after){
      best=candidate;
      result=measured;
    }
  }
  return {trials,result,candidate:best===current?undefined:best};
}
