import {parentPort,workerData} from "node:worker_threads";
import {queryKnowledge} from "./rag.mjs";
import {proposeQuestions,evaluateKnowledge,questionKey} from "./knowledgeEval.mjs";

function processQuery({action,args,rows,now}) {
  if(action==="query") {
    return {result:queryKnowledge(rows,args,5,now).slice(0,5).map(({id,title,url,text,score})=>
      ({id,title,url,text,score}))};
  }
  const month=new Date(now).toISOString().slice(0,7);
  const questions=rows.filter(row=>row.kind==="eval" && row.data.type==="knowledge" &&
    row.data.confirmed===true && row.data.month===month).map(({data})=>({
      id:data.corpusId,question:data.question,confirmed:true
    }));
  const proposals=action==="report"?[]:proposeQuestions(rows,now,50)
    .filter(p=>!questions.some(q=>q.id===p.id)).slice(0,Math.max(0,50-questions.length));
  if(action==="monthly"){
    return {result:proposals.map(({id,title,url,question})=>({id,title,url,question}))};
  }
  let record;
  if(action==="confirm"){
    const source=proposals.find(p=>p.id===args.id);
    if(!source)return null;
    const {id,question}=args;
    if(!questionKey(question) || questions.some(q=>questionKey(q.question)===questionKey(question)))return null;
    questions.push({id,question,confirmed:true});
    record={
      id:"knowledge-"+month+"-"+id,kind:"eval",hosts:[new URL(source.url).hostname],
      data:{type:"knowledge",month,confirmed:true,confirmedAt:now,corpusId:id,question}
    };
  }
  const {hits,total,recall,invalid,duplicates}=evaluateKnowledge(rows,questions,now);
  // An older source can expire before the next scheduled vault cleanup.
  if(record && (invalid || duplicates))return null;
  return {result:{hits,total,recall},record};
}
parentPort.postMessage(processQuery(workerData));
