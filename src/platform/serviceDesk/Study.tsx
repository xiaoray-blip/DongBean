import {useEffect, useRef, useState} from "react";
import {readingLayout} from "../../lib/serviceDetails";
import {requestedLayout} from "./layoutState";
import {initialDetails} from "./useDetails";
import {LayoutActions,useLayoutChoices} from "./LayoutActions";
import {makeCard, exportReading, readPassages, studyExample, type Card} from "../../lib/serviceDesk";
import {agentHome, executeAgent, reportAgent, type AgentRun, type StudyPack} from "../serviceAgent";
import {request} from "../assistance/bridge";
import {TaskAssistant} from "../assistance/TaskAssistant";
import {passageText} from "./files";
import {Recall} from "./Recall";
import {Mark} from "../Valley";
import {errorMessage, type Task} from "./contracts";
import {useCheckpoint} from "./Checkpoint";
import {Export, MethodHint, Receipt, feedbackFor} from "./Delivery";

export function Study({drafts,files,goal,report:legacyReport,preferred,snapshot,checkpoint,suspended,quiet}:Task){
  const restored=snapshot?.mode==="study"?snapshot:undefined;
  const [studyRun,receipt]=useState<AgentRun<StudyPack>>();
  const pack=studyRun?.result;
  const layout=useLayoutChoices(readingLayout(restored?.layout),studyRun,!!(quiet||suspended||!files.length||restored),
    restored?{}:requestedLayout("study",goal));
  const {width,hints}=layout.value;
  const [independent,master]=useState(false);
  useEffect(()=>{
    if(!files.length||quiet||restored)return;
    let live=true;
    void agentHome().then(data=>{if(live&&!layout.signal.aborted&&data?.mastered)master(true)});
    return ()=>{live=false};
  },[]);
  const report=feedbackFor(studyRun,legacyReport,!files.length||!!restored||!!quiet,layout.value);
  const [standard,reset]=useState(false);
  const guide=standard||!files.length||quiet||restored||suspended?undefined:preferred;
  const [paragraphs,read]=useState<string[]>(()=>restored?.paragraphs??(files.length?[]:readPassages(studyExample)));
  const pageSize=18;
  const [page,move]=useState(Math.floor((restored?.index||0)/pageSize));
  const [index,pick]=useState(restored?.index??(files.length?0:1));
  const [key,fill]=useState(restored?.word??(files.length?"":"月亮"));
  const [shortened,truncate]=useState(restored?.shortened??false);
  const [notes,setNotes]=useState(restored?.notes??"");
  function write(value:string){drafts.editNote(value);setNotes(value)}
  const [cards,save]=useState<Card[]>(restored?.cards??[]);
  const handMade=useRef(new Set<Card>());
  const markSaved=drafts.savedVersion();
  const [quiz,ask]=useState<Card>();
  const [answered,finish]=useState(false);
  const helped=useRef(new Set<string>());
  const [blocked,stuck]=useState<{index:number}>();
  const [progress,advance]=useState(0);
  const [assisted,hint]=useState<string>();
  const [guidedCard,beginCard]=useState<Card>();
  const sideVisible=!!quiz||hints==="shown";
  const attempted=useRef(new Set<string>());
  const [error,fail]=useState("");
  const reading=useRef<HTMLElement>(null);
  useEffect(()=>{
    if(restored)reading.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({block:"nearest"});
  },[]);
  useCheckpoint(checkpoint,async()=>{
    if(!paragraphs.length)throw Error("请先打开可读的资料。");
    return {mode:"study",paragraphs,index,shortened,notes,cards,word:key,layout:layout.value};
  });
  const source=paragraphs[index]||"";
  useEffect(()=>{
    let live=true;
    const prepare=async()=>{
      const doc=restored?{text:restored.paragraphs.join("\n"),truncated:restored.shortened}:
        files.length?await passageText(files[0]):{text:studyExample,truncated:false};
      if(!live)return;
      const original=restored?.paragraphs??readPassages(doc.text);
      read(original);truncate(doc.truncated);
      try{
        const defaults=await initialDetails("study",layout.signal,!!(quiet||restored||!files.length));
        if(!live)return;
        const choices=layout.start(defaults);
        const job=await executeAgent("study",{text:doc.text,...choices},
          {demo:!files.length,restored:!!restored,quiet:quiet||layout.signal.aborted},layout.signal);
        if(!live||!job)return;
        const {blocks,outline,cards}=job.result;
        if(!blocks?.length||blocks.length!==outline.length||!Array.isArray(cards)||
           !cards.every(c=>blocks.includes(c.excerpt)&&c.excerpt.includes(c.key)))throw Error("练习内容与原文不一致。");
        receipt(job);
      }catch(e){if(live)fail("已打开原文。"+errorMessage(e))}
    };
    void prepare().catch(e=>{if(live){fail(errorMessage(e));}});
    return ()=>{live=false};
  },[]);
  function start(){
    try{
      const next=makeCard(source,key);
      const existing=cards.find(c=>c.excerpt===source&&c.key===key.trim());
      if(!existing){
        drafts.edit("练习卡");
        handMade.current.add(next);
        save([...cards,next]);
      }
      advance(n=>n+1);ask(existing??next);fail("");
    }catch(e){fail(errorMessage(e))}
  }
  const sourceIndex=quiz?pack?.cards.findIndex(card=>card.key===quiz.key&&card.excerpt===quiz.excerpt):undefined;
  function solved(firstAttempt:boolean){
    if(!quiz||answered)return;
    finish(true);stuck(undefined);hint(undefined);advance(n=>n+1);
    const index=sourceIndex??-1;
    if(index>=0&&studyRun&&files.length&&!quiet&&!restored){
      if(firstAttempt&&!helped.current.has(JSON.stringify([quiz.excerpt,quiz.key])))void reportAgent(studyRun,"solved","recall");
      if(studyRun.assistId)void request("study","answered",{assistId:studyRun.assistId,index},studyRun.assistGrant);
    }else if(!studyRun)report("success","recall");
  }
  function chooseCard(next?:Card){
    ask(next);finish(false);stuck(undefined);hint(undefined);beginCard(undefined);advance(n=>n+1);
  }
  const quizIndex = quiz ? cards.indexOf(quiz) : -1;
  function select(i:number,value=""){pick(i);fill(value);fail("")}
  function jump(block:string){
    const i=paragraphs.indexOf(block);
    if(i<0)return;
    select(i);move(Math.floor(i/pageSize));
    requestAnimationFrame(()=>reading.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({block:"nearest"}));
  }
  function practice(){
    const suggested=pack?.cards;
    if(!suggested?.length)return;
    const bundle=[...cards];
    for(const next of suggested){
      if(!bundle.some(c=>c.excerpt===next.excerpt&&c.key===next.key))bundle.push(next);
    }
    const first=suggested.find(c=>c.excerpt===source)??suggested[0];
    advance(n=>n+1);save(bundle);ask(bundle.find(c=>c.excerpt===first.excerpt&&c.key===first.key));fail("");
  }
  return <div ref={layout.area} data-detail-area="study" className="sd-study">
    {!quiz&&<div className="sd-actions sd-layout">
      <label>阅读区 <select data-detail-width="" value={width} onChange={e=>layout.change({width:readingLayout({width:e.target.value as typeof width}).width})}>
        <option value="narrow">较窄</option><option value="standard">标准</option><option value="wide">较宽</option>
      </select></label>
      <button type="button" data-detail-hints="" aria-expanded={sideVisible}
        onClick={()=>layout.change({hints:sideVisible?"hidden":"shown"})}>{sideVisible?"收起提示与笔记":"展开提示与笔记"}</button>
      <LayoutActions layout={layout} label="阅读布局"/>
    </div>}
    <div className="sd-two sd-wide" data-study-width={width} data-study-side={sideVisible}>
    <section className="sd-card">
      {!quiz&&guide&&<MethodHint reset={()=>{reset(true);void reportAgent({kind:"study",session:""},"resetMethod")}}>{guide==="recall"?"试试常用的填空练习，划一个词就能出题。":"先选一段喜欢的文字，摘到笔记里。"}</MethodHint>}
      {quiz ? <Recall key={JSON.stringify([quiz.excerpt, quiz.key])}
        card={quiz} next={!guidedCard&&quizIndex >= 0 ? cards[quizIndex + 1] : undefined}
        select={chooseCard} attempted={attempted.current} onCorrect={solved}
        assistance={assisted} onMiss={()=>{
          if(sourceIndex!==undefined&&sourceIndex>=0)stuck({index:sourceIndex});
        }}/> : <>
        <div className="sd-line"><h2>{files[0]?.name||(restored?"上次的阅读":"示例 · 月亮与太阳")}</h2><small>本机阅读</small></div>
        {!paragraphs.length&&!error&&<p role="status">正在提取文字…</p>}
        {shortened&&<p role="status">文档较长，仅摘取了开头的文字。</p>}
        {!!paragraphs.length&&<>
          {pack&&<div className="sd-line">
            <select className="sd-index" data-agent-outline="" aria-label="按内容跳转" value={Math.max(0,pack.blocks.indexOf(source))}
              onChange={e=>{advance(n=>n+1);jump(pack.blocks[Number(e.currentTarget.value)])}}>
              {pack.outline.map((title,i)=><option key={i} value={i}>{i+1}　{title}</option>)}
            </select>
            <small>目录 {pack.blocks.length} 段{pack.removed>0?"，已去重 "+pack.removed+" 处，原文保留":""}</small>
          </div>}
          {sideVisible&&!independent&&<p className="sd-tip">点段落做摘录，划选一个词就能提问或练习。</p>}
          <article ref={reading} className="sd-reading" key={page}>
            {paragraphs.slice(page*pageSize,(page+1)*pageSize).map((p,j)=>{
              const i=page*pageSize+j;
              return <button key={i} aria-pressed={i===index} data-service-passage={i}
                onClick={e=>{
                  const text=window.getSelection();
                  const inside=text&&e.currentTarget.contains(text.anchorNode)&&e.currentTarget.contains(text.focusNode);
                  const chosen=inside?text.toString().trim():"";
                  advance(n=>n+1);select(i,chosen.length<=64?chosen:"");
                }}>{p}</button>;
            })}
          </article>
          {paragraphs.length>pageSize&&<div className="sd-line">
            <button disabled={!page} onClick={()=>{move(page-1);select((page-1)*pageSize)}}>上一页</button>
            <small>{page+1} / {Math.ceil(paragraphs.length/pageSize)}</small>
            <button disabled={(page+1)*pageSize>=paragraphs.length} onClick={()=>{move(page+1);select((page+1)*pageSize)}}>下一页</button>
          </div>}
          <div className="sd-actions">
            <input data-service-word="" aria-label="要记住的词" placeholder="输入选中段落里的一个词" maxLength={64}
              value={key} onChange={e=>{fill(e.target.value);fail("")}}/>
            {key.trim()&&<button className="sd-link" data-agent-explain="" onClick={()=>window.dispatchEvent(new CustomEvent("dongbean-request-help",{detail:{explain:key.trim()}}))}>请咚豆解释</button>}
            <button className={guide==="recall"?"sd-accent":"sd-primary"} data-service-run="" disabled={!key.trim()} onClick={start}>做成填空题</button>
          </div>
        </>}
        {error&&<p role="alert">{error}</p>}
      </>}
      <TaskAssistant kind="study" question={sourceIndex} onReset={()=>{stuck(undefined);hint(undefined)}} assistId={studyRun?.assistId} disabled={quiet||!!restored||!files.length}
      suspended={suspended||answered||sourceIndex===-1} blocked={blocked} progress={progress} apply={offer=>{
        if(!pack||offer.index===undefined)return;
        if(offer.action==="practice"){
          const card=pack.cards[offer.index];
          if(!card)return;
          if(quiz){
            if(quiz.excerpt!==card.excerpt||quiz.key!==card.key)return;
            helped.current.add(JSON.stringify([quiz.excerpt,quiz.key]));
            hint("留意空格的前后文。答案共 "+Array.from(card.key).length+" 个字符。");
            return {message:"已在练习旁补上提示。",undo:()=>hint(undefined)};
          }
          beginCard(card);ask(card);
          return {message:"试答这一题，你的笔记和练习卡保持不变。",undo:()=>{beginCard(undefined);ask(undefined)}};
        }
        if(offer.action!=="excerpt")return;
        const block=pack.blocks[offer.index];
        if(!block||!paragraphs.includes(block))return;
        if(quiz){
          if(quiz.excerpt!==block)return;
          helped.current.add(JSON.stringify([quiz.excerpt,quiz.key]));
          hint(block);
          return {message:"已在练习旁放好原文，刚才的输入仍在。",undo:()=>hint(undefined)};
        }
        const old={page,index,key};
        jump(block);
        return {message:"已在原文中标出对应段落，可以摘录或继续阅读。",
          undo:()=>{move(old.page);select(old.index,old.key)}};
      }}/>
    </section>
    <section className="sd-card" data-service-result="" hidden={!sideVisible}>
      {!quiz&&pack&&<div className="sd-learning" data-agent-pack="">
        <Receipt run={studyRun} version={layout.version}/>
        {pack.cards.length>0?<><h2>{independent?"独立练习":"从原文练起"}</h2>
          {independent&&!suspended&&!quiet&&!restored&&files.length?<button type="button" data-agent-guidance="" className="sd-link" onClick={()=>{
            master(false);void reportAgent({kind:"study",session:""},"resetHints");
          }}>恢复基础提示</button>:
          <p className="sd-tip">已按阅读顺序备好 {pack.cards.length} 道题。试着独立作答，再对照原句。</p>}
          <button type="button" className="sd-primary" data-agent-practice="" onClick={practice}>从这里开始练习 <Mark name="right" n={16}/></button>
        </>:<p>资料较短，划一个词就能制作练习。</p>}
      </div>}
      <div className="sd-line"><h2>我的笔记</h2>
        {!quiz&&source&&<button className={guide==="excerpt"?"sd-accent":"sd-link"} data-service-excerpt="" disabled={notes.length+source.length+2>64000}
          onClick={()=>{write(notes.trimEnd()+(notes.trim()?"\n\n":"")+source);report("success","excerpt")}}>摘录选段</button>}</div>
      {quiz?<p className="sd-tip">答题时暂时遮住笔记。</p>:
        <textarea data-service-notes="" aria-label="阅读笔记" maxLength={64000} rows={9} placeholder="写下自己的理解，或摘录原文。"
          value={notes} onChange={e=>write(e.target.value)}/>}
      <div className="sd-line"><h3>填空练习 · {cards.length}</h3>
        {!!cards.length&&!quiz&&<button className="sd-link" data-service-undo="" onClick={()=>{
          if(handMade.current.delete(cards[cards.length-1]))drafts.edit("练习卡",handMade.current.size>0);
          save(cards.slice(0,-1));
        }}>撤销上一题</button>}</div>
      {!quiz&&!!cards.length&&<div className="sd-stack">
        {cards.map((c,i)=><button key={i} onClick={()=>chooseCard(c)}>{i+1}. {c.front}</button>)}
      </div>}
      <Export report={report} onSaved={()=>{drafts.savedNote(notes);markSaved()}} method={cards.length?"recall":"excerpt"} name="咚豆-阅读与练习.txt" disabled={!notes.trim()&&!cards.length}
        data={exportReading(notes,cards)}>导出笔记与练习</Export>
    </section>
    </div>
  </div>;
}
