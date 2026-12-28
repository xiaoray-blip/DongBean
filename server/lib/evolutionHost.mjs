import {createEvolution} from "./evolution.mjs";
import {publicArticleUrl,fetchAnonymous} from "./anonCrawl.mjs";
import {extractMarkdown} from "./extractMarkdown.mjs";
import {mergeGapCorpus} from "./corpusGate.mjs";
import {eligibleCorpus} from "./rag.mjs";

const quotaId="gap15-daily";
const readArticle=async (url,flags)=>extractMarkdown(await fetchAnonymous(url,flags));

// Host-side queue drained explicitly by an idle worker. All provider functions
// are local dependencies. Neither a renderer request nor an LLM can inject them.
export function createEvolutionHost({controller,decision,enabled,idle,metrics,crawl,assess,publish,
    stage,gate,anonymous=readArticle,denyHosts=[],now=Date.now}={}) {
  const queue=[];
  const checked=new WeakMap();
  let running=false;
  function authorize(action){
    const signal=controller?.capture(now());
    if(!signal || signal.aborted || enabled?.(action)!==true)return null;
    const review=decision?.();
    if(review?.g3!==true || !["registration","weeks","V1","V2","V3","V4","V5"].every(k=>review.checks?.[k]===true))return null;
    return {signal,enabled:true,granted:true,g3:true,privateMode:false};
  }
  function reserveGap(date,max){
    const token=authorize("gap-hunt")?.signal;
    if(!token)return null;
    const rows=controller.read(token);
    const previous=rows.find(r=>r.id===quotaId)?.data;
    if(previous && (date<previous.date || !Number.isInteger(previous.used) || previous.used<0))return null;
    const used=previous?.date===date ? previous.used+1 : 1;
    if(used>max)return null;
    controller.replace(token,[...rows.filter(r=>r.id!==quotaId),{kind:"eval",id:quotaId,hosts:[],data:{date,used}}]);
    return used;
  }
  function enqueueP4(job,signal){
    if(signal.aborted || queue.length>=20 || job.priority!=="P4")return false;
    const drop=()=>{
      const i=queue.indexOf(entry);
      if(i>=0)queue.splice(i,1);
    };
    const entry={job,signal,drop};
    queue.push(entry);
    signal.addEventListener("abort",drop,{once:true});
    return true;
  }
  async function runIdle(){
    if(running || !queue.length || idle?.()!==true)return false;
    const {signal,job,drop}=queue.shift();
    signal.removeEventListener("abort",drop);
    running=true;
    try{return !signal.aborted && await job.run();}
    finally{running=false;}
  }
  async function quality(site,token){
    if(!publicArticleUrl(site.href,denyHosts) || idle?.()!==true)return false;
    const proof=await assess(site,token);
    if(proof?.url!==site.href || !["S","A"].includes(proof.quality) || !Number.isSafeInteger(proof.textLen) ||
        proof.textLen<300 || proof.textLen>1000000 || !/^[a-z]{1,32}$/.test(proof.theme))return false;
    checked.set(site,{url:site.href,quality:proof.quality,textLen:proof.textLen,theme:proof.theme});
    return true;
  }
  async function ingest(site,token){
    if(!checked.has(site) || idle?.()!==true)return null;
    const article=await anonymous(site.href,{signal:token,denyHosts});
    if(!article || idle?.()!==true || token!==authorize("gap-hunt")?.signal)return null;
    const rows=controller.read(token), ts=now();
    const next=mergeGapCorpus(rows,checked.get(site),article,ts);
    const saved=next.find(r=>r.kind==="corpus" && r.data.url===site.href && r.data.fetchedAt===ts);
    if(!saved || next===rows || !eligibleCorpus([saved],ts).length)return null;
    controller.replace(token,next);
    return saved;
  }
  const api=createEvolution({authorize,metrics,enqueueP4,reserveGap,crawl,quality,ingest,stage,gate,now,
    publish:(site,owner)=>idle?.()===true && checked.has(site) && publish(site,owner)});
  return Object.freeze({...api,runIdle});
}
