import type {Action,Candidate,Kind} from "./offers";

export type Mode="silent"|"prepare"|"hint"|"guide"|"collaborate"|"execute"|"create";
export type Profile={
  level:number;persistent:boolean;paused:boolean;
  actions:Partial<Record<Action,{accepted:number;dismissed:number}>>;
};
export type Experience={mastered:boolean;negative:boolean;used:number;kept:boolean};
export type Context={
  kind:Kind;profile:Profile;experience:Experience;asked:boolean;
  attempts:number;seen:boolean;localDismissed:ReadonlySet<Action>;
};
export const neutral:Experience={mastered:false,negative:false,used:0,kept:false};

const clip=(n:number)=>Math.max(0,Math.min(5,n));
// Each value is a benefit, from 0 to 5: less work, friction or interruption
// scores higher. Eligibility runs before arithmetic: no score grants consent.
function evaluate(option:Candidate,c:Context){
  const {profile,experience,asked,attempts}=c;
  const {urgency,savedSteps,learning,repeatable,offer}=option;
  const feedback=profile.actions[offer.action];
  return scoreService({urgency,savedSteps,learning,repeatable,feedback,level:profile.level,
    persistent:profile.persistent,seen:c.seen,mastered:experience.mastered,used:experience.used,
    comparison:c.kind==="compare",study:c.kind==="study",resources:offer.action==="resources",
    editable:offer.action==="list",complexity:offer.rules?.length??1,verified:offer.verified,asked,attempts});
}

type ServiceValue={
  urgency:number;savedSteps:number;learning:number;repeatable:boolean;
  feedback?:{accepted:number;dismissed:number};level:number;persistent:boolean;seen:boolean;
  mastered:boolean;used:number;comparison:boolean;study:boolean;resources:boolean;
  editable:boolean;complexity:number;verified:boolean;asked:boolean;attempts:number;
};
export function scoreService(c:ServiceValue){
  const {urgency,savedSteps,learning,repeatable,feedback,level,persistent,asked,attempts}=c;
  const familiarity=clip(c.used),stuck=clip(attempts);
  const dimensions={
    effect:urgency,
    time:clip(savedSteps+Number(urgency===5)),
    effort:clip(1+savedSteps-Number(c.resources)),
    clarity:clip(5-c.complexity/2),
    personalization:clip(1+(feedback?.accepted??0)*2+Number(repeatable)*familiarity),
    interruption:clip((asked?5:level)-Number(c.seen)*2-(feedback?.dismissed??0)*2),
    growth:clip(learning+stuck-Number(c.mastered)*2),
    autonomy:c.resources?3:c.editable?4:5,
    safety:c.verified?5:0,
    longTerm:clip((repeatable?2+familiarity:learning/2)+(feedback?.accepted??0))
  };
  const weights={
    effect:asked?5:4,time:c.comparison?4:2,effort:2+Number(familiarity>=2),
    clarity:2+stuck,personalization:persistent?3:1,
    interruption:asked?1:7-level,growth:c.study?4+stuck:1,
    autonomy:level<3?5:3,safety:3,longTerm:repeatable?2+familiarity:1
  };
  const entries=Object.keys(dimensions) as (keyof typeof dimensions)[];
  const weighted=entries.reduce((sum,k)=>sum+dimensions[k]*weights[k],0);
  const score=Math.round(20*weighted/entries.reduce((sum,k)=>sum+weights[k],0));
  return {score,dimensions,weights};
}

function eligible(option:Candidate,c:Context){
  if(!option.offer.verified||c.profile.paused)return false;
  if(c.asked)return true;
  const {action}=option.offer;
  return !c.localDismissed.has(action)&&!c.profile.actions[action]?.dismissed&&
    !(c.experience.mastered&&["practice","excerpt"].includes(action)&&!c.attempts)&&
    !(action==="save"&&(c.experience.kept||c.experience.used<2))&&
    !(action==="resources"&&c.attempts===0)&&
    !(action==="list"&&c.experience.kept);
}

export function decide(options:Candidate[],context:Context){
  const {profile,experience,asked,attempts,seen}=context;
  if(!asked&&(profile.level===0||experience.negative||seen))return;
  const best=options.filter(option=>eligible(option,context))
    .map(option=>({option,assessment:evaluate(option,context)}))
    .sort((a,b)=>b.assessment.score-a.assessment.score)[0];
  if(!best)return;
  const {option,assessment}=best,{action}=option.offer;
  let mode:Mode;
  if(!asked&&(profile.level<3||assessment.score<58||
      (option.urgency<=2&&experience.used<2&&profile.level<5&&!attempts)))mode="prepare";
  else if(action==="list"&&(asked||experience.used>=2&&profile.level>=4))mode="create";
  else if(action==="clip"&&attempts===1)mode="hint";
  else if(action==="first"||action==="subtitle"||attempts>0||action==="practice"&&asked)mode="guide";
  else if(asked||profile.level>=4&&option.urgency>=4)mode="collaborate";
  else mode="hint";
  return {mode,assessment,option};
}
