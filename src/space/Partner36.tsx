import {loadAppearance,saveAppearance} from "../platform/personalSpace";
import {hairstyles,hair,pins,coats,describeLook} from "../platform/beanLook";
import {useEffect,useRef,useState} from "react";
import {tr} from "../en/tr";
import {LiveCompanion} from "../components/LiveCompanion";
import {FeedbackActions} from "../components/FeedbackActions";
import {feedback,feedbackHost} from "../lib/unifiedFeedback";
import {BaseWarmup} from "../platform/help/BaseWarmup";
import {conversationHistory,isLocalTurn} from "../platform/help/conversation";
import {useAnswerWait} from "../platform/help/useAnswerWait";
import {colors,eyes,frames,interests,motions,personalities,readIdentity,readLook,voices,type Identity} from "../lib/identity";
import {memoryKinds,type MemoryEntry} from "../lib/memory22";
import "./partner36.css";

type Host={
  send:(op:string,args?:Record<string,unknown>,owner?:AbortSignal)=>Promise<any>;
  notice:(s:string)=>void;
  status:{identity?:Identity;memory?:boolean;entries?:number}|null|undefined;
  selection:string;
  busy:boolean;
  layout:(text:string)=>void;
};
type Message={memory?:string;localOnly?:boolean;role:"user"|"assistant";content:string;feedbackId?:string;reviewId?:string;used?:number;clipped?:boolean};
type Page="对话"|"记忆"|"形象";
type VoiceState="idle"|"confirm"|"starting"|"recording"|"transcribing";
const voiceStates={idle:"语音输入",confirm:"等待麦克风授权",starting:"准备录音",recording:"正在录音",transcribing:"本机识别中"};
const previewError=(e:unknown)=>e instanceof Error?e.message:"这次操作没能完成。";
const pages:Page[]=["对话","记忆","形象"];

function Choice({name,items,value,update,swatches=false}:{
  name:string;items:Record<string,string|readonly string[]>;value:string;update:(s:string)=>void;swatches?:boolean;
}){
  return <div className="p36-row" role="group" aria-label={name}>
    <span>{name}</span><div>{Object.entries(items).map(([id,item])=>
      <button type="button" key={id} aria-pressed={value===id} onClick={()=>update(id)}>
        {swatches&&typeof item!=="string"&&<i style={{background:item[name==="脸色"||name==="眼睛"?2:1]}}/>}
        {typeof item==="string"?item:item[0]}
      </button>)}</div>
  </div>;
}

async function voice(action:"start"|"stop"|"cancel"|"status"){
  const engine=window.dongBeanEngine;
  if(!engine)throw Error("请在咚豆桌面版中使用语音输入。");
  return engine.dispatch({op:"voice",action});
}

export function Partner36({send,notice,status,selection,busy,layout}:Host){
  const answerWait=useAnswerWait();
  const active=useRef(true),voiceJob=useRef(false),sending=useRef(false);
  const pageEnd=useRef<HTMLDivElement>(null),input=useRef<HTMLTextAreaElement>(null);
  const [page,setPage]=useState<Page>("对话");
  const [chat,setChat]=useState<Message[]>([]);
  const [draft,setDraft]=useState("");
  const [excerpt,setExcerpt]=useState("");
  const [thinking,setThinking]=useState(false),[speaking,setSpeaking]=useState(false),[happy,setHappy]=useState(false);
  const [recording,setRecording]=useState<VoiceState>("idle");
  const [memorySearch,memoryQuery]=useState("");
  const [list,setList]=useState<MemoryEntry[]|undefined>();
  const [note,setNote]=useState("");
  const [correction,setCorrection]=useState("");
  const [editing,setEditing]=useState(false);
  const [lookText,setLookText]=useState("");
  const [preview,setPreview]=useState<Identity>(()=>readIdentity(loadAppearance().identity||status?.identity));
  const identity=page==="形象"?preview:readIdentity(loadAppearance().identity||status?.identity);
  const who=personalities[identity.personality];
  const held=busy||thinking||recording!=="idle";
  const overflow=draft.length>4000;
  const last=chat.at(-1);
  const interact=(job:()=>Promise<void>)=>{void job().catch(e=>{if(active.current)notice(previewError(e))})};
  const customize=(patch:Partial<Identity>)=>setPreview(prev=>readIdentity({...prev,...patch,rendering:"live"}));

  useEffect(()=>{
    active.current=true;
    return ()=>{
      active.current=false;
      if(voiceJob.current)void voice("cancel").catch(()=>{});
    };
  },[]);
  useEffect(()=>{
    if(!happy)return;
    const id=window.setTimeout(()=>setHappy(false),1900);
    return ()=>window.clearTimeout(id);
  },[happy]);
  useEffect(()=>{
    if(!speaking)return;
    const id=window.setTimeout(()=>setSpeaking(false),2200);
    return ()=>window.clearTimeout(id);
  },[speaking]);
  useEffect(()=>{
    const scroller=pageEnd.current;
    if(scroller&&page==="对话")scroller.scrollTop=scroller.scrollHeight;
  },[chat,thinking,page,editing]);
  useEffect(()=>{if(!status?.memory)setList(undefined)},[status?.memory]);

  async function tab(next:Page){
    if(next==="形象")setPreview(readIdentity(loadAppearance().identity||status?.identity));
    setPage(next);
    if(next==="记忆"&&status?.memory){
      memoryQuery("");setList(undefined);setList(await send("memoryList"));
    }
  }
  async function toggleMemory(){
    const enable=!status?.memory;
    await send("settings",{memory:enable});
    setList(enable?await send("memoryList"):undefined);
  }
  async function remember(){
    await send("remember",{text:note.trim()});setNote("");
    setList(await send("memoryList"));setHappy(true);
  }
  async function remove(id:string){
    await send("forget",{id});setList(await send("memoryList"));
  }
  // The answer owns no permission to open a feedback channel. Enrich only
  // the same visible row after the native permission read, never a later turn.
  async function offerReview(reply:Message,reviewId?:string,feedbackId?:string){
    const until=performance.now()+45;
    let alarm:ReturnType<typeof setTimeout>|number|undefined;
    try{
      const enabled=await Promise.race([
        feedback({action:"available"}).then(v=>v.enabled),
        new Promise<undefined>(resolve=>{alarm=setTimeout(resolve,45)})
      ]);
      if(typeof enabled!=="boolean"||performance.now()>until||!active.current||!feedbackHost())return;
      if(!enabled&&!feedbackId)return;
      const ids=enabled?{reviewId:reviewId??crypto.randomUUID()}:{feedbackId};
      setChat(rows=>rows.at(-1)===reply?[...rows.slice(0,-1),{...reply,...ids}]:rows);
    }catch{ /* The answer remains usable when feedback is unavailable. */ }
    finally{clearTimeout(alarm)}
  }
  async function ask(){
    const text=draft.trim();
    if(!text||held||overflow||sending.current)return;
    sending.current=true;
    const previous=chat.slice(-38);
    const turn:Message={role:"user",content:text,clipped:!!excerpt};
    setThinking(true);setSpeaking(false);setHappy(false);setEditing(false);
    setChat([...previous,turn]);setDraft("");
    try{
      // Excerpts are opt-in, one message at a time. No page or file is read here.
      const local=feedbackHost();
      const history=local?conversationHistory(previous,650):[];
      const response=await answerWait.run(signal=>send("ask",{text,history,excerpt,private:!local},signal));
      if(!active.current)return;
      if(!response?.response)throw Error("这次没有得到回答，请稍后再试。");
      const localOnly=isLocalTurn(response,!local,excerpt);
      const reply:Message={role:"assistant",content:response.response,localOnly,
        memory:response.memoryUsed?(response.via==="preference"?"来自本机偏好":"已参考本机偏好"):undefined,
        used:Array.isArray(response.used)?response.used.length:undefined};
      setChat([...previous,{...turn,localOnly},reply]);
      setSpeaking(true);setExcerpt("");
      if(local&&response.via!=="calculation"&&response.via!=="localTool")
        void offerReview(reply,response.reviewId,response.feedbackId);
    }catch(e){
      if(active.current){setChat(previous);setDraft(text)}
      throw e;
    }finally{
      sending.current=false;
      if(active.current){setThinking(false);requestAnimationFrame(()=>input.current?.focus())}
    }
  }
  async function dictate(){
    if(voiceJob.current||held||overflow)return;
    voiceJob.current=true;setRecording("confirm");
    let polling=false;
    const timer=window.setInterval(async()=>{
      if(polling||!voiceJob.current)return;
      polling=true;
      try{
        const result=await voice("status");
        if(active.current&&voiceJob.current&&typeof result==="string"&&Object.hasOwn(voiceStates,result)&&result!=="idle")
          setRecording(result as VoiceState);
      }catch{/* start owns the result */}
      finally{polling=false}
    },350);
    try{
      const result=await voice("start");
      if(active.current&&typeof result==="string"&&result.trim()){
        // Keep a trailing qualification or negation editable. Never send a
        // prefix as a complete instruction when dictation exceeds the cap.
        setDraft(v=>v+result);
        notice("已加入草稿，请核对后发送。");
      }
    }finally{
      window.clearInterval(timer);voiceJob.current=false;
      if(active.current)setRecording("idle");
    }
  }
  async function saveCorrection(){
    if(!last?.feedbackId||!correction.trim())return;
    await send("correction",{feedbackId:last.feedbackId,answer:correction.trim()});
    setChat(rows=>rows.map(row=>row===last?{...row,feedbackId:undefined}:row));
    setEditing(false);setCorrection("");setHappy(true);
    notice("已保存本次纠正，可在成长记录中查看。");
  }
  const present=identity.frame!=="hidden";
  const greeting=thinking?"正在想这个问题…":recording!=="idle"?voiceStates[recording]:
    page==="形象"?who[2]:page==="记忆"?"你决定哪些事情值得保留。":
    last?.role==="assistant"?"还有什么值得再推敲一下？":"今天想一起做点什么？";
  return <section className="p36" aria-label="咚豆伙伴">
    <nav aria-label="伙伴功能">
      {pages.map(p=><button type="button" key={p} disabled={held} aria-pressed={p===page}
        onClick={()=>{if(p!==page)interact(()=>tab(p))}}>{p}</button>)}
    </nav>
    <header>
      {present&&<button type="button" className="p36-face" data-frame={identity.frame} aria-label="和咚豆打招呼"
        style={{background:colors[identity.color][2]}} onClick={()=>{if(!held){setSpeaking(false);setHappy(true)}}}>
        <LiveCompanion identity={identity} busy={thinking||recording==="transcribing"} happy={happy} speaking={speaking} beat={chat.length}/>
      </button>}
      <div><strong>咚豆</strong><small>{who[0]} · {interests[identity.interest][0]}</small><p>{greeting}</p></div>
    </header>
    {page==="对话"?<>
      <div ref={pageEnd} className="p36-scroll p36-thread">
        <div role="log" aria-live="polite" aria-label="对话记录">
          {chat.map((msg,i)=><div key={i} data-role={msg.role}>
            {msg.clipped&&<small>已附上选段</small>}
            {msg.content}{msg.memory&&<small>{msg.memory}</small>}
            {!!msg.used&&<small>参考了 {msg.used} 条本机记录</small>}
          </div>)}
          {thinking&&<p role="status">{answerWait.message||"正在生成回答…"}</p>}
        </div>
        {!chat.length&&<div className="p36-ideas">
          {!draft.trim()&&<div className="p36-actions">{[["一起推敲想法","先听我讲讲想法，再一起找出最值得验证的一点。"],["梳理待办","我有几件事要做，陪我理清先后顺序。"]].map(([label,text])=>
            <button key={label} type="button" title={text} onClick={()=>{setDraft(text);input.current?.focus()}}>{label}</button>)}</div>}
          <small>聊天只保留在此面板。发送时附带最近六条消息。</small>
          {feedbackHost()&&<BaseWarmup disabled={held}/>}
        </div>}
        {last?.reviewId&&!thinking&&!editing&&<FeedbackActions key={last.reviewId} engine="companion"
          itemId={last.reviewId} enabled prompt={chat.at(-2)?.clipped?"":chat.at(-2)?.content}/>}
        {last?.feedbackId&&!thinking&&<div className="p36-edit">
          {editing?<><label>这道题你核对过的答案
            <textarea rows={3} maxLength={512} value={correction} onChange={e=>setCorrection(e.target.value)}/>
          </label>
          <small>确认后的纠正可用于直接回答和已授权的本机训练。</small>
          <div className="p36-actions">
            <button type="button" disabled={held} onClick={()=>setEditing(false)}>取消</button>
            <button type="button" disabled={held||!correction.trim()} onClick={()=>interact(saveCorrection)}>核对并保存</button>
          </div></>:<button type="button" disabled={held} onClick={()=>{setEditing(true);setCorrection("")}}>纠正这条回答</button>}
        </div>}
      </div>
      <div className="p36-compose">
        {excerpt&&<div className="p36-excerpt"><span>{excerpt}</span><button type="button" disabled={held} onClick={()=>setExcerpt("")}>移除</button></div>}
        {overflow&&<small role="alert">{tr("已保留完整草稿。请缩短到 4000 字以内再发送或继续录音。","The full draft is here. Shorten it to 4,000 characters before sending or recording again.")}</small>}
        <textarea rows={3} ref={input} aria-label="和咚豆说话" placeholder="聊一聊，或描述想要的工作空间…" value={draft}
          maxLength={4000} disabled={held} onChange={e=>setDraft(e.target.value)}
          onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();interact(ask)}}}/>
        <div className="p36-actions">
          {selection?.trim()&&!excerpt&&<button type="button" disabled={held} onClick={()=>setExcerpt(selection.slice(0,3200))}>附上选段</button>}
          {recording==="idle"?<button type="button" className="p36-mic" disabled={held||overflow} onClick={()=>interact(dictate)} title="仅在本机识别，最长 8 秒">
            <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="7" y="1.5" width="6" height="11" rx="3"/><path d="M4 9v1a6 6 0 0 0 12 0V9M10 16v3M7 19h6"/></svg>
            语音</button>:<>
            {recording==="recording"&&<button type="button" onClick={()=>interact(async()=>{await voice("stop")})}>结束录音</button>}
            <button type="button" onClick={()=>interact(async()=>{await voice("cancel")})}>取消录音</button></>}
          {!!chat.length&&<button type="button" disabled={held} onClick={()=>{setChat([]);setEditing(false);setExcerpt("");setCorrection("")}}>清空对话</button>}
          <span/>
          {!!draft.trim()&&<button type="button" disabled={held||overflow||draft.trim().length>800} onClick={()=>layout(draft.trim())}>设计空间</button>}
          {thinking?<button type="button" data-cancel-answer="" onClick={answerWait.cancel}>停止本次问答</button>:
            <button type="button" className="p36-primary" disabled={held||overflow||!draft.trim()} onClick={()=>interact(ask)}>发送</button>}
        </div>
      </div>
    </>:page==="记忆"?<div className="p36-scroll">
      <div className="p36-actions"><strong>长期记忆</strong><span/>
        <button type="button" disabled={held} onClick={()=>interact(toggleMemory)}>{status?.memory?"暂停使用":"开启记忆"}</button></div>
      <p>只收录你确认的内容。暂停后保留原记录，聊天时不会调用。</p>
      {status?.memory&&<>
        <details className="s37-fold">
        <summary>新增记忆<small>{note.trim()?"有未提交内容":"共 "+(list?.length??status.entries??0)+" 条"}</small></summary>
        <textarea rows={2} placeholder="例如，帮我检查实验时优先核对单位。" aria-label="新增记忆" maxLength={360}
          value={note} onChange={e=>setNote(e.target.value)}/>
        <div className="p36-actions"><small>{note.length} / 360</small><span/>
          <button className="p36-primary" type="button" disabled={held||!note.trim()} onClick={()=>interact(remember)}>请记住</button></div>
        </details>
        <form className="p36-actions" onSubmit={ev=>{
          ev.preventDefault();const text=memorySearch.trim();
          interact(async()=>{setList(text?await send("recall",{text}):await send("memoryList"))});
        }}>
          <input aria-label="检索记忆" placeholder="回忆关键词或上次的进展" maxLength={800} value={memorySearch} onChange={ev=>memoryQuery(ev.target.value)}/>
          <button disabled={held} type="submit">检索</button>
          <button disabled={held} type="button" onClick={()=>interact(()=>tab("记忆"))}>全部</button>
        </form>
        {list?.length===0&&<small>暂时没有匹配的记忆。</small>}
        {list?.map(entry=><article key={entry.id}>
          <small>{memoryKinds[entry.kind]} · {new Date(entry.at).toLocaleDateString()}</small><p>{entry.text}</p>
          <button type="button" disabled={held} onClick={()=>interact(()=>remove(entry.id))}>忘记</button>
        </article>)}
      </>}
    </div>:<>
      <div className="p36-scroll">
        <div className="p36-actions"><input value={lookText} aria-label="描述新形象" onChange={e=>setLookText(e.target.value)} maxLength={120} placeholder="例如四叶草、蓝眼、金色星星"/>
          <button type="button" disabled={!lookText.trim()} onClick={()=>{
            const custom=describeLook(lookText);
            if(!Object.keys(custom).length){notice("试试双叶、蓝眼、樱花或连帽衫。");return}
            customize({...custom,frame:present?identity.frame:"round"});setLookText("");
          }}>试穿</button></div>
        <Choice name="性格" items={personalities} value={identity.personality} update={personality=>customize({personality:personality as Identity["personality"]})}/>
        <Choice name="脸色" items={hair} value={identity.hair} swatches update={hair=>customize({hair:hair as Identity["hair"]})}/>
        <Choice name="眼睛" items={eyes} value={identity.eyes} swatches update={eyes=>customize({eyes:eyes as Identity["eyes"]})}/>
        <details className="s37-fold">
        <summary>兴趣与表达<small>{interests[identity.interest][0]}</small></summary>
        <Choice name="兴趣" items={interests} value={identity.interest} update={interest=>customize({interest:interest as Identity["interest"]})}/>
        <Choice name="表达" items={voices} value={identity.voice} update={voice=>customize({voice:voice as Identity["voice"]})}/>
        </details>
        <details className="s37-fold">
        <summary>造型与衣橱<small>{coats[identity.coat]} · {identity.looks.length} 套搭配</small></summary>
        <Choice name="叶形" items={hairstyles} value={identity.hairstyle} update={hairstyle=>customize({hairstyle:hairstyle as Identity["hairstyle"]})}/>
        <Choice name="服装" items={coats} value={identity.coat} update={coat=>customize({coat:coat as Identity["coat"]})}/>
        <Choice name="配色" items={colors} value={identity.color} swatches update={color=>customize({color:color as Identity["color"]})}/>
        <Choice name="装饰" items={pins} value={identity.pin} update={pin=>customize({pin:pin as Identity["pin"]})}/>
        <div className="p36-row"><span>衣橱</span><div>{identity.looks.map((look,i)=>
          <button key={i} type="button" onClick={()=>customize(look)}>{hair[look.hair][0]} · {coats[look.coat]}</button>)}
          <button type="button" onClick={()=>{
            const look=readLook(identity);
            customize({looks:[look,...identity.looks.filter(v=>JSON.stringify(v)!==JSON.stringify(look))].slice(0,6)});
          }}>保留搭配</button></div></div>
        </details>
        <details className="s37-fold">
        <summary>动作与头像<small>{present?"头像已显示":"头像已隐藏"}</small></summary>
        <Choice name="动作" items={motions} value={identity.motion} update={motion=>customize({motion:motion as Identity["motion"]})}/>
        <Choice name="头像" items={frames} value={identity.frame} update={frame=>customize({frame:frame as Identity["frame"],presence:frame==="hidden"?false:identity.presence})}/>
        </details>
        <label className="p36-check"><input type="checkbox" checked={identity.presence} disabled={!present}
          onChange={e=>customize({presence:e.target.checked})}/>在工作空间显示伙伴</label>
      </div>
      <div className="p36-actions p36-footer">
        <button type="button" disabled={held} onClick={()=>{setPreview(readIdentity(loadAppearance().identity||status?.identity));setLookText("")}}>还原</button>
        <span/>
        <button type="button" className="p36-primary" disabled={held} onClick={()=>interact(async()=>{
          await send("identity",{identity:{...identity,presence:present&&identity.presence}});
          try{saveAppearance({...loadAppearance(),identity,hidden:!present})}catch{notice("已向引擎保存偏好，但角落形象暂时无法同步。");return}setHappy(true);notice("已保存伙伴偏好。");
        })}>保存偏好</button>
      </div>
    </>}
  </section>;
}
