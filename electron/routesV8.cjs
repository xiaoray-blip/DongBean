"use strict";
// A route stores fingerprints of semantic labels, never input values, UIA
// runtime IDs, coordinates, paths, process IDs, window titles or approvals.
const {createHash,randomUUID}=require("node:crypto");
const commands=Object.freeze({windowRoutes:[],saveWindowRoute:["name","actions"],
  runWindowRoute:["id","windows","values"],removeWindowRoute:["id"]});
const fail="窗口流程或参数无效。";
const must=(ok,why=fail)=>{if(!ok)throw Error(why)};
const label=text=>typeof text==="string"&&text.trim()&&text.length<=128&&text.isWellFormed()&&!/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(text);
const risky=/密码|验证码|账户|凭据|管理员|终端|命令|支付|转账|收款|删除|发送|分享|提交|授权|安装|上传|下载|执行|重启|关机|同意|保存|覆盖|发布|password|credential|secret|admin|terminal|command|payment|transfer|delete|send|share|submit|authorize|install|upload|download|execute|restart|shutdown|save|overwrite|publish|^ok$/iu;
const digest=(...values)=>createHash("sha256").update(JSON.stringify(values)).digest("hex");
const exact=(value,names)=>value&&typeof value==="object"&&!Array.isArray(value)&&
  Object.keys(value).length===names.length&&names.every(k=>Object.hasOwn(value,k));
const list=(v,n)=>Array.isArray(v)&&v.length===n&&Array.from(v).every(x=>x!==undefined);
function program(row){
  must(label(row.app)&&/^[^/\\:]+\.exe$/i.test(row.app)&&
    typeof row.programKey==="string"&&/^[a-f0-9]{64}$/i.test(row.programKey),"无法可靠识别本机程序。");
  return row.programKey;
}
function descriptor(route,row){
  const {type,name}=row;
  if(!label(name)||!label(type)||risky.test(name.normalize("NFKC")))return;
  // Only strip coordinates added by the approved provider to otherwise
  // anonymous fields. Never fall back to partial names or position.
  let identity=name;
  if(["Edit","Document","Text","List","DataGrid","Table","Tree","Group","Pane","Custom",
    "Slider","ProgressBar","Spinner","ComboBox"].includes(type)){
    if(new RegExp("^"+type.replace(/[^A-Za-z]/g,"")+"(?: \\[\\d+\\])? @-?\\d+,-?\\d+$").test(name)||
      name.includes(" · "+type+" @"))identity=name.replace(/ @-?\d+,-?\d+$/,"");
  }
  return digest(route.id,type,identity);
}
function createRoutes({kit,check,record,stage,windows,requireWindow,sequence,allowed,fieldsByAction,safeValue}){
  kit.routes??=[];
  const view=r=>({id:r.id,name:r.name,apps:r.targets.map(t=>t.app),
    steps:r.steps.map(({target,type,action,slot})=>({target,type,action,slot}))});
  function bind(window,action,target){
    must(windows&&label(window)&&allowed.includes(action),"请先授权目标窗口与动作。");
    const current=requireWindow(window,action);
    must(current.id===window&&current.app===target.app&&program(current)===target.key,
      "程序或版本已改变，请重新核对并录制流程。");
    return current;
  }
  async function scan(id,step,target,signal){
    bind(id,step.action,target);check(signal);
    const filter={action:step.action,...(step.type?{type:step.type}:{})};
    const found=[],seen=new Set();
    for(let page=0;page<10;page++){
      const res=await windows.inspect(id,signal,{...filter,page});
      check(signal);
      const grant=bind(id,step.action,target);
      must(res.id===id&&res.pid===grant.pid&&res.app===grant.app&&res.page===page&&
        res.truncated===false&&Array.isArray(res.controls),"无法完整核对控件，有歧义时停止。");
      for(const control of res.controls){
        must(!seen.has(control.id)&&control.actions.includes(step.action)&&(!step.type||control.type===step.type));
        seen.add(control.id);found.push({control,page});
      }
      if(!res.more)return {found,last:page,filter};
    }
    throw Error("控件过多，无法安全定位。");
  }
  async function locate(route,step,id,signal,selected){
    const target=route.targets[step.target],{found,last,filter}=await scan(id,step,target,signal);
    const original=selected?found.find(x=>x.control.id===selected)?.control:null;
    if(selected)must(original,"请重新选取当前存在的控件。");
    const fingerprint=original?descriptor(route,original):step.fingerprint;
    must(fingerprint,"控件敏感或没有稳定标识。");
    const matches=found.filter(x=>descriptor(route,x.control)===fingerprint);
    must(matches.length===1,"找不到唯一匹配的控件，请重新核对窗口。");
    const {control,page}=matches[0];
    if(!selected&&page!==last){
      // inspect refreshes the broker's per-window cache on every page.
      const again=await windows.inspect(id,signal,{...filter,page});
      check(signal);bind(id,step.action,target);
      const candidates=again.controls.filter(c=>descriptor(route,c)===fingerprint);
      must(again.id===id&&!again.truncated&&candidates.length===1&&candidates[0].id===control.id,
        "翻页时控件已变化。");
    }
    return {type:control.type,fingerprint,control:control.id};
  }
  function slotOf(action){
    return Object.hasOwn(fieldsByAction,action)?fieldsByAction[action]:null;
  }
  function valid(slot,v,action){
    if(slot==="text")return safeValue(v)&&v.isWellFormed()&&!/[\p{Cf}\x7f]/u.test(v);
    if(slot==="query")return label(v)&&safeValue(v)&&!(action==="chooseOption"&&risky.test(v.normalize("NFKC")));
    if(slot==="page")return Number.isInteger(v)&&v>=0&&v<=63;
    if(slot==="value")return Number.isFinite(v)&&(action==="setRange"?Math.abs(v)<=Number.MAX_SAFE_INTEGER:v>=0&&v<=100);
    if(slot==="grid")return exact(v,["column","row","columns","rows"])&&
      [v.row,v.column,v.rows,v.columns].every(Number.isInteger)&&v.row>=0&&v.column>=0&&v.rows>=1&&v.rows<=8&&
      v.columns>=1&&v.columns<=8&&v.row+v.rows<=10000&&v.column+v.columns<=10000;
    return false;
  }
  async function save({actions,name},signal){
    must(kit.routes.length<32&&label(name)&&name.length<=60&&safeValue(name)&&
      Array.isArray(actions)&&actions.length>0&&actions.length<=12,"请命名流程并指定一至十二个控件动作。");
    const route={id:randomUUID(),name:name.trim(),targets:[],steps:[]},ids=[];
    for(const item of actions){
      must(exact(item,["window","control","action"])&&label(item.control)&&allowed.includes(item.action),
        "录制流程只接受目标窗口、控件和动作，每次运行时重新提供参数。");
      const {window,control,action}=item;
      let target=ids.indexOf(window);
      if(target<0){
        const row=requireWindow(window,action);
        target=ids.push(window)-1;route.targets.push({app:row.app,key:program(row)});
      }
      const step={target,action,slot:slotOf(action)};
      const found=await locate(route,step,window,signal,control);
      route.steps.push({...step,type:found.type,fingerprint:found.fingerprint});
    }
    return stage("saveWindowRoute",{...view(route),notice:"仅保存程序与控件的匹配规则和动作顺序。重新授权窗口、提供参数并逐步确认后才能执行。"},async approved=>{
      check(approved);
      for(const item of route.steps)bind(ids[item.target],item.action,route.targets[item.target]);
      must(kit.routes.length<32);
      kit.routes.push(route);record("route-saved",route.id);return view(route);
    });
  }
  function replay(route,req,signal){
    const {windows:ids,values=[]}=structuredClone(req);
    must(list(ids,route.targets.length)&&new Set(ids).size===ids.length&&list(values,route.steps.filter(s=>s.slot).length),
      "请按顺序重新绑定不同的窗口并填写全部输入参数。");
    let offset=0;
    const actions=route.steps.map(step=>{
      const {target,action,slot}=step,window=ids[target];
      must(slot===slotOf(action));
      bind(window,action,route.targets[target]);
      const entry={window,control:"",action};
      if(slot){
        const value=values[offset++];must(valid(slot,value,action),"流程参数无效，未开始执行。");
        entry[slot]=value;
      }
      return entry;
    });
    return sequence(actions,signal,0,async (index,current)=>{
      check(current);
      must(kit.routes.includes(route),"流程已被移除。");
      const item=actions[index];
      const target=await locate(route,route.steps[index],item.window,current);
      return {...item,control:target.control};
    });
  }
  async function invoke(req,signal){
    check(signal);
    must(!req.private&&Object.hasOwn(commands,req.op)&&Object.keys(req).every(k=>
      ["op","private","request",...commands[req.op]].includes(k)));
    if(req.op==="windowRoutes")return kit.routes.map(view);
    if(req.op==="saveWindowRoute")return save(req,signal);
    const route=kit.routes.find(r=>r.id===req.id);must(route,"没有找到这个窗口流程。");
    if(req.op==="runWindowRoute")return replay(route,req,signal);
    return stage(req.op,view(route),async approved=>{
      check(approved);kit.routes=kit.routes.filter(r=>r!==route);record("route-removed",route.id);return {removed:true};
    });
  }
  return {invoke};
}
module.exports={commands,createRoutes};
