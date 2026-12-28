import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTools as localTools } from "../lib/labTools";
import { openSessionDraft } from "../lib/sessionDrafts";
import { useProfileAccess } from "../lib/useProfileAccess";
import "./pocketTools.css";

type Props = { kind: "note" | "code" | "calc"; board: string };
type Draft = { name: string; text: string };
const maxLength = 512 * 1024;
const extensions = "txt md markdown js jsx mjs cjs ts tsx json py c cpp h hpp cs go rs java rb sh swift kt sql css scss html xml yaml yml toml ini csv v sv vhd tex".split(" ");
const accept = extensions.map(ext => "." + ext).join(",");
const allowed = (name: string) => name.includes(".") && extensions.includes(name.split(".").pop()!.toLowerCase());
const safeName = (name: string) => name.trim().replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,"_")
  .replace(/[. ]+$/,"").replace(/^(con|aux|nul|prn|com\d|lpt\d)(?=\.|$)/i,"_$1");

function load(raw: string | null, initial: Draft): Draft {
  if (!raw) return initial;
  try {
    const saved = JSON.parse(raw);
    if (typeof saved?.name === "string" && saved.name.length <= 96 &&
        typeof saved.text === "string" && saved.text.length <= maxLength) return saved;
  } catch { /* A blocked session store never falls back to disk. */ }
  return initial;
}

// Keep text inert, including Markdown links, HTML, embedded images and code.
function Preview({text}:{text:string}) {
  const lines = text.split("\n");
  if (lines.length > 3500) return <pre className="db-pocket-preview">{text}</pre>;
  const blocks: ReactNode[] = [];
  let code: string[] | undefined;
  for (const [i,line] of lines.entries()) {
    if (/^\x60{3}/.test(line)) {
      if (code) { blocks.push(<pre key={i}>{code.join("\n")}</pre>); code=undefined; }
      else code=[];
    } else if (code) code.push(line);
    else if (/^#{1,6} /.test(line)) blocks.push(<h3 key={i}>{line.replace(/^#+ /,"")}</h3>);
    else if (/^> /.test(line)) blocks.push(<blockquote key={i}>{line.slice(2)}</blockquote>);
    else if (/^[-*+] /.test(line)) blocks.push(<p key={i}>•　{line.slice(2)}</p>);
    else blocks.push(<p key={i}>{line||"\u00a0"}</p>);
  }
  if (code) blocks.push(<pre key="last">{code.join("\n")}</pre>);
  return <article className="db-pocket-preview" tabIndex={0} aria-label="Markdown 简要预览">{blocks}</article>;
}

function Editor({kind,board}: Props) {
  const code = kind === "code";
  const initial = {name:code?"代码.txt":"笔记.md",text:""};
  const [draft] = useState(() => openSessionDraft("pocket", board ? kind + ":" + board : ""));
  const [doc, setDoc] = useState(() => load(draft.read(), initial));
  const [status, report] = useState(draft.enabled ? "草稿仅保留在本窗口" : "临时编辑，请另存文件");
  const [preview, showPreview] = useState(false);
  const [wrap, setWrap] = useState(!code);
  const [reading, setReading] = useState(false);
  const [pending, ask] = useState<Draft>();
  const picker = useRef<HTMLInputElement>(null), editor = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(doc), dirty = useRef(false), active = useRef(true);
  const timer = useRef(0);

  function save(quiet=false) {
    clearTimeout(timer.current);
    if (!draft.enabled) {
      if (!quiet) report("临时编辑，请另存文件");
      return;
    }
    const empty = !latest.current.text && latest.current.name === initial.name;
    const saved = draft.write(empty ? null : JSON.stringify(latest.current));
    dirty.current = !saved;
    if (!quiet) report(saved ? "草稿已保存在本窗口" : "草稿未保存，请另存文件");
  }
  useEffect(()=>{
    active.current=true;
    const flush=()=>{if(dirty.current)save(true)};
    window.addEventListener("pagehide",flush);
    return ()=>{active.current=false;clearTimeout(timer.current);flush();window.removeEventListener("pagehide",flush)};
  },[]);
  function change(next: Draft) {
    latest.current=next;setDoc(next);dirty.current=true;
    if (draft.enabled) {
      report("正在保存草稿…");
      clearTimeout(timer.current);
      timer.current=window.setTimeout(()=>save(),450);
    }
  }
  function replace(next: Draft) {
    ask(undefined);showPreview(false);change(next);
    requestAnimationFrame(()=>editor.current?.focus());
  }
  async function open(file?: File) {
    if (!file || reading) return;
    if (!allowed(file.name)) {report("请选择 TXT、Markdown 或源代码文件");return}
    if (file.size > 1024*1024) {report("请导入不超过 1 MB 的文本文件");return}
    setReading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!active.current) return;
      const encoding=bytes[0]===255&&bytes[1]===254?"utf-16le":bytes[0]===254&&bytes[1]===255?"utf-16be":"utf-8";
      const text = new TextDecoder(encoding,{fatal:true}).decode(bytes).replace(/\r\n?/g,"\n");
      if (text.includes("\0")) throw Error();
      if (text.length>maxLength){report("文件超过 524288 个字符，请先分段");return}
      const name=safeName(file.name);
      const next={name:name.length<=96?name:"导入."+name.split(".").pop(),text};
      if (latest.current.text && latest.current.text!==text) ask(next);
      else replace(next);
    } catch { if(active.current) report("文件读取失败，请使用 UTF-8 文本") }
    finally { if(active.current) setReading(false) }
  }
  function exportText(){
    let name=safeName(doc.name)||initial.name;
    if (!allowed(name)) name+=".txt";
    const url=URL.createObjectURL(new Blob([doc.text],{type:"text/plain;charset=utf-8"}));
    try {
      const link=document.createElement("a");link.href=url;link.download=name;
      document.body.appendChild(link);
      try {link.click()} finally {link.remove()}
      report("已请求另存为 "+name);
    } catch {report("无法另存文件，请复制文本")}
    finally {window.setTimeout(()=>URL.revokeObjectURL(url),30000)}
  }
  return <div className="db-pocket db-pocket-editor" data-pocket={kind} data-canvas-scroll=""
    onKeyDown={e=>{
      if(e.nativeEvent.isComposing)return;
      if(e.key==="Escape"&&(pending||preview)){e.preventDefault();e.stopPropagation();ask(undefined);showPreview(false)}
      if((e.ctrlKey||e.metaKey)&&e.code==="KeyS"){
        e.preventDefault();e.stopPropagation();
        if(e.shiftKey||!draft.enabled)exportText();else save();
      }
    }}>
    <div className="db-pocket-controls">
      <input aria-label="文件名" maxLength={96} value={doc.name} placeholder={initial.name}
        onChange={e=>change({...doc,name:e.target.value})}/>
      <input type="file" hidden ref={picker} accept={accept} onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value="";void open(file)}}/>
      <button type="button" disabled={reading||!!pending} onClick={()=>picker.current?.click()}>{reading?"读取中…":"导入"}</button>
      {code?<button type="button" aria-pressed={wrap} onClick={()=>setWrap(!wrap)}>自动换行</button>
        :<button type="button" aria-pressed={preview} disabled={!doc.text} onClick={()=>showPreview(!preview)}>{preview?"继续编辑":"预览"}</button>}
      {draft.enabled&&<button type="button" title="仅本窗口 · Ctrl+S" onClick={()=>save()}>存草稿</button>}
      <button type="button" className="db-pocket-main" title="另存文件 · Ctrl+Shift+S" onClick={exportText}>另存为</button>
    </div>
    {pending&&<div role="alert" className="db-pocket-controls db-pocket-confirm">
      <span>{pending===initial||!pending.text&&pending.name===initial.name?"清空当前草稿？":"用「"+pending.name+"」替换草稿？"}</span>
      <button type="button" onClick={()=>ask(undefined)}>取消</button>
      <button type="button" onClick={()=>replace(pending)}>确认替换</button>
    </div>}
    <textarea ref={editor} aria-label={code?"代码编辑器":"笔记编辑器"} hidden={preview}
      value={doc.text} spellCheck={false} maxLength={maxLength} wrap={wrap?"soft":"off"}
      readOnly={!!pending} onChange={e=>change({...doc,text:e.target.value})}
      placeholder={code?"输入或导入源代码。此处只编辑文本。":"写下想法，或导入 TXT、Markdown 文件…"}/>
    {preview&&<Preview text={doc.text}/>}
    <div className="db-pocket-info">
      <span role="status">{status}</span>
      <small>{doc.text.split("\n").length} 行 · {doc.text.length} 字符</small>
      <button type="button" disabled={!!pending||(!doc.text&&doc.name===initial.name)} onClick={()=>ask(initial)}>清空</button>
    </div>
  </div>;
}

const keys=["清空","(",")","退格","7","8","9","÷","4","5","6","×","1","2","3","−","0",".","=","+"];
function Calculator() {
  const input=useRef<HTMLInputElement>(null);
  const [expr,type]=useState(""),[answer,show]=useState(""),[error,fail]=useState("");
  const [history,store]=useState<{text:string;value:string}[]>([]);
  function edit(text:string) {
    type(text);fail("");show("");
  }
  function compute() {
    const text=expr.trim();
    if(!text)return;
    if(!/^[0-9０-９()（）＋－＊／．.+\-−*/×÷\s]+$/.test(text)){fail("只能使用数字、小数点、括号和四则运算符");return}
    const result=localTools("calc",text,"")[0].result;
    const match=/ ([=≈]) ([-+\d.e]+)$/.exec(result);
    if(!match){fail(result);return}
    const value=match[1]+" "+match[2];
    fail("");show(value);
    store(old=>[{text,value},...old.filter(h=>h.text!==text)].slice(0,8));
  }
  function press(key:string){
    const el=input.current;
    if(!el)return;
    el.focus();
    if(key==="="){compute();return}
    if(key==="清空"){edit("");return}
    const del=key==="退格";
    let start=el.selectionStart??expr.length,end=el.selectionEnd??expr.length;
    let str=expr;
    if(del&&start===end)start=Math.max(0,start-1);
    if(answer&&!del&&/^[\d.(]$/.test(key)){start=0;end=str.length}
    if(answer&&/^[+−×÷]$/.test(key)){
      str=answer.includes("e")?"("+expr+")":answer.slice(2);
      start=end=str.length;
    }
    const next=str.slice(0,start)+(del?"":key)+str.slice(end);
    if(next.length>240){fail("算式最多 240 个字符");return}
    edit(next);
    const caret=start+(del?0:1);
    requestAnimationFrame(()=>input.current?.setSelectionRange(caret,caret));
  }
  return <div className="db-pocket db-pocket-calc" data-pocket="calc" data-canvas-scroll="">
    <div className="db-pocket-machine">
      <input ref={input} aria-label="四则算式" inputMode="text" spellCheck={false}
        maxLength={240} value={expr} placeholder="输入算式" onChange={e=>edit(e.target.value)}
        onKeyDown={e=>{if(!e.nativeEvent.isComposing&&(e.key==="Enter"||e.key==="=")){e.preventDefault();compute()}}}/>
      <output aria-live="polite" data-error={!!error}>{error||answer||"按回车或点等号计算"}</output>
      <div className="db-pocket-keys">
        {keys.map(key=><button type="button" key={key} onMouseDown={e=>e.preventDefault()}
          className={key==="="?"db-pocket-main":/^\d|\.$/.test(key)?"":"db-pocket-op"}
          onClick={()=>press(key)}>{key}</button>)}
      </div>
      {!!history.length&&<details className="db-pocket-history">
        <summary>最近计算 · {history.length}</summary>
        {history.map(item=><button type="button" key={item.text} onClick={()=>{edit(item.text);input.current?.focus()}}>
          <span>{item.text}</span><strong>{item.value}</strong>
        </button>)}
        <button type="button" onClick={()=>store([])}>清空记录</button>
      </details>}
    </div>
  </div>;
}

export function PocketTools({kind,board}:Props) {
  const {profileEpoch, privacyMode} = useProfileAccess();
  const key = [profileEpoch, privacyMode, kind, board].join(":");
  return kind === "calc" ? <Calculator key={key}/> : <Editor kind={kind} board={board} key={key}/>;
}
