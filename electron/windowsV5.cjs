"use strict";
const crypto=require("node:crypto"),fs=require("node:fs"),path=require("node:path");
const {spawn}=require("node:child_process");
const supported=Object.freeze(["read","write","invoke","toggle","select","readPage","readSelection","readState",
  "scrollUp","scrollDown","scrollLeft","scrollRight","expand","collapse",
  "setRange","scrollVertical","scrollHorizontal","selectText","readMatches","readGrid","readVisible","readSelected",
  "readValue","readOptions","chooseOption","checkOn","checkOff","addSelection","removeSelection",
  "maximize","restore","layoutLeft","layoutRight","layoutCenter"]);
const types=["Edit","Document","Text","List","DataGrid","Table","Tree","Group","Pane","Custom","Slider",
  "ProgressBar","Spinner","Button","CheckBox","RadioButton","ListItem","TabItem","TreeItem","DataItem","ComboBox","Window"];
const integer=(v,lo,hi)=>Number.isInteger(v)&&v>=lo&&v<=hi;
const literal=v=>typeof v==="string"&&v.length<=128&&v.trim().length>0&&v.isWellFormed()&&!/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(v);
const failed={
  window:"窗口或进程身份已变化，请重新选择。",
  control:"控件已变化或不支持此项操作，请重新检查。",
  changed:"目标状态已变化，原预览已失效。",
  size:"控件内容超过安全上限。",
  page:"页码不存在或文档已变化，请重新选择页码。",
  range:"目标数值超出此控件的可写范围。",
  grid:"只能读取所选表格中可见、可核对的普通单元格。",
  option:"请先展开选项，确认要选择的项可见、唯一且可操作。",
  layout:"窗口不支持或无法完成本次布局操作，请重新检查窗口。",
  match:"未找到指定文字或无法明确定位。",
  selection:"请在目标文档内选择一段非空文字。",
  edge:"已到滚动边界，未执行动作。",
  verify:"操作结果未通过回读，请在应用中检查，不要自动重试。",
  provider:"应用未响应或不提供可用的辅助功能。"
};
function ensure(ok,message="桌面请求无效。"){if(!ok)throw Error(message)}
function exact(obj,keys){
  ensure(obj&&typeof obj==="object"&&!Array.isArray(obj)&&Object.keys(obj).every(key=>keys.includes(key)));
}
function checked(file,limit){
  const st=fs.lstatSync(file);
  ensure(st.isFile()&&st.nlink===1&&st.size>0&&st.size<=limit&&!path.relative(file,fs.realpathSync.native(file)));
  return fs.readFileSync(file);
}
function helper(){
  ensure(process.platform==="win32","此功能需要 Windows 桌面。");
  try{
    const root=fs.realpathSync.native(__dirname);
    ensure(/^[A-Za-z]:[\\/]/.test(root)&&fs.lstatSync(__dirname).isDirectory());
    const exe=path.join(root,"windowsV5.exe");
    const digest=crypto.createHash("sha256").update(checked(exe,256*1024)).digest("hex");
    ensure(digest===checked(path.join(root,"windowsV5.sha256"),128).toString("ascii").trim());
    ensure(!fs.existsSync(exe+".config")&&!fs.existsSync(exe+".local"));
    return exe;
  }catch{throw Error("桌面辅助程序校验失败，请重新构建引擎。")}
}
// One Windows UI Automation request per helper. A timeout or cancellation cannot
// undo an action already delivered to the application. Never retry it implicitly.
const helperTimeout=12000,dispatchMargin=1000;
function request(data,signal,deadline=Infinity){
  return new Promise((resolve,reject)=>{
    ensure(!signal.aborted,"桌面操作已取消。");
    const root="C:\\Windows",exe=helper();
    // Identity checks and process startup can take time. Reserve the whole
    // execution window before spawn and again before sending the operation.
    const inTime=()=>deadline-Date.now()>helperTimeout+dispatchMargin;
    const expired="窗口授权或本步预览即将到期，请重新授权或预览。";
    ensure(inTime(),expired);
    const child=spawn(exe,[],{
      windowsHide:true,shell:false,cwd:path.join(root,"System32"),signal,
      env:{SystemRoot:root,WINDIR:root,PATH:path.join(root,"System32")},
      stdio:["pipe","pipe","ignore"]
    });
    const chunks=[];
    let size=0,over=false;
    const timer=setTimeout(()=>{over=true;child.kill()},helperTimeout);
    child.stdin.on("error",()=>{ /* Report through the exit handler. */ });
    child.stdout.on("data",chunk=>{
      size+=chunk.length;
      if(size<=256*1024)chunks.push(chunk);
      else {over=true;child.kill()}
    });
    child.once("error",()=>{
      clearTimeout(timer);
      reject(Error(signal.aborted?"桌面操作取消，请在应用中核对结果。":"无法启动桌面辅助程序。"));
    });
    child.once("close",code=>{
      clearTimeout(timer);
      try{
        ensure(!over&&!signal.aborted&&code===0,"桌面操作中断或超时，请在应用中检查。");
        let response;
        try{response=JSON.parse(Buffer.concat(chunks).toString("utf8"))}catch{throw Error(failed.provider)}
        ensure(response?.ok===true,Object.hasOwn(failed,response?.error)?failed[response.error]:failed.provider);
        resolve(response.value);
      }catch(error){reject(error)}
    });
    const message=JSON.stringify(data)+"\n";
    if(!inTime()||signal.aborted){
      reject(Error(signal.aborted?"桌面操作已取消。":expired));
      child.stdin.end();child.kill();return;
    }
    child.stdin.end(message);
  });
}
const randomId=()=>crypto.randomBytes(16).toString("hex");
const isHash=id=>typeof id==="string"&&/^[0-9a-f]{64}$/.test(id);
function describe({id,app,pid,title}){return {id,app,pid,title}}
function bind({pid,hwnd,identity}){return {pid,hwnd,identity}}
function requireActions(actions){
  ensure(Array.isArray(actions)&&actions.length>0&&actions.length<=supported.length&&
    Array.from(actions).every(a=>supported.includes(a))&&actions.length===new Set(actions).size,"请指定允许的桌面操作。");
  return [...actions];
}
// No host paths, executable names, numeric coordinates or provider IDs.
// Check action-specific parameters before the helper sees the request.
function parameters(input){
  const {action,text,page,value,query,grid}=input;
  const args={};
  if(action==="write"){
    ensure(typeof text==="string"&&text.length<=4000&&text.isWellFormed()&&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\p{Cf}]/u.test(text),"不支持该文本或长度超过 4000。");
    args.text=text;
  }else if(action==="readPage"){
    ensure(integer(page,0,63),failed.page);
    args.page=page;
  }else if(action==="selectText"||action==="readMatches"||action==="chooseOption"){
    ensure(literal(query),"请给出 1 至 128 字的单行文字。");
    args.query=query;
  }else if(action==="readGrid"){
    exact(grid,["row","column","rows","columns"]);
    const {row,column,rows,columns}=grid;
    ensure(integer(rows,1,8)&&integer(columns,1,8)&&integer(row,0,10000-rows)&&integer(column,0,10000-columns),failed.grid);
    args.grid=Object.freeze({row,column,rows,columns});
  }else if(["setRange","scrollVertical","scrollHorizontal"].includes(action)){
    ensure(Number.isFinite(value)&&(action==="setRange"?Math.abs(value)<=Number.MAX_SAFE_INTEGER:value>=0&&value<=100),failed.range);
    args.value=value;
  }
  exact(input,["window","control","action",...Object.keys(args)]);
  return args;
}
function stateOf(state){
  ensure(state&&typeof state==="object"&&!Array.isArray(state)&&Object.keys(state).length,failed.provider);
  for(const [k,v] of Object.entries(state)){
    if(k==="selected")ensure(typeof v==="boolean",failed.provider);
    else if(k==="toggle")ensure(["On","Off","Indeterminate"].includes(v),failed.provider);
    else if(k==="expansion")ensure(["Collapsed","Expanded","PartiallyExpanded","LeafNode"].includes(v),failed.provider);
    else if(k==="rows"||k==="columns")ensure(integer(v,0,2147483647),failed.provider);
    else if(["vertical","horizontal","verticalView","horizontalView"].includes(k))
      ensure(Number.isFinite(v)&&v>=0&&v<=100,failed.provider);
    else ensure(["minimum","maximum","value"].includes(k)&&Number.isFinite(v),failed.provider);
  }
  for(const axis of ["vertical","horizontal"])
    ensure(Object.hasOwn(state,axis)===Object.hasOwn(state,axis+"View"),failed.provider);
  ensure(Object.hasOwn(state,"rows")===Object.hasOwn(state,"columns"),failed.provider);
  if(["minimum","maximum","value"].some(k=>Object.hasOwn(state,k)))
    ensure(state.minimum<=state.value&&state.value<=state.maximum,failed.provider);
  return state;
}
function resultOf(action,{page,grid,query},result){
  if(action==="readState")return {state:stateOf(result?.state)};
  if(["read","readPage","readSelection","readMatches","readVisible","readSelected","readGrid","readValue","readOptions"].includes(action)){
    const text=result?.text;
    ensure(typeof text==="string"&&text.length<=4000&&text.isWellFormed()&&!text.includes("\0"),failed.provider);
    if(action==="readPage"){
      ensure(result.page===page&&typeof result.more==="boolean"&&(!result.more||page<63),failed.provider);
      return {text,page,more:result.more};
    }
    ensure(action!=="readSelection"||text.length>0,failed.selection);
    if(action==="readGrid")ensure(text.split("\n").length===grid.rows&&text.split("\n").every(r=>{
      const cells=r.split("\t");
      return cells.length===grid.columns&&cells.every(v=>v.length<=512&&!/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(v));
    }),failed.grid);
    if(action==="readMatches")ensure(!text.includes("\r")&&text.split("\n").every(line=>line.includes(query)),failed.provider);
    if(action==="readSelected"||action==="readVisible"||action==="readOptions")
      ensure(text.length&&text.split("\n").every(v=>v.length<=80&&literal(v)),failed.provider);
    return {text};
  }
  ensure(result?.done===true,failed.provider);
  return {};
}
// A host may only use opaque IDs previously returned by this specific session.
// Raw handles, process paths, state fingerprints and stamp challenges stay private.
function createWindows({isOpenGui}={}){
  const grants=new Map(),listed=new Map();
  // Only the local launcher can vouch for this exact live process and
  // accepted binary. Never take this flag, PID or key from an action.
  const liveForm=g=>g.row.app==="program.exe"&&typeof isOpenGui==="function"&&isOpenGui(g.row.pid,g.programKey)===true;
  let closed=false,epoch=new AbortController();
  function active(){ensure(!closed,"桌面连接已关闭。")}
  function authorized(id){
    active();
    const grant=grants.get(id);
    ensure(grant&&Date.now()<grant.until,"请先授权此窗口。");
    return grant;
  }
  const signalFor=(grant,signal)=>AbortSignal.any([epoch.signal,...(grant?[grant.stop.signal]:[]),...(signal?[signal]:[])]);
  function revoke(id){
    if(id===undefined){
      epoch.abort();epoch=new AbortController();
      for(const grant of grants.values())grant.stop.abort();
      grants.clear();listed.clear();
    }else{
      grants.get(id)?.stop.abort();
      grants.delete(id);listed.delete(id);
    }
  }
  async function list(filter={},signal){
    active();exact(filter,["pid"]);
    const pid=filter.pid;
    ensure(!Object.hasOwn(filter,"pid")||Number.isInteger(pid)&&pid>0&&pid<=2147483647);
    const binding=signalFor(null,signal);
    const rows=await request({op:"list",pid:pid||0},binding);
    ensure(!binding.aborted&&Array.isArray(rows)&&rows.length<=60);
    const items=rows.map(row=>{
      ensure(isHash(row.identity)&&Number.isInteger(row.pid)&&(!pid||row.pid===pid)&&Number.isSafeInteger(row.hwnd));
      const id=randomId();
      listed.set(id,{...row,id,until:Date.now()+120000});
      return describe({...row,id});
    });
    for(const [id,row] of listed)if(row.until<Date.now()||listed.size>120)listed.delete(id);
    return items;
  }
  async function grant(id,actions,signal){
    active();
    const row=listed.get(id),allowed=requireActions(actions);
    ensure(row&&row.until>=Date.now(),"请重新选择窗口。");
    const binding=signalFor(null,signal);
    const match=await request({op:"grant",...bind(row)},binding);
    for(const [key,prior] of grants)if(prior.until<=Date.now())revoke(key);
    ensure(isHash(match?.programKey)&&!binding.aborted&&listed.get(id)===row&&row.until>=Date.now()&&grants.size<16,"授权已失效或窗口数量过多。");
    listed.delete(id);
    // A second selection of the same native window replaces its old permission.
    for(const [other,g] of grants)if(g.row.hwnd===row.hwnd)revoke(other);
    grants.set(id,{row,allowed,programKey:match.programKey,controls:new Map(),stop:new AbortController(),until:Date.now()+900000});
    return {...describe(row),actions:[...allowed],programKey:match.programKey};
  }
  async function inspect(id,signal,filter={}){
    const grant=authorized(id),binding=signalFor(grant,signal);
    exact(filter,["query","type","action","page"]);
    const {query,type,action,page=0}=filter;
    ensure(integer(page,0,9)&&(query===undefined||literal(query))&&(type===undefined||types.includes(type))&&
      (action===undefined||grant.allowed.includes(action)),"请核对窗口页码、筛选条件和动作授权。");
    const result=await request({op:"inspect",...bind(grant.row),openGui:liveForm(grant),allowed:grant.allowed,query,type,action,page},binding);
    ensure(!binding.aborted&&authorized(id)===grant&&Array.isArray(result?.controls)&&result.controls.length<=80&&
      result.page===page&&typeof result.more==="boolean"&&typeof result.truncated==="boolean"&&
      (!result.more||page<9&&result.controls.length===80),failed.provider);
    const controls=new Map();
    for(const {id,name,type:kind,actions} of result.controls){
      ensure(isHash(id)&&literal(name)&&types.includes(kind)&&(!type||type===kind)&&!controls.has(id));
      const allowed=requireActions(actions).filter(a=>grant.allowed.includes(a));
      ensure(!action||allowed.includes(action),failed.provider);
      if(allowed.length)controls.set(id,{id,name,type:kind,actions:allowed});
    }
    grant.controls=controls;
    return {...describe(grant.row),actions:[...grant.allowed],controls:structuredClone([...controls.values()]),
      page,more:result.more,truncated:result.truncated};
  }
  async function prepare(input,signal){
    const {window,control,action}=input;
    const grant=authorized(window),binding=signalFor(grant,signal),target=grant.controls.get(control);
    ensure(target?.actions.includes(action)&&grant.allowed.includes(action),"控件或操作未经授权。");
    const params=parameters(input);
    const args={...bind(grant.row),openGui:liveForm(grant),action,control,salt:randomId(),...params};
    const {stamp}=await request({op:"prepare",...args},binding);
    ensure(isHash(stamp)&&!binding.aborted&&grant.controls.get(control)===target,"桌面预览已失效。");
    const {app,pid,title}=grant.row;
    const preview={app,pid,title,control,name:target.name,type:target.type,action,...params};
    let used=false;
    const until=Date.now()+120000;
    async function run(signal){
      ensure(!used,"桌面提议已使用。");
      used=true;
      ensure(!binding.aborted&&authorized(window)===grant&&grant.controls.get(control)===target&&Date.now()<=until,
        "桌面授权或预览已失效。");
      const execution=signal?AbortSignal.any([signal,binding]):binding;
      ensure(!grant.running,"请等待此窗口上一次操作结束。");
      ensure(!args.openGui||liveForm(grant),failed.window);
      grant.running=true;
      try{
        const result=await request({op:"run",...args,stamp},execution,Math.min(grant.until,until));
        ensure(!execution.aborted,failed.provider);
        ensure(authorized(window)===grant,"窗口授权已过期。");
        // Bounds participate in every approval. Require a new inspection
        // after moving or maximizing instead of acting on stale targets.
        if(target.type==="Window")grant.controls.clear();
        return {app,pid,action,...resultOf(action,params,result)};
      }finally{grant.running=false}
    }
    return {preview:Object.freeze(preview),run};
  }
  return {list,grant,inspect,prepare,revoke,close(){closed=true;revoke()}};
}
module.exports={createWindows,supported};
