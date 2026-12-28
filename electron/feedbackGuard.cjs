"use strict";
// Ratings may bring forward an examination. They are never a score or a
// rollback instruction. Keep only the grading vectors, never model outputs.
const interval=p=>Math.min(24,p.hours)*3600000;
const vector=(report,field)=>report.items.map(row=>Number(row[field])).join("");
const requireSame=ok=>{if(!ok)throw Error("复测条件或对照结果已变化，请人工核对。")};

function arm(policy,round,now){
  if(!policy.autoRollback)return;
  const report=round.audit||round.progress;
  // Called before binding the policy to the newly selected version.
  policy.guard={
    active:true,status:"scheduled",last:now,due:now+interval(policy),down:0,votes:[],checks:0,
    id:round.id,parent:round.parent,priorDigest:policy.parentDigest,
    suiteId:report.suiteId,base:vector(report,"base"),prior:vector(report,"parent"),
    current:vector(report,"candidate")
  };
  // Even a fast second batch must wait for the first post-activation check.
  policy.due=Math.max(policy.due,policy.guard.due);
}
function visible({active,status,due,down,checks}){
  return {active,status,due,down,checks};
}
function pause(policy){
  if(policy.guard?.active)Object.assign(policy.guard,{active:false,status:"paused"});
}
function note(policy,vote,id,now){
  const g=policy?.guard;
  if(!policy?.activate||!policy.autoRollback||!g?.active||policy.running||!/^[a-f0-9]{64}$/.test(id))return;
  // Keep up to three opaque keys so toggling the same vote cannot trigger a
  // retest, and withdrawing one can restore the regular exam schedule.
  const votes=new Set(g.votes);
  if(vote==="down"&&votes.size<3)votes.add(id);
  else if(vote!=="down")votes.delete(id);
  g.votes=[...votes];g.down=votes.size;
  const scheduled=g.last+interval(policy);
  g.due=g.down===3?Math.min(scheduled,Math.max(now,g.last+900000)):scheduled;
}
function due(p,now){
  return !!(p?.activate&&p.autoRollback&&p.guard?.active&&!p.running&&p.guard.due<=now);
}

async function review({policy,trainer,assertCurrent,compare,now,timeout,reserved}){
  const g=policy.guard,cases=reserved||policy.auditExam||policy.exam;
  const deadline=Date.now()+Math.min(timeout??Infinity,policy.minutes*60000);
  function guard(){
    assertCurrent();
    requireSame(policy.autoRollback&&policy.activate&&policy.guard===g&&g.active&&policy.running&&
      g.id===policy.parent&&g.id&&g.parent!==g.id&&Date.now()<deadline);
    const selected=trainer.status();
    const current=selected.versions.find(v=>v.id===g.id);
    requireSame(!selected.invalidSelection&&selected.selected===g.id&&current?.approved&&current.parent===g.parent);
    requireSame(g.parent?g.priorDigest&&trainer.reviewedDigest(g.parent)===g.priorDigest:g.parent===""&&g.priorDigest==="");
  }
  const remaining=()=>Math.max(1,deadline-Date.now());
  async function check(){
    guard();
    const report=await compare(g.id,cases,guard,remaining(),policy.parentDigest,!!reserved);
    guard();
    // A changed parent/base would make deterioration impossible to attribute.
    // trend.consistent also includes the *candidate*. A genuine regression
    // necessarily differs from its activation score, so check it separately.
    requireSame(report.suiteId===g.suiteId&&report.candidate.id===g.id&&report.parent.id===g.parent&&
      report.base.id===""&&vector(report,"base")===g.base&&vector(report,"parent")===g.prior);
    return report;
  }
  const first=await check();
  guard();
  if(vector(first,"candidate")===g.current){
    requireSame(!first.vsParent.lost&&!first.vsBase.lost);
    Object.assign(g,{last:now(),down:0,votes:[],status:"verified",checks:g.checks+1});
    g.due=g.last+interval(policy);
    return {verified:true,selected:g.id};
  }
  requireSame(first.vsParent.delta<0);
  const second=await check();
  requireSame(second.vsParent.delta<0&&vector(second,"candidate")===vector(first,"candidate"));
  guard();
  // Base was just loaded twice. A previous adapter must also pass the
  // trainer's live-load checks and a final guard before the atomic switch.
  const result=await trainer.select(g.parent,{guard,expected:g.priorDigest,live:!!g.parent,timeout:remaining()});
  requireSame(result.selected===g.parent&&!result.invalidSelection);
  Object.assign(g,{active:false,status:"reverted",checks:g.checks+1});
  policy.enabled=false;
  policy.reason="两次独立复测均低于上一个版本，已回退并暂停自动训练。";
  return {reverted:true,previous:g.id,selected:g.parent,lost:first.vsParent.lost,gained:first.vsParent.gained};
}
module.exports={arm,visible,pause,note,due,review};
