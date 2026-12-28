import {useState,type CSSProperties} from "react";
import {Bean,Icon,Lake} from "./Art36";
import {Meet37} from "./Meet37";
import {FirstLook36} from "./FirstLook36";
import {readIdentity} from "../lib/identity";
import {asDraft36,emptyFlow36,step36,timeReply36,type Flow36} from "../lib/draft36";
import {canvasModes22,parseCanvas22,type CanvasKind22} from "../lib/canvas22";
import {levels,days,cautious,secrets} from "../lib/dayV2";
import {panels,kinds,type Kind} from "../lib/living";
import {err22} from "../lib/livingRun";
import type {Scene36} from "../lib/scenes36";
import type {Send36} from "./bus36";
import "./first36.css";
const tabs={flows:"我的流程",look:"伙伴形象",preferences:"使用习惯",review:"预览"};
type Page=keyof typeof tabs;
const pages=Object.keys(tabs) as Page[];
const starts={desk:"我的桌面",last:"继续上次",schedule:"跟随时段",room:"咚豆的房间"} as const;
const tones={lake:"青湖",linen:"暖纸",ink:"夜色"} as const;
function shift<T>(xs:T[],i:number,by:number){
 const changed=[...xs];const [picked]=changed.splice(i,1);changed.splice(i+by,0,picked);return changed;
}
type Props={send:Send36;status:any;pref:Scene36;continuous:boolean;safeMode:boolean;busy:boolean;finish:()=>Promise<void>;cancel:()=>void;stop:()=>Promise<void>};
export function First36({send,status,pref,continuous,safeMode,busy,finish,cancel,stop}:Props){
 const fresh=!status.day&&!status.boards.length&&!status.plans.length;
 const [talking,chat]=useState(fresh);
 const [fromChat,guided]=useState(false);
 const [page,tab]=useState<Page>("flows"),[story,write]=useState("");
 const [reply,say]=useState("你平时打开电脑，通常先做什么，接下来呢？从最想变顺手的一件事说起就好。");
 const [flows,put]=useState<Flow36[]>([]),[selected,select]=useState(0),[append,more]=useState(false);
 const [identity,change]=useState(()=>readIdentity(status.identity)),[alias,rename]=useState(status.alias||"");
 const [level,volume]=useState<number>(status.day?.level??2),[learn,learning]=useState(false);
 const [save,saving]=useState(false),[error,warn]=useState("");
 const [tone,paint]=useState(pref.tone),[motion,moving]=useState(pref.motion);
 const [start,launch]=useState<Scene36["start"]>(pref.first?"desk":pref.start);
 const [dock,stay]=useState(pref.first?false:pref.dock);
 const [favorites,favorite]=useState<Kind[]>(kinds.filter(k=>pref.favorites.includes(k)));
 const [awaiting,wait]=useState(false),[model,enableModel]=useState(false);
 const index=pages.indexOf(page),flow=flows[selected];
 const existing=status.plans.filter((p:any)=>p.board&&status.day?.moments.some((m:any)=>m.id===p.board));
 async function revise(plan:any){
   const i=flows.findIndex(f=>f.board===plan.board);
   if(i>=0){select(i);return}
   if(flows.length>=24){warn("一次最多布置 24 条流程。");return}
   warn("");wait(true);
   try{
     const b=await send("board",{board:plan.board});
     const m=status.day.moments.find((x:any)=>x.id===plan.board);
     const steps=plan.steps.map((s:any)=>({
       kind:s.kind,label:s.label,...(b.design.cells.some((c:any)=>c.id===s.cell&&c.kind===s.kind)?{cell:s.cell}:{})
     }));
     select(flows.length);more(false);
     put([...flows,{board:b.id,title:plan.name,at:m.at,day:m.day,level:m.level,mode:parseCanvas22(b.design.canvas).kind,steps}]);
     say("想调整哪一步？原来的笔记会保留。也可以把新的安排接进来。");
   }catch(e){warn(err22(e))}finally{wait(false)}
 }
 const incomplete=flows.findIndex(f=>!f.title.trim()||!f.steps.length||f.steps.some(s=>!s.kind||!s.label.trim()));
 function go(to:Page){warn("");tab(to)}
 function patch(i:number,items:Partial<Flow36>){put(flows.map((f,j)=>j===i?{...f,...items}:f))}
 function add(){
   if(flows.length>=24)return;
   select(flows.length);put([...flows,emptyFlow36()]);more(false);warn("");
   say("给这条流程起个你熟悉的名字。每一步怎么做、用什么，都由你选。")
 }
 async function interpret(){
   const text=story.trim();
   if(!text){say("没想好也可以。回想一下昨天打开电脑之后，你最先做了什么？");return}
   warn("");
   const time=timeReply36(text);
   if(time&&flow){
     patch(selected,time);
     say("已在草稿里调整「"+(flow.title||"当前流程")+"」的时间。接下来通常做什么？");
     write("");more(true);return;
   }
   const a=asDraft36(text);
   if(a.level!==2)volume(a.level);
   if(a.plain)change({...identity,frame:"hidden",presence:false});
   if(!a.flows.length){say(a.question);write("");return}
   if(model&&!secrets(text)&&!cautious(text)){
     wait(true);
     try{
       const r=await send("ask",{private:true,text:"用户正在设计自己的电脑操作流程，下面只是描述。请仅就下一步可能怎么做，提出一个具体亲切、少于50字的问题，不追问身份，不声称已执行或记录。\n"+text});
       const s=String(r.response||"").trim();
       if(s.length<90&&/^[^?？]+[?？]$/.test(s)&&!secrets(s)&&!/姓名|住址|身份|单位|年龄|几岁|职业|家庭|电话|邮箱|已经/.test(s))a.question=s;
     }catch{warn("本机模型暂时不可用，已按你的原话整理草稿。")}finally{wait(false)}
   }
   if(append&&flow&&a.flows.length===1&&!a.flows[0].at&&!a.flows[0].day){
     const steps=[...flow.steps,...a.flows.flatMap(f=>f.steps)];
     if(steps.length>32){warn("这条流程已满，可以另建一条。");return}
     patch(selected,{steps});
   }else{
     if(flows.length+a.flows.length>24){warn("一次最多布置 24 条流程。");return}
     select(flows.length);put([...flows,...a.flows]);
   }
   say(a.question);more(a.flows.length===1);write("");
 }
 async function apply(){
   if(incomplete!==-1){go("flows");select(incomplete);warn("请补齐流程名称和步骤，选择对应的工具，或移除暂时不需要的步骤。");return}
   if(story.trim()){go("flows");warn("还有一段描述没有整理，请先加入流程或清空输入。");return}
   wait(true);warn("");
   try{
     await send("setup36",{flows,alias:alias.trim(),identity,level,learn,favorites,start,tone,dock,motion});
     if(save&&!continuous){
       try{await send("enableContinuity")}catch(e){window.alert("已应用到本次会话。未开启持久档案。"+err22(e))}
     }
     await finish();
   }catch(e){warn(err22(e))}finally{wait(false)}
 }
 const prefs=<section className="f36-prefs">
   <h2>怎么用，才合你的习惯？</h2>
   <div><b>打开咚豆时</b><div className="d36-row">{(Object.keys(starts) as Scene36["start"][]).map(k=>
     <button key={k} aria-pressed={start===k} onClick={()=>launch(k)}>{starts[k]}</button>)}</div></div>
   <div><b>咚豆平时怎么参与</b><div className="d36-row">{levels.map((s,i)=><button aria-pressed={level===i} key={s} onClick={()=>volume(i)}>{s}</button>)}</div>
     <small>单条流程可以更安静。参与程度不授予操作电脑的权限。</small></div>
   <div><b>桌面要留哪些入口？</b><div className="d36-row">{kinds.map(k=><button key={k} aria-pressed={favorites.includes(k)} onClick={()=>favorite(favorites.includes(k)?favorites.filter(x=>x!==k):[...favorites,k])}>{panels[k][0]}</button>)}</div>
     <small>不选就不固定工具。平时可从底部呼出应用。</small></div>
   <div className="d36-row">{(Object.keys(tones) as Scene36["tone"][]).map(k=><button key={k} aria-pressed={tone===k} onClick={()=>paint(k)}>{tones[k]}</button>)}
     <label><input id="first36-dock" type="checkbox" checked={dock} onChange={e=>stay(e.target.checked)}/> 常驻底栏</label>
     <label><input type="checkbox" checked={motion} onChange={e=>moving(e.target.checked)}/> 动态效果</label></div>
 </section>;
 const blank=!flows.length;
 const preview=<section className="f36-prefs">
   <h2>{blank?(existing.length?"保留已有流程":"留一张空白桌面"):"这就是你安排的一天"}</h2>
   {!!existing.length&&<small>其他流程保持原样。换工具或拿掉步骤后，原组件和内容仍在空间里。</small>}
   <p>{alias.trim()||"咚豆"} · {identity.frame==="hidden"?"隐藏形象":identity.presence?"常驻陪伴":"在桌面等我"} · {levels[level]} · {tones[tone]} · {starts[start]}</p>
   {flows.map((f,i)=><button key={i} className="f36-preview" onClick={()=>{go("flows");select(i)}}>
     <span>{days[f.day]} {f.at||"不限时间"}</span><b>{f.board?"更新 · ":""}{f.title||"未命名"}</b><span>{canvasModes22[f.mode]}</span>
     <small>{f.steps.map(s=>s.label||"待定义").join("　→　")}</small></button>)}
   <p>固定入口　{favorites.map(k=>panels[k][0]).join(" · ")||"无"}</p>
   {!status.needs.enabled&&<label className="d36-check"><input type="checkbox" checked={learn} onChange={e=>learning(e.target.checked)}/> 允许从应用顺序和反馈学习，适时给我建议</label>}
   {!continuous&&!safeMode&&<label className="d36-check"><input type="checkbox" checked={save} onChange={e=>saving(e.target.checked)}/> 加密保存在这台电脑上，下次继续使用</label>}
   <small>{continuous?"已启用本机档案。":save?"应用后还会单独核对本机档案。":"目前只在这次会话使用，关闭后清除。"} 你可以回来调整。这里不会启动外部软件、训练模型或改变系统权限。</small>
 </section>;
 return <>
  <Meet37 {...{send,alias,rename,identity,change,pref,stop,busy,fresh,cancel}} active={talking} proceed={(design,target)=>{
    put(design.flows);select(0);more(false);write("");warn("");
    if(fresh||design.level!==2)volume(design.level);
    if(design.hidden===true)change({...identity,frame:"hidden",presence:false});
    else if(design.hidden===false&&identity.frame==="hidden")change({...identity,frame:"round"});
    paint(design.tone);stay(design.dock);launch(design.start);
    if(fresh||!design.motion)moving(design.motion);
    say("这些安排是我根据刚才的对话拟的。你可以挑一条改，也可以接着聊。");
    guided(true);chat(false);go(target);
  }}/>
  {!talking&&<div className="first36" data-tone={tone} style={{"--size":1} as CSSProperties}>
   <Lake/>
   <header><div className="d36-brand"><Bean/> 咚豆</div>
    <nav>{pages.map((k,i)=><button key={k} data-setup={k} aria-current={page===k?"step":undefined} disabled={awaiting} onClick={()=>go(k)}><span>{i+1}</span>{tabs[k]}</button>)}</nav>
    <button className="f36-skip" disabled={awaiting} onClick={()=>{if(blank&&!story||window.confirm("放下这份还没应用的草稿？"))cancel()}}>{pref.first?"先用空白桌面":"返回"}</button></header>
   <div className="f36-viewport" key={page} {...(awaiting?{inert:""}:{})}>
    {page==="flows"?<div className={"f36-columns"+(blank?" f36-empty":"")}>
      <section className="f36-talk">
        <div className="f36-kicker"><Icon id="forge" n={16}/> 调整安排</div>
        <h1>{fromChat?"让它更顺手一点":blank?"一起安排你的日常":"还有哪些想法？"}</h1>
        <p>{reply}</p>
        <form onSubmit={e=>{e.preventDefault();void interpret()}}>
          <textarea aria-label="说说你的一天" id="first36-story" maxLength={800} disabled={awaiting} value={story} onChange={e=>write(e.target.value)}
           onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void interpret()}}}
           placeholder={flow&&append?"接下来，你通常做什么？":"用你自己的话说就好，时间不固定也没关系…"} />
          <div className="d36-row">
           {flow?<select value={append?"append":"new"} onChange={e=>more(e.target.value==="append")} aria-label="处理方式"><option value="new">另建流程</option><option value="append">接在当前步骤后</option></select>
            :<button type="button" onClick={add}>＋ 自己排步骤</button>}
           <span className="d36-spacer"/><button data-do="interpret" className="d36-go" disabled={busy||awaiting}>{busy?"在想了…":"帮我理一理"} <Icon id="go" n={17}/></button>
          </div>
        </form>
        <div className="d36-row f36-quiet"><button onClick={()=>say("那就从上一次打开电脑说起吧。当时你在忙什么？有哪一步觉得麻烦？")}>还没想好</button>
          <label className="d36-check"><input type="checkbox" checked={model} onChange={e=>enableModel(e.target.checked)}/> 请本机模型一起想</label></div>
        {!!existing.length&&<section className="f36-existing">
          <b>调整已有流程</b>
          <div className="d36-row">{existing.map((p:any)=><button key={p.id} data-edit-board={p.board}
            disabled={awaiting||pref.locked.includes(p.board)} aria-pressed={p.board===flow?.board}
            onClick={()=>void revise(p)}>{p.name}{pref.locked.includes(p.board)?" · 已锁定":""}</button>)}</div>
          <small>只更新你选中的流程。移出步骤后，原组件与内容仍保留。</small>
        </section>}
        {blank&&<button className="f36-to-look" data-do="look" onClick={()=>go("look")}>也可以先定制伙伴的形象 <Icon id="go" n={17}/></button>}
      </section>
      {!blank&&<section className="f36-flowbox">
        <div className="d36-row"><h2>我的流程</h2><span className="d36-spacer"/><button onClick={add}>＋ 再加一条</button></div>
        {flows.map((f,i)=><section className="f36-flow" key={i} data-current={i===selected} onFocus={()=>select(i)}>
          <div className="f36-title">
            <button title="展开流程" aria-expanded={i===selected} onClick={()=>select(i)}>{String(i+1).padStart(2,"0")}</button>
            <input aria-label={"流程名称 "+(i+1)} data-flow-title="" placeholder="给这条流程起个名字" maxLength={42} value={f.title} onChange={e=>patch(i,{title:e.target.value})}/>
            <button onClick={()=>select(i)}>{f.at||days[f.day]} · {f.steps.length} 步</button>
            <button title={f.board?"放弃这条流程的改动":"删除这条流程"} onClick={()=>{put(flows.filter((_,j)=>j!==i));select(0);more(false)}}>×</button>
          </div>
          {i===selected&&<div className="f36-editor">
            <div className="d36-row">
              <select aria-label="重复日期" value={f.day} onChange={e=>patch(i,{day:+e.target.value})}>{days.map((d,k)=><option key={d} value={k}>{d}</option>)}</select>
              <input aria-label="开始时间，可留空" type="time" value={f.at} onChange={e=>patch(i,{at:e.target.value})}/>
              <select aria-label="使用方式" value={f.mode} onChange={e=>patch(i,{mode:e.target.value as CanvasKind22})}>{Object.entries(canvasModes22).map(([k,n])=><option key={k} value={k}>{n}</option>)}</select>
            </div>
            {f.steps.map((s,j)=><div className="f36-step" key={j}>
              <input aria-label={"第 "+(j+1)+" 步"} maxLength={34} value={s.label} placeholder="这一步做什么？" onChange={e=>patch(i,{steps:f.steps.map((v,k)=>k!==j?v:{...v,label:e.target.value})})}
                onBlur={()=>{if(!s.kind&&s.label)patch(i,{steps:f.steps.map((v,k)=>k===j?step36(s.label):v)})}}/>
              <select aria-label={"步骤工具 "+(j+1)} value={s.kind} onChange={e=>patch(i,{steps:f.steps.map((v,k)=>k!==j?v:{kind:e.target.value as Kind,label:v.label||panels[e.target.value as Kind]?.[0]||""})})}>
               <option value="">自己选工具</option>{kinds.map(k=><option key={k} value={k}>{panels[k][0]}</option>)}</select>
              <button disabled={!j} title="上移" onClick={()=>patch(i,{steps:shift(f.steps,j,-1)})}>↑</button>
              <button disabled={j===f.steps.length-1} title="下移" onClick={()=>patch(i,{steps:shift(f.steps,j,1)})}>↓</button>
              <button title="删除步骤" onClick={()=>patch(i,{steps:f.steps.filter((_,k)=>k!==j)})}>×</button>
            </div>)}
            <div className="d36-row"><button disabled={f.steps.length>=32} onClick={()=>patch(i,{steps:[...f.steps,{kind:"",label:""}]})}>＋ 添加步骤</button>
              <select aria-label="这条流程如何陪伴" value={f.level} onChange={e=>patch(i,{level:+e.target.value})}><option value={-1}>跟随我的偏好</option>
                {levels.map((s,j)=><option key={s} value={j}>{s}</option>)}</select>
              {i>0&&<button onClick={()=>{put(shift(flows,i,-1));select(i-1)}}>提前这条流程</button>}</div>
          </div>}
        </section>)}
        <small>时间可以留空。确认后才会应用到你的空间。</small>
      </section>}
    </div>:page==="look"?<div className="f36-look"><FirstLook36 {...{alias,rename,identity,change}}/></div>:page==="review"?preview:prefs}
   </div>
   {error&&<div role="alert" className="f36-error">{error}</div>}
   {(!blank||page!=="flows"||awaiting||!fresh||fromChat)&&<footer>
     {(fromChat||!flows.length)&&<button disabled={awaiting||busy} onClick={()=>{
       if((fromChat&&page==="flows"||story.trim())&&!window.confirm("回到聊天时的方案？这里单独改动的步骤不会带回聊天。"))return;
       chat(true);
     }}>{fromChat?"回到对话":"和咚豆聊聊"}</button>}
     {index>0&&<button disabled={awaiting} onClick={()=>go(pages[index-1])}>上一步</button>}
     <span className="d36-spacer"/>
     {busy&&<button onClick={()=>void stop()}>停止</button>}
     {!awaiting&&(page==="review"?<button className="d36-go" disabled={awaiting||busy} data-do="meet" onClick={()=>void apply()}>{flows.some(f=>f.board)?"核对修改":"核对并创建"} <Icon id="go" n={17}/></button>:
       <button className="d36-go" disabled={awaiting} onClick={()=>go(pages[index+1])}>下一步 · {tabs[pages[index+1]]} <Icon id="go" n={17}/></button>)}
   </footer>}
 </div>}
 </>
}
