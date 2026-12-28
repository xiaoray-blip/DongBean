"use strict";
// Trusted-host grants only. Never resolve an executable via PATH, a file
// association, a registry handler, or a caller-supplied command line.
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const cp=require("node:child_process"),{crc32}=require("node:zlib");
const {createHash}=require("node:crypto");
const {directory}=require("./vaultV3.cjs");
const {digest}=require("./handoffV3.cjs");

const MiB=1024**2,limit=7*MiB;
const specs={
  syntax:{
    application:"Node.js 24.14.0 x64",install:"nodejs",binary:"node.exe",output:"syntax.txt",
    pins:{"node.exe":"63c259c81e5d472b5f11c8d506070130cb04a1ecf84b80377a34ed6ec9048088"}
  },
  archive:{
    application:"7-Zip 26.00 x64",install:"7-Zip",binary:"7z.exe",output:"bundle.zip",
    pins:{
      "7z.exe":"4a41aa37786c7eae7451e81c2c97458d5d1ae5a3a8154637a0d5f77adc05e619",
      "7z.dll":"bbd705e3b58ca7677c1e9e67473f166a6712da034dcb567d571fbb67507a443f"
    }
  },
  diff:{
    application:"Git for Windows 2.53.0.windows.1 x64",install:"Git/mingw64/bin",binary:"git.exe",output:"changes.txt",
    // Invoke the built-in directly, not the cmd/git.exe launcher. This
    // installation hard-links git.exe to its own built-ins.
    pins:{
      "git.exe":"d09a1324132aa9da4b4c2b14242dcac893539a735fab288136b101156434a55a",
      "libiconv-2.dll":"ff31fa811f9c07cc7fdaa68c9e8bca3a7b4fdf6e0a079a58175ea58ba139c7ae",
      "libintl-8.dll":"0537c3dd2378218508ebe3cc416d72a99ee2d24ae1c5525e23458f32544ef861",
      "libpcre2-8-0.dll":"c135a87ed0f11eae8ffc4cb469671ff0b3f5d71fab5fb024e9b1e7241ca25b52",
      "libwinpthread-1.dll":"d66b00e4a4385344bf2be54b03446ea19ced654c78a18a024a0b43971d68459b",
      "zlib1.dll":"cb7ab3788d10940df874acd97b1821bbb5ee4a91f3eec11982bb5bf7a3c96443"
    }
  }
};
function ensure(ok,msg){if(!ok)throw Error(msg)}
function identity(stat){return [stat.dev,stat.ino,stat.birthtimeNs].join("/")}
function read(file,max,installed=false){
  const info=fs.lstatSync(file,{bigint:true});
  const same=s=>s.isFile()&&(installed||s.nlink===1n)&&s.size===info.size&&s.mtimeNs===info.mtimeNs&&identity(s)===identity(info);
  const invalid="本机文件校验失败。";
  ensure(same(info)&&info.size>0n&&info.size<=max&&!path.relative(file,fs.realpathSync.native(file)),invalid);
  const fd=fs.openSync(file,"r");
  try{
    const size=Number(info.size),hash=installed?createHash("sha256"):null;
    const bytes=Buffer.alloc(installed?Math.min(size,256*1024):size);
    ensure(same(fs.fstatSync(fd,{bigint:true})),invalid);
    for(let offset=0;offset<size;){
      const n=fs.readSync(fd,bytes,installed?0:offset,Math.min(bytes.length,size-offset),offset);
      ensure(n>0,invalid);
      hash?.update(bytes.subarray(0,n));
      offset+=n;
    }
    ensure(same(fs.fstatSync(fd,{bigint:true}))&&same(fs.lstatSync(file,{bigint:true})),invalid);
    return installed?hash.digest("hex"):bytes;
  }finally{fs.closeSync(fd)}
}
function locate(action){
  const {application,install,binary,output,pins}=specs[action];
  const description={action,application,binary,output};
  if(process.platform==="win32")for(const drive of ["C:","D:"]){
    try{
      const root=directory(path.join(drive+"/Program Files",install));
      if(action==="archive"&&["Codecs","Formats"].some(n=>fs.lstatSync(path.join(root,n),{throwIfNoEntry:false})))continue;
      if(!Object.entries(pins).every(([name,hash])=>read(path.join(root,name),100*MiB,true)===hash))continue;
      const exe=path.join(root,binary),fingerprint=digest(JSON.stringify([action,exe,pins]));
      return {...description,available:true,binary:exe,fingerprint};
    }catch{/* A missing, linked, inaccessible or changed installation is not usable. */}
  }
  return {...description,available:false,fingerprint:""};
}

const textTypes=["txt","md","csv","json","tsv","js","mjs","ts","py","v","sv","ris","bib","ics"];
const binaryTypes=["xlsx","docx","pptx","pdf","png","wav","mp4"];
function inputsFor(action,inputs){
  const diff=action==="diff",syntax=action==="syntax",max=action==="archive"?limit:256*1024;
  ensure(Array.isArray(inputs)&&(syntax?inputs.length===1:diff?inputs.length===2:inputs.length>=1&&inputs.length<=12),
    "语法检查需要一份 JS 源码，比较需要两份文本，打包允许 1 至 12 份文档。");
  let total=0;
  return Array.from(inputs,(item,i)=>{
    ensure(item&&Object.keys(item).every(k=>["name","base64","hash"].includes(k)),"只允许名称和已授权内容。");
    const {name,base64,hash}=item;
    ensure(typeof name==="string"&&name.length<=120&&/^[\p{L}\p{N}_][\p{L}\p{N}_. ()（）+-]*\.[a-zA-Z0-9]+$/u.test(name)&&
      !/^(?:con|prn|aux|nul|com\d|lpt\d)\.|secret|password|credential|私钥|口令|密码/i.test(name),"无效的材料标记。");
    const ext=name.split(".").at(-1).toLowerCase();
    ensure(syntax?["js","mjs"].includes(ext):textTypes.includes(ext)||!diff&&binaryTypes.includes(ext),"不支持这种操作或文档类型。");
    ensure(typeof base64==="string"&&base64.length<=Math.ceil(max/3)*4,"材料过大或缺少内容。");
    const bytes=Buffer.from(base64,"base64");
    total+=bytes.length;
    ensure(bytes.length&&bytes.length<=max&&total<=limit&&bytes.toString("base64")===base64,"材料为空、过大或编码无效。");
    const actual=digest(bytes);
    ensure(hash===undefined||hash===actual,"材料指纹不符。");
    if(textTypes.includes(ext)){
      let plain;
      try{plain=new TextDecoder("utf-8",{fatal:true}).decode(bytes)}catch{throw Error("请使用 UTF-8 文本。")}
      ensure(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(plain),"文本含无效控制字符。");
    }
    const safeExt=["js","mjs","ts","py","v","sv"].includes(ext)?"txt":ext;
    const file=syntax?"[stdin]":diff?["before.txt","after.txt"][i]:String(i+1).padStart(2,"0")+"."+safeExt;
    return {bytes,info:Object.freeze({name,file,bytes:bytes.length,hash:actual})};
  });
}

function stage(){
  const tmp=os.tmpdir();
  ensure(/^[a-z]:[\\/]/i.test(tmp),"需要本机临时目录。");
  const base=directory(fs.realpathSync.native(tmp));
  const dir=fs.mkdtempSync(path.join(base,"dongbean-program-"));
  const id=identity(fs.lstatSync(directory(dir),{bigint:true}));
  const written=new Map();
  function check(){
    ensure(path.dirname(dir)===base&&/^dongbean-program-[a-z0-9_-]{6}$/i.test(path.basename(dir))&&
      identity(fs.lstatSync(directory(dir),{bigint:true}))===id,"临时目录已改变。");
  }
  function write(name,bytes){
    check();
    const fd=fs.openSync(path.join(dir,name),"wx",0o600);
    try{
      written.set(name,identity(fs.fstatSync(fd,{bigint:true})));
      fs.writeFileSync(fd,bytes);
      fs.futimesSync(fd,946684800,946684800);
    }finally{fs.closeSync(fd)}
  }
  function verify(archive){
    check();
    const expected=[...written.keys(),...(archive?["bundle.zip"]:[])];
    const entries=fs.readdirSync(dir);
    ensure(entries.length===expected.length&&entries.every(n=>expected.includes(n)),"临时文件清单已改变。");
    for(const name of entries){
      const s=fs.lstatSync(path.join(dir,name),{bigint:true});
      ensure(s.isFile()&&s.nlink===1n&&(!written.has(name)||written.get(name)===identity(s)),"临时文件已改变。");
    }
  }
  function close(){
    // Only unlink this job's known regular files. No recursive removal.
    for(const name of [...written.keys(),"bundle.zip"]){
      check();
      const file=path.join(dir,name),s=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
      if(s?.isFile()&&s.nlink===1n&&(!written.has(name)||written.get(name)===identity(s)))fs.unlinkSync(file);
    }
    check();fs.rmdirSync(dir);
  }
  return {dir,write,verify,close};
}

function invoke(plan,work,args,signal,archive=false,input=null){
  signal.throwIfAborted();
  work.verify(archive);
  const {action,binary,fingerprint}=plan;
  if(work.recheck)work.recheck();
  else ensure(locate(action).fingerprint===fingerprint,"本机程序版本或授权已改变，请重新检查。");
  const cwd=work.dir;
  // Suppress all ambient Git configuration, credential helpers, repository
  // discovery above the temporary folder, and user-provided interpreter flags.
  const env={SystemRoot:"C:\\Windows",WINDIR:"C:\\Windows",PATH:"C:\\Windows\\System32",
    TMP:cwd,TEMP:cwd,HOME:cwd,USERPROFILE:cwd,XDG_CONFIG_HOME:cwd,
    GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"NUL",GIT_CONFIG_COUNT:"0",GIT_ATTR_NOSYSTEM:"1",
    GIT_CEILING_DIRECTORIES:path.dirname(cwd),GIT_ALLOW_PROTOCOL:"",GIT_TERMINAL_PROMPT:"0",GIT_OPTIONAL_LOCKS:"0"};
  return new Promise((resolve,reject)=>{
    const child=cp.spawn(binary,args,{cwd,env,shell:false,windowsHide:true,stdio:[input?"pipe":"ignore","pipe","pipe"]});
    const chunks=[],errors=[];
    let failure="",size=0;
    function fail(reason){if(!failure){failure=reason;child.kill()}}
    const aborted=()=>fail("已停止本机操作。"),failed=()=>fail("无法运行已授权的本机程序。");
    const deadline=setTimeout(()=>fail("本机操作超时。"),12000);
    signal.addEventListener("abort",aborted,{once:true});
    if(signal.aborted)aborted();
    child.once("error",failed);
    for(const stream of [child.stdout,child.stderr]){
      stream.once("error",failed);
      stream.on("data",chunk=>{
        size+=chunk.length;
        if(size>(action==="archive"?65536:MiB))fail("程序输出过大。");
        else if(stream===child.stdout)chunks.push(chunk);
        else if(action==="syntax")errors.push(chunk);
      });
    }
    child.once("close",code=>{
      clearTimeout(deadline);signal.removeEventListener("abort",aborted);
      if(failure||code!==0&&!(action!=="archive"&&code===1))reject(Error(failure||"本机程序未能完成操作。"));
      else resolve({code,body:Buffer.concat(chunks),diagnostic:Buffer.concat(errors).toString("utf8")});
    });
    if(input){child.stdin.once("error",failed);child.stdin.end(input)}
  });
}

async function archiveFiles(plan,files,work,signal){
  const manifest=Buffer.from(JSON.stringify({version:1,files:plan.inputs},null,2)+"\n");
  work.write("manifest.json",manifest);
  const expected=new Map([...files.map(f=>[f.info.file,f.bytes]),["manifest.json",manifest]]);
  const flags=["-tzip","-bsp0","-mmt=1","-sccUTF-8"];
  await invoke(plan,work,["a",...flags,"-sse","-mx=5","-mtc=off","-mta=off","-mtm=off","--","bundle.zip",...expected.keys()],signal);
  work.verify(true);
  const filename=path.join(work.dir,"bundle.zip"),bytes=read(filename,8*MiB);
  await invoke(plan,work,["t",...flags,"--","bundle.zip"],signal,true);
  const {body}=await invoke(plan,work,["l","-ba","-slt","-sccUTF-8","-tzip","--","bundle.zip"],signal,true);
  for(const record of body.toString("utf8").trim().split(/\r?\n\r?\n/)){
    const value=k=>record.split(/\r?\n/).find(line=>line.startsWith(k+" = "))?.slice(k.length+3);
    const name=value("Path"),entry=expected.get(name);
    ensure(entry&&value("Size")===String(entry.length)&&value("CRC")===crc32(entry).toString(16).toUpperCase().padStart(8,"0"),"压缩清单与原始材料不一致。");
    expected.delete(name);
  }
  work.verify(true);
  ensure(!expected.size&&bytes.equals(read(filename,8*MiB)),"压缩结果已改变。");
  return {name:plan.output,format:"zip",base64:bytes.toString("base64"),
    text:"7-Zip 已打包并校验 "+files.length+" 份材料，原名与指纹见 manifest.json。"};
}

async function diffFiles(plan,work,signal){
  const {code,body}=await invoke(plan,work,["--no-pager","--no-optional-locks","--literal-pathspecs",
    "-c","core.autocrlf=false","-c","core.fsmonitor=false","-c","core.attributesFile=NUL",
    "diff","--no-index","--text","--no-color","--no-ext-diff","--no-textconv","--no-renames",
    "--unified=3","--","before.txt","after.txt"],signal);
  work.verify(false);
  ensure(code===0?!body.length:body.toString("utf8",0,10)==="diff --git","未获得有效比较结果。");
  const bytes=code===0?Buffer.from("两份文本相同。\n"):body;
  return {name:plan.output,format:"txt",base64:bytes.toString("base64"),text:bytes.toString("utf8").slice(0,16000),changed:code===1};
}

async function checkSyntax(plan,files,work,signal){
  // Node parses, but never evaluates or resolves imports. Input stays in the
  // pipe. A parser error can echo the source, so only return a line number.
  const {code,body,diagnostic}=await invoke(plan,work,["--check","--input-type=module"],signal,false,files[0].bytes);
  work.verify(false);
  const line=Number(diagnostic.match(/^\[stdin\]:(\d+)/)?.[1]);
  ensure(!body.length&&(code===0||line>0&&line<=256*1024+1&&/\nSyntaxError: /.test(diagnostic)),"未获得有效的语法检查结果。");
  const text=code===0?"JavaScript 模块语法检查通过，未执行代码。":"JavaScript 模块第 "+line+" 行附近有语法错误，未执行代码。";
  return {name:plan.output,format:"txt",valid:code===0,text,base64:Buffer.from(text+"\n").toString("base64")};
}

function createPrograms(grants=[],portable){
  ensure(Array.isArray(grants)&&grants.length<=Object.keys(specs).length&&new Set(grants).size===grants.length&&
    Array.from(grants).every(key=>typeof key==="string"&&Object.hasOwn(specs,key)),"只能由宿主启用既有程序动作。");
  const enabled=[...grants],pending=new WeakMap();
  if(portable!==undefined)require("./portableV6.cjs").checkPortable(portable);
  const locateFor=action=>portable?.resolve(action)??locate(action);
  const describe=action=>enabled.filter(key=>action===undefined||key===action).map(locateFor);
  function plan(action,inputs){
    ensure(enabled.includes(action),"未授权此本机操作。");
    const files=inputsFor(action,inputs),app=locateFor(action);
    ensure(app.available,"未检测到受信任的本机程序版本。");
    const proposal=Object.freeze({...app,inputs:Object.freeze(files.map(f=>f.info)),until:Date.now()+600000,
      notice:action==="syntax"?"仅通过管道检查一份 JS 模块的语法，不执行代码，不保存源码。":
        action==="archive"?"创建并校验普通 ZIP，包含文件原名。请妥善保管，压缩不会移除敏感内容。":
        "仅在独立临时目录比较两份文本，保留变化处附近的上下文。"});
    pending.set(proposal,files);
    return proposal;
  }
  async function run(proposal,signal=new AbortController().signal){
    const files=pending.get(proposal);
    pending.delete(proposal);
    ensure(files&&proposal.until>Date.now(),"本机提议无效或已经使用。");
    signal.throwIfAborted();
    const perform=async(execution,recheck)=>{
      signal.throwIfAborted();
      const work=stage();
      work.recheck=recheck;
      try{
        const {action}=execution;
        if(action!=="syntax")for(const {info,bytes} of files)work.write(info.file,bytes);
        const result=action==="syntax"?await checkSyntax(execution,files,work,signal):
          action==="archive"?await archiveFiles(execution,files,work,signal):await diffFiles(execution,work,signal);
        signal.throwIfAborted();
        return result;
      }finally{work.close()}
    };
    return portable?portable.run(proposal,api,signal,perform):perform(proposal);
  }
  const api={describe,plan,run};
  return api;
}
module.exports={createPrograms};
