import {useState} from "react";
import {capability39} from "../lib/capabilities39";
import {byId} from "../lib/workspace";
import "./nextStep.css";

type Props={
  context:any; status:any; board:string; busy:boolean;
  send:(op:string,args:Record<string,unknown>)=>void;
  start:(args:Record<string,unknown>)=>void;
  go:(target:"journey"|"cycle"|"needs"|"flows")=>void;
};
type Trial={id:string;board?:string;target?:string;kind:string;at:number;progress?:{board?:string}};
type Suggestion={id:string;kind:string;apps:string[];retryBoard?:string;ids?:string[]};
type Plan={id:string;board?:string;total:number;completed:number;steps?:{app:{id:string}}[];next?:{app:{id:string}}};
type Tip={text:string;label:string;action:()=>void};
const reasons={layout:"布局不合适",readability:"看不清楚",interrupt:"打扰太多",missing:"缺少步骤",other:"其他原因"};
const aims:Record<string,string>={compare:"资料对照",learn:"练习",layout:"布局",rest:"安静时段"};

function Feedback({id,send,busy}:Pick<Props,"busy"|"send">&{id:string}){
  const [choice,setChoice]=useState("");
  const submit=()=>{
    if(!choice||busy)return;
    if(choice==="helped"||choice==="dismiss")send("needFeedback",{id,outcome:choice});
    else if(Object.hasOwn(reasons,choice))send("needFeedback",{id,outcome:"failed",reason:choice});
  };
  return <details className="db-next-reply">
    <summary>给反馈</summary>
    <div>
      <select disabled={busy} aria-label="试用反馈" value={choice} onChange={e=>setChoice(e.target.value)}>
        <option value="">请选择感受</option><option value="helped">有帮助</option>
        {Object.entries(reasons).map(([key,label])=><option key={key} value={key}>没改善 · {label}</option>)}
        <option value="dismiss">不再询问这次试用</option>
      </select>
      <button type="button" disabled={busy||!choice} onClick={submit}>提交反馈</button>
    </div>
  </details>;
}

export function NextStep({context,status,board,send,start,go,busy}:Props){
  const journey=context?.journey,experience=context?.experience;
  if(!board||!context||!status||context.quiet||status.quiet||experience?.quiet||journey?.quiet||
    (context.level??status.level??0)<2||(status.level??2)<2||
    !status.boards?.some((b:{id:string})=>b.id===board))return null;
  const round=journey?.board===board?journey.round:undefined;
  const active=experience?.active;
  const consent=!!context.enabled&&status.learn===true;
  const plans:Plan[]=(status.plans??[]).filter((p:Plan)=>p.board===board);
  const plan=plans.length===1?plans[0]:undefined;
  const trial:Trial|undefined=consent?(context.trials??[]).filter((t:Trial)=>
    !!t.id&&(!t.board||t.board===board)&&(!t.progress?.board||t.progress.board===board)&&
    (t.board===board||t.progress?.board===board||t.target===board||plans.some(p=>p.id===t.target)))
    .sort((a:Trial,b:Trial)=>b.at-a.at)[0]:undefined;
  const nextTip=():Tip|undefined=>{
    if(active?.board===board&&active.until>Date.now()&&Object.hasOwn(aims,active.aim)){
      return {text:aims[active.aim]+"还在试用中，感觉怎么样？",label:"查看试用",action:()=>go(round?"journey":"cycle")};
    }
    if(round&&round.until>Date.now()&&(consent||round.explicit)){
      const next=capability39(round.next?.op)?.label;
      const issue=capability39(round.issue?.op)?.label;
      if(issue)return {text:"上次的「"+issue+"」还没完成。",label:"继续处理",action:()=>go("journey")};
      if(next)return {text:"接下来可以"+next+"。",label:"继续",action:()=>go("journey")};
      if(round.canKeep)return {text:"这次完成了 "+round.completed.length+" 步，要保留这个方法吗？",label:"回顾一下",action:()=>go("journey")};
    }
    if(trial)return;
    if(consent){
      const apps=new Set(plan?.steps?.map(s=>s.app.id));
      const matches=(context.suggestions??[]).filter((s:Suggestion)=>s.id&&
        (s.retryBoard?s.retryBoard===board:s.apps?.some(id=>apps.has(id))));
      const retry=matches.find((s:Suggestion)=>s.retryBoard===board&&s.kind==="design");
      if(retry)return {text:"保留当前进度，试试另一种布局？",label:"看看方案",action:()=>start({suggestionId:retry.id})};
      if(context.opportunities?.some((o:{board:string})=>o.board===board))
        return {text:"上次有些不顺手，要换种做法吗？",label:"选择场景",action:()=>go("cycle")};
      const suggestion=matches.find((s:Suggestion)=>["plan","design","tool","study"].includes(s.kind));
      if(suggestion){
        const {kind,id}=suggestion;
        if(kind==="plan"||kind==="design"){
          const app=byId(suggestion.apps.find((name:string)=>apps.has(name)))?.name;
          if(app)return {text:"要为「"+app+"」试试新的"+(kind==="plan"?"流程":"布局")+"吗？",label:"查看建议",action:()=>start({suggestionId:id})};
        }
        if(kind==="study"||kind==="tool")return {text:kind==="study"?"要对照最近的两份资料吗？":"要把实验数据放在一起比较吗？",label:"查看建议",action:()=>go("needs")};
      }
    }
    if(plan&&plan.completed>0&&plan.completed<plan.total&&plan.next){
      const app=byId(plan.next.app.id)?.name;
      return {text:"已完成 "+plan.completed+" / "+plan.total+" 步"+(app?"，下一步用「"+app+"」。":"。"),label:"继续流程",action:()=>go("flows")};
    }
  };
  const tip=nextTip();
  if(!tip&&!trial)return null;
  return <div className="db-next-step">
    <span>{tip?.text??(trial?.kind==="design"?"这次的布局用得顺手吗？":"这次的安排对你有帮助吗？")}</span>
    {tip?<button type="button" disabled={busy} onClick={tip.action}>{tip.label}</button>:
      trial&&<Feedback key={trial.id} id={trial.id} busy={busy} send={send}/>}
  </div>;
}
