"use strict";
// The main frame supplies two scalars, never an executable, path, URL, shell command or arguments.
const fs=require("node:fs/promises");
const {constants}=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const cp=require("node:child_process");
const {createReader}=require("./projectRead.cjs");
const clean=s=>s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ").trim().slice(0,140);
const same=(a,b)=>path.relative(a,b)==="";
const identical=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.mtimeNs===b.mtimeNs&&a.size===b.size;
function local(file){
  return typeof file==="string"&&path.isAbsolute(file)&&!/^[/\\]{2}/.test(file)&&
    (process.platform!=="win32"||/^[A-Za-z]:[\\/][^:]*$/.test(file));
}
async function ordinary(file,directory=false){
  if(!local(file))throw Error("请选择本机普通项目目录，不能使用链接。");
  const stat=await fs.lstat(file,{bigint:true});
  if(stat.isSymbolicLink()||!(directory?stat.isDirectory():stat.isFile())||!same(file,await fs.realpath(file)))
    throw Error("链接或特殊文件不可用。");
  return stat;
}
// Only HEAD and index at the top level. Never follow gitdir pointers, nested projects,
// repository config, includes, refs, hooks, text converters or names supplied by the index.
async function metadata(root,name,limit){
  const file=path.join(root,".git",name);
  const before=await ordinary(file);
  if(before.nlink!==1n||before.size>limit||before.size===0n)throw Error("Git 元数据不可用。");
  const fd=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));
  try{
    if(!identical(before,await fd.stat({bigint:true}))||!same(file,await fs.realpath(file)))throw Error();
    const data=Buffer.alloc(Number(before.size));
    let pos=0;
    while(pos<data.length){
      const {bytesRead}=await fd.read(data,pos,data.length-pos,pos);
      if(!bytesRead)throw Error();
      pos+=bytesRead;
    }
    if(!identical(before,await fd.stat({bigint:true})))throw Error();
    return data;
  }finally{await fd.close()}
}
// Conservative metadata comparison for ordinary Git v2/v3 indexes. No repository commands.
function indexInfo(buf){
  const version=buf.readUInt32BE(4),count=buf.readUInt32BE(8);
  if(buf.toString("ascii",0,4)!=="DIRC"||![2,3].includes(version)||count>60000)throw Error();
  let offset=12;
  const entries=new Map();
  for(let i=0;i<count;i++){
    const flags=buf.readUInt16BE(offset+60);
    const start=offset+62+(flags&0x4000?2:0);
    const end=buf.indexOf(0,start);
    if(end<=start||end-start>4096||(flags&0xfff)!==Math.min(end-start,4095))throw Error();
    const name=buf.toString("utf8",start,end);
    if(!name||name.includes("\uFFFD"))throw Error();
    entries.set(name,{seconds:buf.readUInt32BE(offset+8),ns:buf.readUInt32BE(offset+12),
      size:buf.readUInt32BE(offset+36),unmerged:!!(flags&0x3000)});
    offset+=Math.ceil((end-offset+1)/8)*8;
    if(offset>buf.length-20)throw Error();
  }
  // Ignore unknown optional extensions but reject split/sparse or non-standard formats.
  while(offset<buf.length-20){
    if(!/^[A-Z]/.test(buf.toString("ascii",offset,offset+1)))throw Error();
    offset+=8+buf.readUInt32BE(offset+4);
  }
  if(offset!==buf.length-20)throw Error();
  return entries;
}
async function project(dialog,win,alive,signal){
  const chosen=await dialog.showOpenDialog(win,{
    title:"只读检查项目 · 列出源码元数据并检查 Git 分支及索引，不读源码正文",
    properties:["openDirectory","dontAddToRecent","noResolveAliases"]
  });
  if(!alive()||chosen.canceled||chosen.filePaths?.length!==1)return null;
  const root=chosen.filePaths[0];
  if(!local(root)||same(root,path.parse(root).root))throw Error("请选择本机项目子目录。");
  const before=await ordinary(root,true);
  if(!alive())return null;
  const ok=await dialog.showMessageBox(win,{
    type:"question",title:"只读项目概览",message:"仅检查这个目录的项目结构和 Git 索引？",
    detail:root+"\n列出最多 1200 个源码或说明文件的名称、大小等信息，并读取 .git/HEAD 和 .git/index。不会读取源码正文、执行 Git、运行项目或修改文件。",
    buttons:["取消","只读检查"],defaultId:0,cancelId:0,noLink:true
  });
  if(!alive()||ok.response!==1)return null;
  const verify=async()=>{
    const st=await ordinary(root,true);
    if(!alive()||st.ino!==before.ino||st.dev!==before.dev)throw Error("目录已发生变化，请重新选择。");
  };
  await verify();
  const reader=createReader({showOpenDialog:async()=>chosen});
  const summary=await reader.pick(win,undefined,{signal}).finally(()=>reader.reset());
  if(!summary||!alive())return null;
  const {files,label}=summary;
  await verify();
  const groups=new Map(),recent=[];
  let bytes=0,branch="无可用 Git 元数据",index=null;
  try{
    await ordinary(path.join(root,".git"),true);
    const head=(await metadata(root,"HEAD",1024)).toString("utf8").trim();
    if(head.startsWith("ref: refs/heads/"))branch=clean(head.slice(16));
    else if(/^[a-f0-9]{40,64}$/i.test(head))branch="分离 HEAD · "+head.slice(0,10);
    else throw Error();
    index=indexInfo(await metadata(root,"index",8*1024*1024));
  }catch{/* Unreadable Git metadata must not prevent the directory overview. */}
  let changed=0,absent=0;
  const samples=[];
  for(const file of files){
    if(!alive())return null;
    const ext=path.extname(file.name).slice(1).toLowerCase()||"文档";
    groups.set(ext,(groups.get(ext)||0)+1);
    bytes+=file.size;
    // Paths here come exclusively from the local reader, never from Git.
    const filename=path.join(root,file.name);
    const st=await ordinary(filename).catch(()=>null);
    if(!st||st.nlink!==1n||st.size!==BigInt(file.size))throw Error("目录已变化，请重新检查。");
    recent.push({name:file.name,at:Number(st.mtimeNs/1000000n)});
    if(index){
      const entry=index.get(file.name);
      if(!entry)absent++;
      else if(entry.unmerged||entry.size!==file.size||entry.seconds!==Number(st.mtimeNs/1000000000n)||
        entry.ns&&Math.trunc(entry.ns/1000000)!==Number(st.mtimeNs/1000000n%1000n)){
        changed++;if(samples.length<10)samples.push(file.name);
      }
    }
  }
  await verify();
  return {label:clean(label),branch,count:files.length,bytes,at:Date.now(),
    types:[...groups].sort((a,b)=>b[1]-a[1]).slice(0,9),
    recent:recent.sort((a,b)=>b.at-a.at).slice(0,8),
    comparison:index?{changed,absent,samples}:null};
}

function choices(){
  if(process.platform!=="win32")return {};
  const env=process.env;
  const roots=[env.ProgramW6432,env.ProgramFiles,env["ProgramFiles(x86)"]].filter(local);
  const paths=(...suffix)=>[...new Set(roots.flatMap(root=>suffix.map(s=>path.join(root,s))))];
  const system=name=>local(env.SystemRoot)?[path.join(env.SystemRoot,"System32",name)]:[];
  const office=(label,program)=>({label,paths:paths("Microsoft Office/root/Office16/"+program,"Microsoft Office/Office16/"+program),
    detail:"在工作区使用 Office 网页版。"});
  return {
    code:{label:"VS Code",paths:[...paths("Microsoft VS Code/Code.exe"),
      ...(local(env.LOCALAPPDATA)?[path.join(env.LOCALAPPDATA,"Programs/Microsoft VS Code/Code.exe")]:[])],
      detail:"在工作区使用 VS Code 网页版。"},
    word:office("Word","WINWORD.EXE"),excel:office("Excel","EXCEL.EXE"),ppt:office("PowerPoint","POWERPNT.EXE"),
    vmware:{label:"VMware Workstation",paths:paths("VMware/VMware Workstation/vmware.exe"),
      detail:"在工作区查看运行状态。"},
    vms:{label:"运行中的 VMware 虚拟机",paths:paths("VMware/VMware Workstation/vmrun.exe"),
      query:true,args:["-T","ws","list"],detail:"调用本机 vmrun 列出运行中的虚拟机，仅保留数量。"},
    wsl:{label:"WSL 发行版",paths:system("wsl.exe"),query:true,args:["--list","--verbose"],
      detail:"只列出本机发行版及状态，不进入 Linux，不执行命令或脚本。"},
    gpu:{label:"NVIDIA 负载与温度",paths:system("nvidia-smi.exe").concat(paths("NVIDIA Corporation/NVSMI/nvidia-smi.exe")),
      query:true,args:["--query-gpu=utilization.gpu,temperature.gpu,memory.used,memory.total","--format=csv,noheader,nounits"],
      detail:"只读取本次显卡利用率、核心温度和显存占用。"}
  };
}
async function resolveProgram(spec){
  for(const file of spec.paths){
    try{
      const stat=await ordinary(file);
      if(!stat.size)continue;
      return {file,stat};
    }catch{/* Try the next standard installation path. */}
  }
  return null;
}
function cpuTimes(){
  const cpus=os.cpus();
  let total=0,idle=0;
  for(const {times} of cpus){
    total+=Object.values(times).reduce((x,y)=>x+y,0);
    idle+=times.idle;
  }
  return {total,idle,cores:cpus.length};
}
async function monitor(app){
  const before=cpuTimes();
  const [disk,info]=await Promise.all([
    fs.statfs(path.parse(app.getPath("userData")).root).catch(()=>null),
    Promise.resolve().then(()=>app.getGPUInfo("basic")).catch(()=>null),
    new Promise(resolve=>setTimeout(resolve,300))
  ]);
  const after=cpuTimes(),dt=after.total-before.total;
  return {cpu:dt>0?Math.min(100,Math.max(0,Math.round(100*(1-(after.idle-before.idle)/dt)))):null,
    cores:after.cores,ram:{used:os.totalmem()-os.freemem(),total:os.totalmem()},
    disk:disk?.blocks?{used:(disk.blocks-disk.bavail)*disk.bsize,total:disk.blocks*disk.bsize}:null,
    gpus:(info?.gpuDevice||[]).slice(0,8).map(x=>clean(String(x.deviceString||x.vendorString||
      ({4318:"NVIDIA",4098:"AMD",32902:"Intel"})[x.vendorId]||"显示适配器"))),at:Date.now()};
}
function output(op,buf){
  const lines=buf.toString(op==="wsl"&&buf.includes(0)?"utf16le":"utf8").replace(/^\ufeff/,"")
    .split(/\r?\n/).map(clean).filter(Boolean);
  if(op==="vms"){
    const n=/(\d+)\s*$/.exec(lines[0]||"");
    if(n)return "正在运行 · "+n[1]+" 台";
  }else if(op==="wsl"&&lines.length){
    return lines.slice(0,20).join("\n");
  }else if(op==="gpu"&&lines.length){
    return lines.slice(0,8).map((s,i)=>{
      const row=s.split(",").map(x=>x.trim());
      if(row.length!==4||!row.every(v=>/^(?:\d+|\[N\/A\]|N\/A)$/.test(v)))throw Error("显卡信息格式不支持。");
      return "GPU "+i+" · "+row[0]+"% · "+row[1]+" °C · 显存 "+row[2]+" / "+row[3]+" MiB";
    }).join("\n");
  }
  throw Error("本机工具没有返回可用结果。");
}
function childOptions(file){
  // Avoid inheriting model paths, tokens and shell/Node interpreter overrides.
  const env={};
  for(const k of ["SystemRoot","SystemDrive","WINDIR","HOMEDRIVE","HOMEPATH","USERPROFILE","APPDATA","LOCALAPPDATA",
    "TEMP","TMP","PROGRAMDATA","ProgramFiles","ProgramFiles(x86)","CommonProgramFiles","CommonProgramFiles(x86)","USERNAME"]){
    if(process.env[k])env[k]=process.env[k];
  }
  env.PATH=path.join(process.env.SystemRoot||"C:/Windows","System32");
  return {cwd:path.dirname(file),shell:false,windowsHide:true,env};
}
async function run(app,dialog,win,op,spec,alive,signal){
  if(!spec.query) throw Error("该应用请从工作区内的「应用与网页」使用。");
  const program=await resolveProgram(spec);
  if(!program)throw Error("未在标准路径找到该应用，或当前路径不可用。");
  if(!alive())return null;
  const ask=await dialog.showMessageBox(win,{
    type:"question",title:"咚豆 · 本机协作",
    message:"读取一次"+spec.label+"？",
    detail:spec.detail+"\n"+program.file,
    buttons:["取消","读取一次"],defaultId:0,cancelId:0,noLink:true
  });
  if(ask.response!==1||!alive())return null;
  const args=[...spec.args];
  if(!identical(program.stat,await ordinary(program.file)))throw Error("程序已变化，请重新确认。");
  if(!alive())return null;
  const opts=childOptions(program.file);
  const result=await new Promise((resolve,reject)=>{
      cp.execFile(program.file,args,{...opts,timeout:7000,maxBuffer:65536,encoding:"buffer",signal},
        (err,buf)=>err?reject(Error("查询未完成，请检查本机组件是否可用。")):resolve(buf));
    });
    return alive()?output(op,result):null;
}
function install({app,dialog}){
  const specs=choices();
  let busy=false,stop;
  async function call(win,payload,{signal,prompt=show=>show()}={}){
    signal?.throwIfAborted();
    if(!payload||typeof payload!=="object"||Object.keys(payload).length!==2||
      !Object.hasOwn(payload,"op")||!Object.hasOwn(payload,"privateMode")||
      typeof payload.op!=="string"||typeof payload.privateMode!=="boolean")throw Error("无效的本机请求。");
    const {op,privateMode}=payload;
    if(op!=="project"&&op!=="monitor"&&op!=="catalog"&&!Object.hasOwn(specs,op))throw Error("没有此项本机能力。");
    if(busy)throw Error("请等当前本机操作结束。");
    if(!win||win.isDestroyed())throw Error("窗口已关闭。");
    busy=true;
    const controller=new AbortController();
    const wc=win.webContents,frame=wc.mainFrame;
    const cancel=stop=()=>controller.abort();
    signal?.addEventListener("abort",cancel,{once:true});
    const scoped={
      showOpenDialog:(parent,options)=>prompt(()=>dialog.showOpenDialog(parent,options)),
      showMessageBox:(parent,options)=>prompt(()=>dialog.showMessageBox(parent,{...options,signal:controller.signal}))
    };
    const alive=()=>!controller.signal.aborted&&!win.isDestroyed()&&!wc.isDestroyed()&&
      win.isVisible()&&!win.isMinimized()&&wc.mainFrame===frame;
    for(const event of ["hide","minimize","closed"])win.once(event,cancel);
    for(const event of ["did-start-navigation","render-process-gone"])wc.once(event,cancel);
    try{
      if(!alive())return null;
      if(op==="catalog"){
        const all=await Promise.all(Object.entries(specs).map(async([id,s])=>({
          id,label:s.label,detail:s.detail,query:!!s.query,available:!!await resolveProgram(s)
        })));
        return alive()?all:null;
      }
      if(op==="project")return await project(scoped,win,alive,controller.signal);
      if(op==="monitor"){
        const metrics=await monitor(app);
        return alive()?metrics:null;
      }
      if(privateMode)throw Error("隐私模式下不调用外部程序。");
      return await run(app,scoped,win,op,specs[op],alive,controller.signal);
    }catch(e){
      if(controller.signal.aborted)return null;
      if(e?.code)throw Error("无法读取本机信息，请检查目录及应用安装状态。");
      throw e;
    }finally{
      for(const event of ["hide","minimize","closed"])win.removeListener(event,cancel);
      for(const event of ["did-start-navigation","render-process-gone"])wc.removeListener(event,cancel);
      signal?.removeEventListener("abort",cancel);
      busy=false;stop=undefined;
    }
  }
  return {call,stop:()=>stop?.()};
}
module.exports={install};
