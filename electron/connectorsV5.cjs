"use strict";
// Trusted-host only. Pass decoded, normalized data via pipes. No shell, PATH,
// user-controlled filenames, command-line switches, or original documents.
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {spawn}=require("node:child_process");
const {createHash}=require("node:crypto");
const {directory}=require("./vaultV3.cjs");
const {digest}=require("./handoffV3.cjs");
const MiB=1024**2,limit=8*MiB;
const specs={
  sheet:["xlsx","et","表格"],document:["docx","wps","文字"],slides:["pptx","python"],
  chart:["png"],movie:["mp4"],audio:["wav"],waveform:["png"]
};
const connectorActions=Object.freeze(Object.keys(specs));
function ensure(ok,msg){if(!ok)throw Error(msg)}
function createConnectors(grants=[],portable){
  ensure(Array.isArray(grants)&&grants.length<=connectorActions.length&&new Set(grants).size===grants.length&&
    Array.from(grants).every(key=>typeof key==="string"&&connectorActions.includes(key)),"无效的应用动作。");
  const enabled=[...grants],pending=new WeakMap();
  if(portable!==undefined)require("./portableV6.cjs").checkPortable(portable);
  const locateFor=action=>portable?.resolve(action)??locate(action);
  const describe=action=>enabled.filter(k=>action===undefined||k===action).map(locateFor);
  function plan(action,inputs){
    ensure(enabled.includes(action),"未授权此应用操作。");
    const data=prepare(action,inputs);
    const info=locateFor(action);
    ensure(info.available,"本机没有匹配的已核验应用版本。");
    const p=Object.freeze({...info,inputs:Object.freeze([Object.freeze(data.info)]),summary:data.summary,
      notice:action==="slides"?"本机 python-pptx 生成并回读 PPTX，不启动演示软件。":specs[action][1]?"仅向 WPS 新建的空白文档填入数据。WPS 有自己的缓存、最近文档及隐私设置。":
        "只处理规范化的原始像素或音频采样，FFmpeg 禁用文件和网络协议。",
      until:Date.now()+600000});
    pending.set(p,data);
    return p;
  }
  async function run(p,signal=new AbortController().signal){
    const data=pending.get(p);
    pending.delete(p);
    ensure(data&&p.until>Date.now(),"提议无效、已使用或过期。");
    signal.throwIfAborted();
    const perform=async(execution,recheck)=>{
      const app=locateFor(p.action);
      ensure(app.available&&app.fingerprint===p.fingerprint,"应用或工作环境已变化。");
      const bytes=p.action==="slides"?await presentation(execution,data,signal):specs[p.action][1]?await office(execution,data,signal):await render(execution,data,signal,recheck);
      signal.throwIfAborted();
      ensure(bytes.length&&bytes.length<=limit,"结果大小超出限制。");
      return {name:p.output,format:specs[p.action][0],base64:bytes.toString("base64"),text:p.application+" 已生成 "+p.output+"。"+p.summary};
    };
    return portable?portable.run(p,api,signal,perform):perform(p);
  }
  const api={describe,plan,run};
  return api;
}
module.exports={connectorActions,createConnectors,verifiedWorkerSource};

const ffmpeg=path.join(process.env.ProgramFiles||"C:\\Program Files","FFmpeg","bin","ffmpeg.exe"),ps="C:\\Windows\\SysWOW64\\WindowsPowerShell\\v1.0\\powershell.exe";
const pins={
  "ffmpeg.exe":"b6a4d917a444790f4c06ada640c1c0c95aecde2f8953ed8d0dfb19352500bfcd",
  "powershell.exe":"18259795953a4cf4e880e40c8c87927704d89c11299cb5e2a626609febd9e321",
  "etapi.dll":"fefaf873567c21118acfed7af73e6448fb79ca579d21c5632632790e2dede11f",
  "etcore.dll":"c45b1663c16a5031a26580483d015a57958772be7e2dc230d6818562884765b4",
  "etmain.dll":"47214229ae15f7c66296981789d90035b6502a94860788a6d87b914aed3e57b3",
  "kso.dll":"bd03dfab3d733a0e732fbf80e4537be8654ed96d1e80f9585b319ac3a1072072",
  "ksoapi.dll":"ea96fa43ca48ee1572e36f36912ef75f530b9a46bfbafdfd60dcf47946558156",
  "Qt5CoreKso.dll":"b6baa157241b3f9f7e36df96da3bb7d5ccfd1e11ed194971b9e3788f9895eabe",
  "wpsapi.dll":"c793de204264852534bc9ec933aa8e14123927fedb6c8562b4658e8780e68aeb",
  "wpscore.dll":"3158e8f5f8c19a2f908b740529ece56f10aa6a7e3c3da6689a6aab5ec2509501",
  "wpsmain.dll":"c9068bd726757b26a46181396024dc4e4830b4699fc0d2e5afa348da272454cd",
  "et.exe":"6788beec2ce2b7637c5deeb1b76e673a81e2e83d683747cc046baf4f57bfd504",
  "wps.exe":"8c13d8cc21eb838c12ea0692ebda859457675519910aea3599784ef1a36a53e0"
};
const workerFile=path.join(__dirname,"wpsV5.ps1");
function checked(file){
  const stats=fs.lstatSync(file,{bigint:true});
  const same=s=>s.isFile()&&s.ino===stats.ino&&s.dev===stats.dev&&s.size===stats.size&&s.mtimeNs===stats.mtimeNs;
  ensure(same(stats)&&stats.size>0&&stats.size<=128*MiB&&!path.relative(file,fs.realpathSync.native(file)),"需要已核实的本机应用。");
  const fd=fs.openSync(file,"r");
  try{
    const bytes=Buffer.alloc(256*1024),hash=createHash("sha256");
    ensure(same(fs.fstatSync(fd,{bigint:true})),"程序已改变。");
    for(let offset=0;offset<stats.size;){
      const size=fs.readSync(fd,bytes,0,bytes.length,offset);
      ensure(size>0,"无法校验本机应用。");
      hash.update(bytes.subarray(0,size));offset+=size;
    }
    const value=hash.digest("hex");
    ensure(value===pins[path.basename(file)]&&same(fs.fstatSync(fd,{bigint:true}))&&same(fs.lstatSync(file,{bigint:true})),"程序已改变。");
    return value;
  }finally{fs.closeSync(fd)}
}
function locate(action){
  const [format,kind,label]=specs[action];
  const description={action,application:kind?"WPS "+label+" 12.1.0.30321":"FFmpeg n4.3.2-160",
    binary:kind?kind+".exe":"ffmpeg.exe",output:"report."+format};
  if(action==="slides"){description.application="python-pptx 1.0.2 (Python 3.11.9)";description.binary="python.exe"}
  if(process.platform==="win32")try{
    if(action==="slides"){
      if(fs.existsSync(path.join(__dirname,"distribution23.json"))){
        const kit=require("./runtime23.cjs").layout(__dirname,true);
        return {...description,available:true,binary:kit.py,fingerprint:digest(kit.digest+writer)};
      }
      const root=directory(path.join(os.homedir(),"AppData/Local/Programs/Python/Python311"));
      for(const f of ["python311._pth","python._pth","python311.zip","pyvenv.cfg","../pyvenv.cfg",".dongbean-no-cache"]){
        if(fs.lstatSync(path.join(root,f),{throwIfNoEntry:false}))throw Error();
      }
      directory(path.join(root,"Lib/site-packages"));
      const fingerprint=pythonDigest(root);
      if(fingerprint!=="57395b45c3be973a172b820ed8b0e6e5bc9e799b1e158898170fb26403ee1517")throw Error();
      return {...description,available:true,binary:path.join(root,"python.exe"),fingerprint:digest(root+fingerprint+writer)};
    }
    if(!kind){
      const base=directory(path.dirname(ffmpeg));
      // This is a static build. Refuse local DLL side-loading from its folder.
      ensure(!fs.readdirSync(base).some(n=>/\.dll$|^ffmpeg\.exe\.(?:local|manifest)$/i.test(n)),"程序目录已改变。");
      return {...description,available:true,binary:ffmpeg,fingerprint:digest(JSON.stringify([action,ffmpeg,checked(ffmpeg)]))};
    }
    const user=os.userInfo().username;
    ensure(/^[\p{L}\d _.-]{1,60}$/u.test(user)&&!/^[. ]|[. ]$/.test(user),"账户格式不支持。");
    const root=directory(path.join(os.homedir(),"AppData\\Local\\Kingsoft\\WPS Office\\12.1.0.30321\\office6"));
    const files=[...new Set(["wps.exe",kind+".exe",kind+"api.dll",kind+"core.dll",kind+"main.dll","kso.dll","ksoapi.dll","Qt5CoreKso.dll"])];
    const binary=path.join(root,description.binary);
    const proof=[action,root,checked(ps),...files.map(f=>checked(path.join(root,f))),digest(verifiedWorker())];
    return {...description,available:true,binary,fingerprint:digest(JSON.stringify(proof))};
  }catch{/* Missing or changed installation. Never fall back to PATH. */}
  return {...description,available:false,fingerprint:""};
}

const decimal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d{1,3})?%?$/;
const numeric=v=>decimal.test(v)&&Number.isFinite(parseFloat(v))&&Math.abs(parseFloat(v))<=1e12;
function rowsOf(text){
  if(text.trimStart().startsWith("[")){
    const array=JSON.parse(text);
    ensure(Array.isArray(array)&&array.length>0&&array.length<=256,"需要非空数值或表格数组。");
    return array.map(row=>(Array.isArray(row)?row:[row]).map(v=>{
      ensure(typeof v==="string"||typeof v==="number"&&Number.isFinite(v),"JSON 表格只接受文字与数字。");
      return String(v).trim();
    }));
  }
  return text.trim().split(/\r?\n/).filter(line=>line.trim()).map(line=>{
    ensure(!line.includes('"'),"请输入普通制表符或逗号分隔的无引号表格。");
    return line.split(/[,，\t]/).map(v=>v.trim());
  });
}
const external=/(?:[:\\][\\/]|www\.|[\w-]\.[a-z]{2,63}\b|[^\s]@[^\s])/i;
function plainCell(value){
  const normalized=value.normalize("NFKC").trim();
  return value.length<=256&&!external.test(normalized)&&
    (numeric(value)||!/^[=+@-]|[\p{Cc}\p{Cf}\p{Cs}\\/:@]/u.test(normalized));
}
function numberCell(value,heading){
  // Preserve identifiers, leading zeros and high precision as literal text.
  return value.length<=15&&/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)&&numeric(value)&&
    !/ID|编号|条码|编码|电话|手机|邮编|账号|ISBN/i.test(heading);
}
function valuesOf(rows){
  if(rows.length>1&&rows[0].length===2&&!numeric(rows[0][1])&&rows.slice(1).every(r=>r.length===2&&numeric(r[1])))rows=rows.slice(1);
  const flat=rows.every(r=>r.length===2&&!numeric(r[0]))?rows.map(r=>r[1]):rows.flat();
  ensure(flat.length&&flat.length<=128&&flat.every(numeric),"需要 1 至 128 个有限数值，或两列标签和数值。");
  ensure(flat.every(v=>v.endsWith("%")===flat[0].endsWith("%")),"请统一数值单位。");
  return {values:flat.map(v=>parseFloat(v)),percent:flat[0].endsWith("%")};
}
function prepare(action,inputs){
  ensure(Array.isArray(inputs)&&inputs.length===1,"每次请选择一份材料。");
  const item=inputs[0];
  ensure(item&&Object.keys(item).every(k=>["name","hash","base64"].includes(k)),"不允许附加路径或参数。");
  const {name,base64,hash}=item;
  ensure(typeof name==="string"&&/^[\p{L}\d_][\p{L}\d_. ()（）+-]{0,100}\.(?:txt|csv|tsv|md|json|wav)$/iu.test(name)&&
    !/^(?:con|prn|aux|nul|com\d|lpt\d)\.|password|secret|credential|私钥|口令|密码/i.test(name),"需要已授权的纯文本、数据表或 PCM WAV。");
  const wav=/\.wav$/i.test(name),max=wav?limit:65536;
  ensure(typeof base64==="string"&&base64.length<=Math.ceil(max/3)*4,"输入过大或缺少内容。");
  const bytes=Buffer.from(base64,"base64"),actual=digest(bytes);
  ensure(bytes.length&&bytes.length<=max&&bytes.toString("base64")===base64&&(hash===undefined||hash===actual),"材料编码或指纹不符。");
  const info={name,bytes:bytes.length,hash:actual};
  if(wav){
    ensure(["audio","waveform"].includes(action),"此动作不支持 WAV。");
    const sound=decodeWave(bytes);
    return {info,...sound,summary:"单声道 16 kHz 转换或波形。输入 "+sound.rate+" Hz，"+sound.channels+" 声道。"};
  }
  const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes).replace(/\r\n?/g,"\n").trim();
  ensure(text&&!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(text),"材料为空或含无效控制符。");
  if(specs[action][1]){
    ensure(!external.test(text),"请移除外部链接和路径。");
    if(action==="sheet"){
      const rows=rowsOf(text);
      ensure(rows.length&&rows.length<=100&&rows[0].length&&rows[0].length<=12&&rows.some(row=>row.some(Boolean))&&
        rows.every(r=>r.length===rows[0].length&&r.every(plainCell)),"请使用最多 100 行 12 列的等宽纯值表格，禁用公式或链接。");
      return {info,job:{action,rows:rows.map(r=>({cells:r.map((value,i)=>({value,number:numberCell(value,rows[0][i])}))}))},
        summary:"新建 "+rows.length+" 行 × "+rows[0].length+" 列的无公式表格。"};
    }
    ensure(text.length<=12000,"文档最多 12000 字。");
    const parts=action==="document"?[text]:text.split(/\n[ \t]*---[ \t]*\n/).map(part=>part.trim());
    if(action==="slides")ensure(parts.length<=12&&parts.every(t=>t&&t.length<=600&&t.split("\n")[0].length<=60),"请用独立的 --- 行分隔至多 12 页，每页最多 600 字，标题最多 60 字。");
    return {info,job:{action,parts},summary:action==="document"?"新建 "+text.length+" 字文档。":"新建 "+parts.length+" 页演示。"};
  }
  ensure(action!=="waveform","波形需要 PCM WAV。");
  const series=valuesOf(rowsOf(text)),{values,percent}=series;
  if(action==="audio"){
    ensure(!percent&&values.every(v=>v>=40&&v<=4000),"音高需在 40 至 4000 Hz 之间。");
    return {info,rate:16000,channels:1,samples:tones(values),summary:"生成 "+values.length+" 个音符的 WAV。"};
  }
  return {info,...series,summary:values.length+" 个数值，按输入顺序绘制。"+(percent?"单位为 %。":"")};
}

function invoke(binary,args,stdin,signal,cwd,isOffice=false){
  signal.throwIfAborted();
  const env={SystemRoot:"C:\\Windows",WINDIR:"C:\\Windows",SystemDrive:"C:",PATH:"C:\\Windows\\System32",TMP:cwd,TEMP:cwd};
  if(isOffice)env.PSModulePath="C:\\Windows\\SysWOW64\\WindowsPowerShell\\v1.0\\Modules";
  return new Promise((resolve,reject)=>{
    const proc=spawn(binary,args,{env,cwd,windowsHide:true,shell:false,stdio:["pipe","pipe","pipe"]});
    let size=0,errSize=0,problem="",kill;
    const chunks=[],errors=[];
    function fail(reason){
      if(problem)return;
      problem=reason;
      if(!isOffice){proc.kill();return}
      // Give the WPS worker a chance to close only its private document.
      try{fs.writeFileSync(path.join(cwd,"cancel"),"",{flag:"wx",mode:0o600})}catch{}
      kill=setTimeout(()=>proc.kill(),5000);
    }
    const abort=()=>fail("已停止应用操作。"),bad=()=>fail("无法运行本机应用。");
    const deadline=setTimeout(()=>fail("应用超时。"),isOffice?60000:25000);
    signal.addEventListener("abort",abort,{once:true});
    if(signal.aborted)abort();
    proc.once("error",bad);
    for(const pipe of [proc.stdout,proc.stderr])pipe.once("error",bad);
    proc.stdout.on("data",c=>{
      size+=c.length;
      if(size>limit)fail("应用结果过大。");else chunks.push(c);
    });
    proc.stderr.on("data",c=>{errSize+=c.length;if(errSize<=4096)errors.push(c)});
    proc.once("close",code=>{
      clearTimeout(deadline);clearTimeout(kill);signal.removeEventListener("abort",abort);
      const diagnostic=Buffer.concat(errors).toString().trim();
      const stage=isOffice&&/^[a-z]{3,20}[0-9]? \d{1,4}$/.test(diagnostic)?diagnostic:"";
      if(code!==0||problem)reject(Error(problem||"应用拒绝或未完成受控操作。"+stage));
      else resolve(Buffer.concat(chunks));
    });
    proc.stdin.once("error",err=>{if(err.code!=="EPIPE")bad()});
    proc.stdin.end(stdin);
  });
}

// Normalize checkout line endings only. Verify the exact text passed to PowerShell.
function verifiedWorkerSource(text){
  const script=text.replace(/\r\n/g,"\n");
  ensure(digest(script)==="d3959dc47c46a5aa70feaec261815b72bdee048fcde2afb85f4f95b2149eb51d","WPS 操作脚本版本已改变。");
  return script;
}
function verifiedWorker(){return verifiedWorkerSource(fs.readFileSync(workerFile,"utf8"))}

async function office(p,data,signal){
  const script=verifiedWorker();
  const base=directory(fs.realpathSync.native(os.tmpdir()));
  const dir=fs.mkdtempSync(path.join(base,"dongbean-app-"));
  const stamp=()=>{const s=fs.lstatSync(directory(dir),{bigint:true});return [s.dev,s.ino,s.birthtimeNs].join("/")};
  const key=stamp(),guard=()=>ensure(key===stamp(),"任务目录已变化。");
  const target=path.join(dir,p.output);
  try{
    const result=await invoke(ps,["-NoLogo","-NoProfile","-NonInteractive","-STA","-Command",script],
      Buffer.from(JSON.stringify(data.job)).toString("base64"),signal,dir,true);
    signal.throwIfAborted();
    guard();
    ensure(result.length>4&&result.readUInt32LE(0)===0x04034b50&&fs.readdirSync(dir).every(n=>n===p.output),"WPS 未能验证文档。");
    guard();return result;
  }finally{
    // Never recursively remove a system or data directory.
    for(const f of [target,path.join(dir,"cancel")]){
      guard();
      const st=fs.lstatSync(f,{throwIfNoEntry:false});
      if(st?.isFile()&&st.nlink===1)fs.unlinkSync(f);
    }
    guard();
    if(!fs.readdirSync(dir).length)fs.rmdirSync(dir);
  }
}

// Decode only simple PCM locally. No arbitrary input container, metadata,
// compressed bitstream, script, playlist or URI ever reaches FFmpeg.
function decodeWave(buf){
  const bad="请使用 8 至 48 kHz、16 位、1 或 2 声道、90 秒内的 PCM WAV。";
  const word=at=>buf.toString("latin1",at,at+4);
  ensure(buf.length>=46&&word(0)==="RIFF"&&buf.readUInt32LE(4)===buf.length-8&&word(8)==="WAVE",bad);
  let samples,channels,rate;
  for(let offset=12;offset<buf.length;){
    ensure(offset+8<=buf.length,bad);
    const type=word(offset),size=buf.readUInt32LE(offset+4),at=offset+8;
    offset=at+size+(size%2);
    ensure(offset<=buf.length&&size>0,bad);
    if(type==="fmt "){
      ensure(!channels&&[16,18].includes(size)&&buf.readUInt16LE(at)===1&&buf.readUInt16LE(at+14)===16,bad);
      channels=buf.readUInt16LE(at+2);rate=buf.readUInt32LE(at+4);
      ensure([1,2].includes(channels)&&rate>=8000&&rate<=48000&&buf.readUInt32LE(at+8)===2*channels*rate&&buf.readUInt16LE(at+12)===2*channels,bad);
    }else if(type==="data"){
      ensure(!samples&&channels&&size%(2*channels)===0&&size<=180*channels*rate,bad);
      samples=buf.subarray(at,at+size);
    }else ensure(["JUNK","LIST","fact"].includes(type)&&size<=65536,bad);
  }
  ensure(samples?.length>=Math.ceil(rate/100)*channels*2,bad);
  return {channels,rate,samples};
}
function tones(values){
  const count=4800,buf=Buffer.alloc(count*2*values.length);
  values.forEach((hz,index)=>{
    for(let i=0;i<count;i++){
      const phase=2*Math.PI*hz*i/16000;
      const envelope=Math.min(1,i/200,(count-i)/900)*Math.exp(-i/4600);
      buf.writeInt16LE(Math.round(envelope*(9500*Math.sin(phase)+1200*Math.sin(phase*2))),(index*count+i)*2);
    }
  });
  return buf;
}
function waveFile(samples){
  ensure(samples.length>0&&samples.length%2===0,"音频转换失败。");
  const header=Buffer.alloc(44);
  header.write("RIFF");header.writeUInt32LE(samples.length+36,4);
  header.write("WAVEfmt ",8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);
  header.writeUInt32LE(16000,24);header.writeUInt32LE(32000,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);
  header.write("data",36);header.writeUInt32LE(samples.length,40);
  return Buffer.concat([header,samples]);
}
const width=768,height=432;
const glyph={
  0:"75557",1:"26227",2:"71747",3:"71717",4:"55711",5:"74717",6:"74757",7:"71111",8:"75757",9:"75717",
  "-":"00700",".":"00002","%":"51245","+":"02720",e:"02746"
};
function draw(data,progress){
  const pix=Buffer.alloc(width*height*3);
  function rect(x,y,w,h,color){
    const left=Math.max(Math.round(x),0),right=Math.min(Math.round(x+w),width),bottom=Math.min(Math.round(y+h),height);
    if(left>=right)return;
    for(let row=Math.max(Math.round(y),0);row<bottom;row++)pix.fill(color,(row*width+left)*3,(row*width+right)*3);
  }
  const bg=Buffer.from([245,248,253]),pos=Buffer.from([10,132,127]),negative=Buffer.from([199,78,59]),
    ink=Buffer.from([25,43,66]),muted=Buffer.from([94,115,139]),rule=Buffer.from([216,225,235]);
  function label(value,x,y,color,scale=2){
    const text=String(value);
    let left=x-(text.length*4-1)*scale/2;
    for(const ch of text){
      const shape=glyph[ch];
      if(shape)for(let row=0;row<5;row++)for(let col=0;col<3;col++)
        if(shape[row]&(4>>col))rect(left+col*scale,y+row*scale,scale,scale,color);
      left+=4*scale;
    }
  }
  const {values,percent}=data;
  const low=Math.min(0,...values),high=Math.max(0,...values),range=high-low||1;
  const coord=value=>365-300*(value-low)/range;
  const step=700/values.length,base=coord(0),bar=Math.max(2,Math.min(124,step*.65));
  rect(0,0,width,height,bg);
  for(let line=0;line<=5;line++)rect(26,65+line*60,716,1,rule);
  rect(26,base,716,2,muted);
  values.forEach((value,i)=>{
    const cx=34+(i+.5)*step;
    const fraction=Math.max(0,Math.min(1,(progress-.32*i/values.length)/.68));
    const top=coord(value*(1-(1-fraction)**3)),color=value<0?negative:pos;
    rect(cx-bar/2,Math.min(base,top),bar,Math.max(Math.abs(top-base),1),color);
    if(values.length<=25)label(i+1,cx,401,muted);
    const text=String(Number(value.toPrecision(5)))+(percent?"%":"");
    if(progress>=.96&&text.length*8+4<=step)label(text,cx,top+(value<0?10:-21),ink);
  });
  return pix;
}
async function render(p,data,signal,recheck){
  const opts=["-hide_banner","-nostdin","-nostats","-loglevel","error","-threads","1","-filter_threads","1","-protocol_whitelist","pipe"];
  const audio=!!data.samples,movie=p.action==="movie";
  if(audio)opts.push("-f","s16le","-ac",String(data.channels),"-ar",String(data.rate));
  else opts.push("-f","rawvideo","-pixel_format","rgb24","-video_size",width+"x"+height,"-framerate","12");
  opts.push("-i","pipe:0","-map_metadata","-1","-threads","1");
  let stdin=data.samples;
  if(p.action==="audio")opts.push("-vn","-ar","16000","-ac","1","-c:a","pcm_s16le","-f","s16le");
  else if(movie){
    opts.push("-an","-pix_fmt","yuv420p","-c:v","mpeg4","-q:v","3","-movflags","frag_keyframe+empty_moov+default_base_moof","-f","mp4");
    stdin=Buffer.concat(Array.from({length:36},(_,i)=>draw(data,Math.min(1,(i+1)/24))));
  }else{
    if(audio)opts.push("-filter_complex","aformat=channel_layouts=mono,showwavespic=s=768x432:colors=0x16877e:scale=sqrt");
    else stdin=draw(data,1);
    opts.push("-frames:v","1","-c:v","png","-f","image2pipe");
  }
  opts.push("-protocol_whitelist","pipe","pipe:1");
  recheck?.();
  const bytes=await invoke(p.binary,opts,stdin,signal,directory(path.dirname(p.binary)));
  if(p.action==="audio")return waveFile(bytes);
  if(movie)ensure(bytes.toString("latin1",4,8)==="ftyp"&&bytes.includes("moov")&&bytes.includes("mdat"),"影片输出无效。");
  else ensure(bytes.toString("hex",0,8)==="89504e470d0a1a0a"&&bytes.readUInt32BE(16)===width&&bytes.readUInt32BE(20)===height&&bytes.includes("IEND"),"图表无效。");
  return bytes;
}

// WPS Presentation 12.1 returns macro security level 1 even after requesting 3.
// Never create a presentation in that host. Use a separate, local PPTX writer.
function pythonDigest(root){
  const hash=createHash("sha256");
  let total=0,count=0;
  function add(relative){
    const file=path.join(root,relative),s=fs.lstatSync(file);
    ensure(!s.isSymbolicLink()&&++count<=1200,"不受支持的 Python 组件。");
    if(s.isDirectory()){
      for(const n of fs.readdirSync(file).sort()){
        if(n!=="__pycache__")add(relative+"/"+n);
      }
    }else{
      ensure(s.isFile()&&s.size<=32*MiB&&(total+=s.size)<80*MiB,"Python 组件异常。");
      hash.update(relative+"\0"+digest(fs.readFileSync(file))+"\0");
    }
  }
  for(const file of ["python.exe","python3.dll","python311.dll","vcruntime140.dll","vcruntime140_1.dll",
    "Lib/site-packages/defusedxml","Lib/site-packages/lxml","Lib/site-packages/PIL","Lib/site-packages/pptx"])add(file);
  return hash.digest("hex");
}
const writer=String.raw`
import io, json, os, sys, zipfile
sys.path.append(os.path.join(sys.prefix,"Lib","site-packages"))
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Inches, Pt
from pptx.enum.text import MSO_ANCHOR
parts = json.loads(sys.stdin.buffer.read())["parts"]
p = Presentation()
for rel in list(p.part.rels.values()):
    if rel.reltype.endswith('/printerSettings'):
        p.part.drop_rel(rel.rId)
p.slide_width, p.slide_height = Inches(13.333), Inches(7.5)
p.core_properties.author = "DongBean"
p.core_properties.last_modified_by = "DongBean"
p.core_properties.title = parts[0].splitlines()[0]
p.core_properties.comments = ""
def color(code):
    return RGBColor.from_string(code)
def card(x,y,w,h,tint):
    s=slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    s.fill.solid()
    s.fill.fore_color.rgb = color(tint)
    s.line.fill.background()
def text(x,y,w,h,content,size,tint="173449",bold=False):
    frame = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h)).text_frame
    frame.margin_left = frame.margin_top = frame.margin_right = frame.margin_bottom = 0
    frame.vertical_anchor = MSO_ANCHOR.MIDDLE
    frame.word_wrap = True
    frame.text = content
    for a in frame.paragraphs:
        a.font.name = "Microsoft YaHei"
        a.font.size = Pt(size)
        a.font.color.rgb = color(tint)
        a.font.bold = bold
for idx,part in enumerate(parts):
    slide = p.slides.add_slide(p.slide_layouts[6])
    card(0,0,13.333,7.5,"F4F8FA")
    card(.66,.63,.54,.085,"14776D")
    text(.66,.92,6,.32,"DONGBEAN    /    "+str(idx+1).zfill(2),12,"14776D",True)
    def series():
        try:
            vals=[float(t) for t in part.split(",")]
            if 1<=len(vals)<=8 and all(0<=v<=1e12 for v in vals):
                return vals
        except ValueError:
            pass
    vals=series()
    if vals:
        text(.66,1.42,11.9,.78,"数据对比",32,bold=True)
        step=11.9/len(vals)
        for i,v in enumerate(vals):
            h = 3.1*v/(max(vals) or 1)
            x = .7+i*step
            text(x,5.84-h,step,.38,format(v,".6g"),15,bold=True)
            card(x,6.32-h,min(2,step*.76),max(.012,h),"14776D")
            text(x,6.44,step,.38,str(i+1).zfill(2),12,"608094")
    else:
        head,_,body=part.partition("\n")
        text(.66,1.38,12,1.18,head,31 if len(head)<=24 else 21,bold=True)
        text(.68,2.78,11.96,4,body,21 if len(body)<=200 else 14,"28495C")
out=io.BytesIO()
p.save(out)
with zipfile.ZipFile(out) as z:
    assert z.testzip() is None
    assert all(not n.endswith(".bin") and (not n.endswith(".rels") or b'TargetMode="External"' not in z.read(n)) for n in z.namelist())
assert len(Presentation(io.BytesIO(out.getvalue())).slides)==len(parts)
sys.stdout.buffer.write(out.getvalue())
`;
async function presentation(p,data,signal){
  const dir=directory(path.dirname(p.binary));
  const bytes=await invoke(p.binary,["-I","-S","-B","-X","utf8","-X","pycache_prefix="+path.join(dir,".dongbean-no-cache"),"-c",writer],
    Buffer.from(JSON.stringify(data.job)),signal,dir);
  ensure(bytes.readUInt32LE(0)===0x04034b50&&bytes.includes("ppt/presentation.xml"),"PPTX 验证失败。");
  return bytes;
}
