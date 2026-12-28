import {createHash} from "node:crypto";
import {eligibleCorpus, createKnowledgeIndex} from "./rag.mjs";
import {questionKey} from "./knowledgeEval.mjs";
import {curateVaultPairs} from "./curator.mjs";
import {buildFinetune} from "./exportFinetune.mjs";

const week=7*86400000;
const hash=value=>createHash("sha256").update(value).digest("hex");
function ensure(ok) {
  if (!ok) throw Error("Incomplete local evaluation evidence");
}

function confirmed(rows,before){
  const items=new Map();
  for(const {kind,data} of rows) {
    if(kind!=="eval" || data.type!=="knowledge" || data.confirmed!==true ||
        !Number.isSafeInteger(data.confirmedAt) || data.confirmedAt>=before || !questionKey(data.question))continue;
    items.set(hash(data.question),data);
  }
  return items;
}

// Draft only. The owner explicitly registers it BEFORE gathering six weeks.
export function planEvidence({rows,priorThemes,start,benchmarkHashes,now=Date.now()}){
  ensure(Number.isSafeInteger(start) && start>now && Array.isArray(priorThemes));
  const urls=new Map(eligibleCorpus(rows,now).map(r=>[r.id,hash(r.data.url)]));
  const seen=new Set(), questions={};
  for(const [key,data] of confirmed(rows,now)){
    const source=urls.get(data.corpusId);
    if(!source || seen.has(source))continue;
    questions[key]=source;
    seen.add(source);
    if(seen.size===50)break;
  }
  ensure(seen.size);
  return {start,priorThemes:[...new Set(priorThemes)],initialCorpus:urls.size,questions,
    ...(benchmarkHashes?{benchmarkHashes}:{})};
}

// Capture at the end of the indicated interval. Never replay today's corpus
// as six historical snapshots, or guess whether a safety incident occurred.
export function weekEvidence({registration,number,rows,exposures,safetyEvents,now=Date.now()}){
  const {registrationId,baseline,registeredAt,plan}=registration;
  ensure(baseline==="rank-v0" && registeredAt<plan.start && Number.isInteger(number) && number>=1 && number<=6);
  const start=plan.start+(number-1)*week, end=start+week;
  ensure(now>=end && now<end+86400000 && Number.isSafeInteger(safetyEvents) && safetyEvents>=0);
  const measured=exposures.filter(e=>e.ts>=start && e.ts<end).map(e=>{
    const {eventId,sid,ts,arm,theme,experiment,independent,outcome}=e;
    ensure(outcome && (arm==="base" || e.policy==="draft-v1"));
    const waitMs=outcome.waitMs??null;
    ensure(arm==="base" || (Number.isSafeInteger(waitMs) && waitMs>=0));
    return {eventId,sid,ts,arm,theme,experiment,independent,waitMs,label:outcome.label};
  }).sort((a,b)=>a.ts-b.ts);
  ensure(measured.length>0);
  const pool=eligibleCorpus(rows,end);
  const index=createKnowledgeIndex(pool,end);
  const items=confirmed(rows,registeredAt);
  const retrieved={};
  for(const [key,source] of Object.entries(plan.questions)){
    const data=items.get(key);
    ensure(data && data.corpusId==="corpus-"+source);
    retrieved[key]=index.query(data.question,5).map(hit=>hash(hit.url));
  }
  return {registrationId,baseline,start,end,corpus:pool.length,safetyEvents,retrieved,exposures:measured};
}

function curated(rows,now){
  const samples=[], history=new Map();
  for(const {data,kind} of rows){
    if(kind!=="sample" || data.type!=="rank14" || !data.sample)continue;
    samples.push(data.sample);
    if(data.membership)history.set(data.sample.eventId,data.membership);
  }
  const pairs=curateVaultPairs(samples,now,history).filter(p=>p.status==="active");
  const train=pairs.filter(p=>p.split==="train");
  const groups=new Set(), sessions=new Set(), holdout=[];
  const project=({eventId,host})=>({eventId,host});
  for(const {id,group,sid,ts,split,status,a,b} of pairs){
    if(split!=="holdout" || groups.has(group) || sessions.has(sid))continue;
    holdout.push({id,group,sid,ts,split,status,a:project(a),b:project(b)});
    groups.add(group);
    sessions.add(sid);
  }
  return {train,holdout,trainGroups:[...new Set(train.map(p=>p.group))].sort()};
}

// Privileged offline tooling only. No HTTP or renderer route returns these rows.
export function holdoutEvidence(rows,now=Date.now()){
  const {trainGroups,holdout}=curated(rows,now);
  return {trainGroups,holdout};
}

// Deliver only to a trusted local job. Its owner must stop the process on
// abort. Never accept a pre-built dataset from the assistant or renderer.
export async function withTrainingBundle({controller,review,confirm,consume,general=[]}){
  const now=Date.now();
  const owner=controller.capture(now);
  const live=()=>owner && !owner.aborted && controller.capture(now)===owner;
  if(!live() || await confirm()!==true || !live())return false;
  const rows=controller.read(owner);
  const {train,holdout,trainGroups}=curated(rows,now);
  if(holdout.length<200 || train.length<50)return false;
  const verdict=await review({trainGroups,holdout},owner);
  if(!live() || verdict?.g3!==true || verdict.holdout!==holdout.length ||
      verdict.checks?.holdout!==true || verdict.checks?.rotation!==true)return false;
  const preferences=rows.filter(r=>r.kind==="sample" && r.data.type==="answer15" &&
    r.data.confirmed===true && r.data.confirmedAt<=now).map(r=>r.data);
  const pairs=train.sort((a,b)=>b.ts-a.ts).slice(0,2000);
  const bundle=buildFinetune({pairs,preferences,general,now});
  if(!live() || !bundle.counts.rank)return false;
  return await consume(bundle,owner)===true && Boolean(live());
}
