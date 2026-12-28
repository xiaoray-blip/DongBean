"use strict";
// Native backend for confirmed v1 personal software. Inputs may select only
// known operations, never a path, compiler option, executable or host code.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {spawn}=require("node:child_process");
const {createHash}=require("node:crypto");
const {directory}=require("./vaultV3.cjs");
const must=(condition,message="原生构建输入无效。")=>{if(!condition)throw Error(message)};
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const changed="构建文件、程序或目录已变化，停止执行。";
const compiler="MSVC 14.44.35207 + Windows SDK 10.0.26100.0 + QuickJS-NG 0.15.1";
const architecture="win32-x64";
const vc="C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC\\14.44.35207";
const sdk="C:\\Program Files (x86)\\Windows Kits\\10";
const bin=path.join(vc,"bin","Hostx64","x64");
const inc=path.join(sdk,"Include","10.0.26100.0");
const lib=path.join(sdk,"Lib","10.0.26100.0");
const includeDirs=[path.join(vc,"include"),...["ucrt","shared","um"].map(n=>path.join(inc,n))];
const libDirs=[path.join(vc,"lib","x64"),path.join(lib,"ucrt","x64"),path.join(lib,"um","x64")];
const components=[
  [bin,"cl.exe","88c8344236a27a6e727e0a8edc49aaa2690bdc7a9464b9d18cc7abe70a9f1c0d"],
  [bin,"link.exe","ca11e6c45debd34bf652dfe984c5360a531a005ed78bf72852330c9c2590cf0d"],
  [bin,"c1.dll","48bb561939cfd8fbf194bb73b111b2083912da4fb81af2c181cbe8f4b89e5ad1"],
  [bin,"c2.dll","98050f97d60f7e95fcaf3525a7103e4818fba498a43563922476819ce88ed162"],
  [bin,"mspdbcore.dll","ff7482bf01d1dcad8d5e368333e4495ed3572713edeec7044623e5f5fff999b9"],
  [bin,"mspft140.dll","f1800a2620d018886440cf1cc1a5ad22d403387409e5b9ff128eaf8eb71a906a"],
  [bin,"msobj140.dll","0a18f9fe0a6d7afd9fbcf921c15eee51e3c982d7297429eabf4122a19e56d4bc"],
  [bin,"mspdb140.dll","8cd754a0fe8a91d853e04c48bf56b5de502897c77c3aa89a2dc82d6b80b9351a"],
  [bin,"tbbmalloc.dll","1e142c6c1d16f5454dbe30167e0164123c8542a85ef0db6a41ce474d93aef8ed"],
  [libDirs[0],"libcmt.lib","8fe40dd342b90b35d62b8f5d55b4e92df7785c122976618365cfe3b014cc857a"],
  [libDirs[0],"libvcruntime.lib","e4f8daf356d63592ff6d6f7ad90c8c9da4c1230273ad113a9a2b56afd6bfcb04"],
  [libDirs[1],"libucrt.lib","2b247d6a27c22c520c34134b8acf2da3366175a4690886927a51929f37725fdd"],
  [libDirs[2],"kernel32.lib","341c7d56125a03b458e4d5093e4c79b33123ccfdfd610fe236937b8e6f3134bb"],
  [includeDirs[0],"vcruntime.h","a2fe9117dc2640e243f91fa94e1d05fc35083218c2a67a446db9e34cece779b5"],
  [includeDirs[1],"stdio.h","06cbab3a501306fdd9176a00a83e5bb92ea4d7863cfd666355743527cf99edc6"],
  [includeDirs[3],"windows.h","b337d661d03a4abefb7b86a2742ce1ad5d19b57cd8b858bd13e7bbcc1dbeeaaa"]
];
const sources=["builtin-array-fromasync.h","builtin-iterator-zip-keyed.h","builtin-iterator-zip.h","cutils.h",
  "dtoa.h","libregexp-opcode.h","libregexp.h","libunicode-table.h","libunicode.h","list.h","quickjs-atom.h",
  "quickjs-opcode.h","quickjs-c-atomics.h","quickjs.h","libregexp.c","libunicode.c","quickjs.c","dtoa.c","LICENSE"];
const sourceHash="5cb3730241aef80457c578ecfd760256534f623709c555f8b5dd2a31bf61d733";
const hostHash="68c2f41c56f621180ae528f4fae3ffa0687e7fa9115a2cf7cd7f5b11e774ac02";
const flags=["/nologo","/c","/std:c11","/experimental:c11atomics","/DWIN32_LEAN_AND_MEAN","/D_GNU_SOURCE",
  "/DNDEBUG","/D_CRT_SECURE_NO_WARNINGS","/utf-8","/MT","/Od","/GS","/guard:cf","/Brepro","/w"];
const link=["/nologo","/OUT:tool.exe","/MACHINE:X64","/SUBSYSTEM:CONSOLE","/DYNAMICBASE","/HIGHENTROPYVA",
  "/NXCOMPAT","/GUARD:CF","/INCREMENTAL:NO","/Brepro","tool.obj","quickjs.obj","libregexp.obj","libunicode.obj","dtoa.obj","kernel32.lib"];
const identity=s=>[s.dev,s.ino,s.birthtimeNs].join("/");
const stamp=s=>[identity(s),s.size,s.mtimeNs,s.ctimeNs,s.nlink].join("/");
const stat=file=>fs.lstatSync(file,{bigint:true});
function read(file,max=64*1024**2,privateFile=false){
  const info=stat(file);
  must(info.isFile()&&info.size>0&&info.size<=max&&(!privateFile||info.nlink===1n)&&!path.relative(fs.realpathSync.native(file),file),changed);
  const fd=fs.openSync(file,"r");
  try{
    const id=stamp(info);
    must(stamp(fs.fstatSync(fd,{bigint:true}))===id,changed);
    const bytes=Buffer.alloc(Number(info.size));
    must(fs.readSync(fd,bytes,0,bytes.length,0)===bytes.length&&stamp(fs.fstatSync(fd,{bigint:true}))===id&&stamp(stat(file))===id,changed);
    return {bytes,id};
  }finally{fs.closeSync(fd)}
}
const guiHash="dd4a2f842cfbae85ab331eb30c9ca8979e17e21feab2a5b3e785930e14954350";
const portableHash="5fd01e209ee1a52cea87d7638e55f6aef33b1ef5f14382e61400cf06a76b0978";
const portableCompiler="DongBean Portable 23 · Win32 x64 + QuickJS-NG 0.15.1";
const pins={
  "app-cli.bin":"fef127c4fcb115cd6bd947d3a7e8ffeac8093211b665b6dd3ad01d9f8a2b746d",
  "app-gui.bin":"f9cfbe184d6acab3b1807afbd43f7d54f66150e93751372786d857663ef572b2",
  "LICENSE.txt":"96f73f9d2a16c21a36b418f06073be26e7d6d5e7c1bc99756b21a4f2c74ef171"
};
const guiLibs=[
  ["user32.lib","f45759349ad08b848bdd4eee39cd9b428b2a7ae63a09889c09a197fe7b01421d"],
  ["gdi32.lib","f530829c5e91cacd906c9e7363ca873bb8eaeb50114cc6a74a8a04c49bb4ec40"]
];
const guiLink=[...link.filter(s=>s!=="/SUBSYSTEM:CONSOLE"),"/SUBSYSTEM:WINDOWS","/ENTRY:mainCRTStartup",...guiLibs.map(([name])=>name)];
function developmentKit(gui){
  must(process.platform==="win32"&&process.arch==="x64");
  const profile=os.homedir();
  must(/^[a-z]:[\\/]/i.test(profile),changed);
  const quick=path.join(profile,".cargo","registry","src","index.crates.io-1949cf8c6b5b557f","rquickjs-sys-0.12.2","quickjs");
  const locations=[bin,...includeDirs,...libDirs,quick,__dirname].map(d=>[d,identity(stat(directory(d)))]);
  const stamps=[],files=new Map(),digest=createHash("sha256");
  const checked=file=>{
    const {bytes,id}=read(file);
    stamps.push([file,id]);return bytes;
  };
  for(const [dir,name,hash] of components)must(sha(checked(path.join(dir,name)))===hash,changed);
  for(const name of sources){
    const bytes=checked(path.join(quick,name));
    digest.update(name+"#"+bytes.length+"#").update(bytes);files.set(name,bytes);
  }
  must(digest.digest("hex")===sourceHash,changed);
  const template=checked(path.join(__dirname,"nativeToolV7.c")).toString("utf8").replaceAll("\r\n","\n");
  must(sha(template)===hostHash,changed);
  let panel;
  if(gui){
    panel=checked(path.join(__dirname,"nativeGuiV8.c")).toString("utf8").replaceAll("\r\n","\n");
    must(sha(panel)===guiHash,changed);
    for(const [file,hash] of guiLibs)must(sha(checked(path.join(libDirs[2],file)))===hash,changed);
  }
  const fingerprint=sha(JSON.stringify([compiler,architecture,sourceHash,hostHash,components,flags,link]));
  const verify=()=>{
    for(const [dir,id] of locations)must(identity(stat(directory(dir)))===id,changed);
    for(const [file,id] of stamps)must(stamp(stat(file))===id,changed);
  };
  verify();
  return {files,template,fingerprint,verify,gui,panel,compiler};
}
function installation(gui){
  must(process.platform==="win32"&&process.arch==="x64");
  const root=path.join(__dirname,"native23");
  // Absence is expected only in a source checkout. Once the kit is present
  // never switch to another backend if even one file fails verification.
  if(!fs.lstatSync(root,{throwIfNoEntry:false})){
    must(!fs.lstatSync(path.join(__dirname,"distribution23.json"),{throwIfNoEntry:false}),changed);
    return developmentKit(gui);
  }
  const origin=identity(stat(directory(root))),stamps=new Map();
  const checked=(file,digest,text=false)=>{
    const {bytes,id}=read(file,4*1024**2,true);
    const value=text?new TextDecoder("utf-8",{fatal:true}).decode(bytes).replaceAll("\r\n","\n"):bytes;
    must(sha(value)===digest,changed);stamps.set(file,id);return value;
  };
  const files=new Map(Object.entries(pins).map(([name,hash])=>[name,checked(path.join(root,name),hash)]));
  const template=checked(path.join(__dirname,"nativeToolV7.c"),hostHash,true);
  const panel=checked(path.join(__dirname,"nativeGuiV8.c"),guiHash,true);
  const fingerprint=sha(JSON.stringify([portableCompiler,architecture,pins,hostHash,guiHash,portableHash]));
  const verify=()=>{
    must(identity(stat(directory(root)))===origin&&fs.readdirSync(root).length===3,changed);
    for(const [file,id] of stamps)must(stamp(stat(file))===id,changed);
  };
  verify();
  return {files:new Map([["LICENSE",files.get("LICENSE.txt")]]),template,panel,gui,verify,fingerprint,
    compiler:portableCompiler,host:files.get(gui?"app-gui.bin":"app-cli.bin")};
}
function describeNative(){
  try{const tc=installation();return {available:true,compiler:tc.compiler,architecture,fingerprint:tc.fingerprint}}
  catch{return {available:false,compiler,architecture,fingerprint:"",reason:"本机工具链、便携运行库或程序模板与已核验版本不符。"}}
}
function fields(obj,allowed){
  must(obj&&typeof obj==="object"&&!Array.isArray(obj)&&[null,Object.prototype].includes(Object.getPrototypeOf(obj)));
  for(const k of Reflect.ownKeys(obj)){
    const d=Object.getOwnPropertyDescriptor(obj,k);
    must(allowed.includes(k)&&d.enumerable&&"value" in d);
  }
}
function list(rows){
  must(Array.isArray(rows)&&Object.getPrototypeOf(rows)===Array.prototype&&rows.length<=48&&Reflect.ownKeys(rows).length===rows.length+1);
  return Array.from({length:rows.length},(_,i)=>{
    const d=Object.getOwnPropertyDescriptor(rows,i);must(d&&d.enumerable&&"value" in d);return d.value;
  });
}
function field(text){
  // The existing WebAssembly reference bridge uses NUL-terminated text on
  // export. Reject that ambiguity before comparison or delivery.
  must(typeof text==="string"&&text.length<=4000&&text.isWellFormed()&&!text.includes("\0"),
    "输入、输出与状态必须为不超过 4000 字符且不含空字符的有效文本。");
  return text;
}
const layouts=["stack","columns","split"],themes=["light","blue","green","rose"];
const kinds=["text","multiline","number","choice","check"];
const guiNumber=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/;
const privateWords=/password|passcode|access.?token|api.?key|secret|credential|private.?key|口令|密码|验证码|密钥|私钥|助记词|支付|银行卡|登录|授权|管理员/i;
function title(value,max,empty=false){
  must(typeof value==="string"&&value.isWellFormed()&&value.length<=max&&(empty||value.trim())&&
    !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(value)&&!privateWords.test(value),"窗口名称、按钮与字段需使用简短的非敏感文字。");
  return value.trim();
}
function validateGui(raw){
  fields(raw,["title","fields","layout","theme","description","action","result","separator","auto"]);
  const {layout="stack",theme="blue",separator=",",auto=false,description=""}=raw;
  must(layouts.includes(layout)&&themes.includes(theme)&&typeof auto==="boolean"&&[",",";","\t","\n","|"," "].includes(separator),
    "不支持此布局、外观、分隔符或自动模式。");
  const result=title(raw.result===undefined?"结果":raw.result,28),action=title(raw.action===undefined?"计算":raw.action,14);
  must(!/取消|确认|确定|下载|安装|删除|执行|转账|运行|发送|允许|同意|delete|allow|install|download|execute|send|run\b/i.test(action),
    "请选择说明计算用途的按钮文字。");
  const rows=list(raw.fields);
  must(rows.length>=1&&rows.length<=8,"窗口需要 1 至 8 项输入。");
  const seen=new Set([result,action,"本次记录","还原输入","重置记录","选中结果"]);
  must(seen.size===6,"窗口按钮、记录与结果名称不能重复。");
  const inputs=rows.map(r=>{
    fields(r,["kind","label","required","value","options","min","max"]);
    const label=title(r.label,28),{kind,required=true}=r;
    must(!seen.has(label)&&kinds.includes(kind)&&typeof required==="boolean","字段名称重复或类型错误。");
    seen.add(label);
    const row={label,kind,required};
    if(kind==="choice"){
      const options=list(r.options).map(s=>title(s,64));
      must(options.length>0&&options.length<=24&&new Set(options).size===options.length&&
        options.every(s=>rows.length===1||!s.includes(separator)),"选项需互不重复，并避开分隔符。");
      row.options=options;
    }else must(!Object.hasOwn(r,"options"));
    for(const key of ["min","max"])if(Object.hasOwn(r,key)){
      must(kind==="number"&&Number.isFinite(r[key])&&(!r[key]||Math.abs(r[key])>=2.2250738585072014e-308),
        "只允许数值字段指定有限范围。");
      row[key]=r[key]||0;
    }
    if(row.min!==undefined&&row.max!==undefined)must(row.min<=row.max,"数值范围错误。");
    const initial=Object.hasOwn(r,"value")?r.value:kind==="choice"?row.options[0]:kind==="check"?"0":"";
    must(typeof initial==="string"&&initial.length<=1024&&initial.isWellFormed()&&
      !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Cf}]/u.test(initial)&&!privateWords.test(initial)&&
      (kind==="multiline"||!/[\r\n]/.test(initial)),"初始值应为短文本且不含敏感资料。");
    const value=initial.replace(/\r\n?/g,"\n");
    must(rows.length===1||!value.includes(separator),"输入值内不能包含字段分隔符。");
    if(kind==="choice")must(row.options.includes(value),"默认值不在选项内。");
    if(kind==="check")must(value==="0"||value==="1","复选框初值为 0 或 1。");
    if(kind==="number"&&value)must(guiNumber.test(value.trim())&&Number.isFinite(Number(value))&&
      !(Number(value)<row.min||Number(value)>row.max),"数值初值超出范围。");
    return {...row,value};
  });
  must(inputs.map(s=>s.value).join(separator).length<=4000,"所有输入合计过长。");
  return {title:title(raw.title,56),description:title(description,112,true),layout,theme,separator,auto,
    action,result,fields:inputs};
}
function emitPanel(gui,source,panel){
  const defs=[];
  function wide(name,s){
    const units=Array.from({length:s.length},(_,i)=>s.charCodeAt(i));
    defs.push("static const WCHAR "+name+"[]={"+[...units,0].join(",")+"};");return name;
  }
  for(const key of ["title","description","action","result"])wide("gui_"+key,gui[key]);
  const rows=gui.fields.map((f,i)=>{
    const opts=(f.options??[]).map((s,k)=>wide("choice_"+i+"_"+k,s));
    const n=x=>x===undefined?"0.0":x.toExponential(17);
    return "{"+[wide("label_"+i,f.label),wide("init_"+i,f.value.replaceAll("\n","\r\n")),kinds.indexOf(f.kind),+f.required,
      +(f.min!==undefined),+(f.max!==undefined),n(f.min),n(f.max),opts.length,"{"+(opts.join(",")||"NULL")+"}"].join(",")+"}";
  });
  defs.push("static const GuiField form[]={\n"+rows.join(",\n")+"\n};",
    "enum { FIELD_COUNT="+rows.length+", GUI_SEP="+gui.separator.charCodeAt(0)+", GUI_THEME="+themes.indexOf(gui.theme)+
    ", GUI_LAYOUT="+layouts.indexOf(gui.layout)+", GUI_AUTO="+Number(gui.auto)+" };");
  return addPanel(source,panel.replace("/* GENERATED_FORM */",()=>defs.join("\n")));
}
function addPanel(source,panel){
  return source.replace("int main(int argc,char **argv){",()=>panel+
    "\nint main(int argc,char **argv){").replace("    if(execute(argc,argv))return 0;",
    '    if(argc==1||(argc==2&&!strcmp(argv[1],"--gui")))return gui_main();\n'+
    '    if(argc==2&&!strcmp(argv[1],"--fields"))return gui_stdin()?0:2;\n'+
    '    if(argc==2&&!strcmp(argv[1],"--raw"))argc=1;\n    if(execute(argc,argv))return 0;');
}
function example(value,stateful,test){
  if(!test&&typeof value==="string")return {input:field(value),state:""};
  fields(value,["input",...(stateful?["state"]:[]),...(test?stateful?["expected","expectedState"]:["expected"]:[])]);
  return {input:field(value.input),state:stateful&&Object.hasOwn(value,"state")?field(value.state):"",
    ...(test?{expected:field(value.expected),expectedState:stateful?field(value.expectedState):""}:{})};
}
// Only generated identifiers, fixed opcodes and decimal byte arrays can cross
// the C compiler boundary. No model-provided data becomes C syntax.
function array(name,bytes){
  const chunks=[];
  for(let i=0;i<bytes.length;i+=24)chunks.push("  "+bytes.subarray(i,i+24).join(",")+",");
  return "static const unsigned char "+name+"[]={\n"+chunks.join("\n")+"\n  0\n};";
}
// Match whole normalized synthesis output. A partial match, additional code
// or unknown expression always stays in the isolated custom-function path.
const numericForms=[
  ["SUM","a.reduce((s,x)=>s+x,0)"],["MEAN","a.reduce((s,x)=>s+x,0)/a.length"],
  ["MINIMUM","Math.min(...a)"],["MAXIMUM","Math.max(...a)"],["SPAN","Math.max(...a)-Math.min(...a)"],
  ["MEDIAN","(a.sort((x,y)=>x-y),(a[(a.length-1)>>1]+a[a.length>>1])/2)"],
  ["PRODUCT","a.reduce((s,x)=>s*x,1)"],["DELTA","a[0]-a[1]",2],
  ["RATIO","a[0]/a[1]",2],["RELATIVE","(a[1]-a[0])/a[0]",2]
];
function numericCall(code){
  const lines=code.split("\n");
  if(lines.length!==7||lines[1]!=="if(fields.length>256||fields.some(s=>!/^[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[Ee][+-]?\\d+)?$/.test(s)))return '输入无效';"||
    lines[2]!=="const a=fields.map(Number);"||lines[5]!=="if(!values.every(Number.isFinite))return '输入无效';")return;
  const sep=["",",",";","，","\t","\n"].find(s=>lines[0]==="const fields="+(s?"input.split("+JSON.stringify(s)+")":"[input]")+".map(s=>s.trim());");
  if(sep===undefined)return;
  const percent=lines[6].endsWith("+'%';");
  const digits=[-1,0,1,2,3,4,5,6].find(n=>lines[6]==="return values.map(x=>"+(n<0?"String(x)":"x.toFixed("+n+")")+
    ").join("+JSON.stringify(sep)+")"+(percent?"+'%'":"")+";");
  if(digits===undefined)return;
  const affine=/^const values=a\.map\(x=>x\*\(([0-9e+.-]+)\)\+\(([0-9e+.-]+)\)\);$/.exec(lines[4]);
  let factor=0,offset=0,rule,arity;
  if(affine&&!percent){
    factor=Number(affine[1]);offset=Number(affine[2]);
    if(!Number.isFinite(factor)||!Number.isFinite(offset)||String(factor)!==affine[1]||String(offset)!==affine[2])return;
    rule="AFFINE";
  }else{
    const match=numericForms.find(([,expr])=>lines[4]==="const values=[("+expr+")*"+(percent?100:1)+"];");
    if(!match)return;
    rule=match[0];arity=match[2];
  }
  if(lines[3]!=="if(!a.every(Number.isFinite)"+(arity?"||a.length!==2":"")+")return '输入无效';")return;
  const args=[sep?sep.charCodeAt(0):0,digits,Number(percent),factor,offset];
  const kind=rule==="AFFINE"?0:1+numericForms.findIndex(([key])=>key===rule);
  must(kind>0||rule==="AFFINE");
  return {kind,args,source:"numeric(RULE_"+[rule,...args.slice(0,3),factor.toExponential(17),offset.toExponential(17)].join(",")+")"};
}
const textRules={
  TRIM:"return input.trim();",
  CLEAN:"return input.split(/\\r\\n?|\\n/).map(x=>x.trim()).filter(Boolean).join('\\n');",
  UNIQUE:"return [...new Set(input.split('\\n'))].join('\\n');",
  SORT:"return input.split('\\n').sort().join('\\n');",
  REVERSE:"return input.split('\\n').reverse().join('\\n');",
  COUNT:"return String(input?input.split('\\n').length:0);"
};
function emit(app,toolchain,reference=false){
  const license=toolchain.files.get("LICENSE");
  const constants=["static const int stateful="+Number(app.stateful)+";",array("notice",license)];
  const body=["static int run_steps(void){"];
  let nativeSteps=0;
  for(const [index,step] of app.steps.entries()){
    const op=step.kind.toUpperCase();
    if(reference&&Object.hasOwn(textRules,op)){
      constants.push(array("script"+index,Buffer.from(textRules[op])));
      body.push("    if(!guest(CUSTOM,script"+index+"))return 0;");
    }else if(["TRIM","CLEAN","UNIQUE","SORT","REVERSE","COUNT","STORE","APPEND"].includes(op)){
      body.push("    if(!native_op("+op+"))return 0;");nativeSteps++;
    }else if(["UPPER","LOWER","ACCUMULATE"].includes(op)){
      body.push("    if(!guest("+op+",NULL))return 0;");
    }else{
      must(step.kind==="js"&&step.code.isWellFormed());
      const operation=!reference&&numericCall(step.code);
      if(operation){
        body.push("    if(!"+operation.source+")return 0;");nativeSteps++;continue;
      }
      constants.push(array("script"+index,Buffer.from(step.code)));
      body.push("    if(!guest(CUSTOM,script"+index+"))return 0;");
    }
  }
  body.push("    return 1;","}");
  let source=toolchain.template.replace("/* GENERATED_PROGRAM */",[...constants,...body].join("\n"));
  if(toolchain.gui)source=emitPanel(toolchain.gui,source,toolchain.panel);
  return {source,nativeSteps,guestSteps:app.steps.length-nativeSteps,license:license.toString("utf8")};
}
function scratch(){
  const base=directory(fs.realpathSync.native(os.tmpdir()));
  const dir=fs.mkdtempSync(path.join(base,"dongbean-w64-"));
  const root=identity(stat(directory(dir))),files=new Map();
  const valid=()=>{
    must(path.dirname(dir)===base&&/^dongbean-w64-[\w-]{6}$/.test(path.basename(dir))&&identity(stat(directory(dir)))===root,changed);
  };
  function remember(name,expected){
    valid();
    const {bytes,id}=read(path.join(dir,name),5*1024**2,true),hash=sha(bytes);
    must(!expected||hash===expected,changed);
    files.set(name,{hash,id});return bytes;
  }
  function put(name,bytes){
    valid();must(!files.has(name),changed);
    fs.writeFileSync(path.join(dir,name),bytes,{flag:"wx",mode:0o700});
    remember(name,sha(bytes));
  }
  function verify(){
    valid();const entries=fs.readdirSync(dir);
    must(entries.length===files.size&&entries.every(n=>files.has(n)),changed);
    for(const [name,{hash,id}] of files){
      const current=read(path.join(dir,name),5*1024**2,true);
      must(current.id===id&&sha(current.bytes)===hash,changed);
    }
  }
  function close(){
    valid();
    for(const [name,{id}] of files){
      valid();const file=path.join(dir,name),s=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
      if(s?.isFile()&&stamp(s)===id)fs.unlinkSync(file);
    }
    valid();if(!fs.readdirSync(dir).length)fs.rmdirSync(dir);
  }
  return {dir,put,remember,verify,close};
}
function launch(work,command,args,signal,stdin=null,allowFormRejection=false){
  signal.throwIfAborted();work.verify();
  const building=stdin===null;
  const env={SystemRoot:"C:\\Windows",WINDIR:"C:\\Windows",TEMP:work.dir,TMP:work.dir,PATH:"C:\\Windows\\System32;C:\\Windows"};
  if(building)Object.assign(env,{PATH:bin+";"+env.PATH,INCLUDE:includeDirs.join(";"),LIB:libDirs.join(";")});
  return new Promise((resolve,reject)=>{
    const p=spawn(command,args,{cwd:work.dir,env,shell:false,windowsHide:true,stdio:["pipe","pipe","pipe"]});
    let bytes=0,failed=false;
    const stdout=[];
    function cancel(){failed=true;p.kill()}
    const timer=setTimeout(cancel,building?25000:6000);
    signal.addEventListener("abort",cancel,{once:true});
    for(const stream of [p.stdout,p.stderr])stream.on("data",chunk=>{
      if((bytes+=chunk.length)>65536)cancel();
      else if(stream===p.stdout)stdout.push(chunk);
    });
    p.on("error",()=>{failed=true});
    p.stdin.on("error",()=>{failed=true});
    p.stdin.end(stdin??"");
    p.once("close",code=>{
      clearTimeout(timer);signal.removeEventListener("abort",cancel);
      if(signal.aborted)return reject(signal.reason);
      if(allowFormRejection&&args[0]==="--fields"&&code===2&&!bytes&&!failed)return resolve(null);
      if(failed||code!==0)return reject(Error(building?"受信工具链构建失败或超时。":"原生程序隔离复验失败或超时。"));
      resolve(Buffer.concat(stdout));
    });
  });
}
const units=["quickjs","libregexp","libunicode","dtoa"];
const cache=[];
async function engineObjects(tc,signal,copy){
  if(cache[copy]?.fingerprint===tc.fingerprint)return cache[copy].bytes;
  const work=scratch();
  try{
    for(const [name,data] of tc.files)if(name!=="LICENSE")work.put(name,data);
    tc.verify();
    await launch(work,path.join(bin,"cl.exe"),[...flags,...units.map(n=>n+".c")],signal);
    const bytes=units.map(n=>work.remember(n+".obj"));
    work.verify();tc.verify();
    // Only the fixed QuickJS runtime is cached. No model, application,
    // test data or input leaves the lifetime of the current build.
    cache[copy]={fingerprint:tc.fingerprint,bytes};
    return bytes;
  }finally{work.close()}
}
async function compile(tc,source,objects,signal){
  const work=scratch();
  try{
    for(let i=0;i<units.length;i++)work.put(units[i]+".obj",objects[i]);
    work.put("tool.c",source);work.put("quickjs.h",tc.files.get("quickjs.h"));
    tc.verify();await launch(work,path.join(bin,"cl.exe"),[...flags,"tool.c"],signal);
    work.remember("tool.obj");
    tc.verify();await launch(work,path.join(bin,"link.exe"),tc.gui?guiLink:link,signal);
    const exe=work.remember("tool.exe");
    work.verify();tc.verify();
    const offset=exe.readUInt32LE(60);
    must(exe.readUInt16LE(0)===0x5a4d&&offset+96<exe.length&&exe.readUInt32LE(offset)===0x4550&&
      exe.readUInt16LE(offset+4)===0x8664&&exe.readUInt16LE(offset+24)===0x20b&&
      exe.readUInt16LE(offset+92)===(tc.gui?2:3)&&(exe.readUInt16LE(offset+94)&0x4160)===0x4160,changed);
    return exe;
  }finally{work.close()}
}
// Release-build API. No application text or user-defined compiler input is
// accepted. A developer rebuilding the kit must audit and pin the resulting
// host digests. Neither MSVC, headers, nor development objects are shipped.
async function releaseHosts(){
  const signal=new AbortController().signal;
  const runtime=read(path.join(__dirname,"nativePortable23.c")).bytes.toString("utf8").replaceAll("\r\n","\n");
  must(sha(runtime)===portableHash,changed);
  const files=new Map();
  for(const gui of [false,true]){
    const tc=developmentKit(gui),license=tc.files.get("LICENSE");
    const [layout,panel]=gui?tc.panel.split("/* GENERATED_FORM */"):[""];
    const declarations=(gui?"#define DB_GUI 1\n":"")+array("notice",license)+"\n"+
      runtime.replace("/* GUI_LAYOUT_TYPE */",()=>layout);
    let source=tc.template.replace("/* GENERATED_PROGRAM */",()=>declarations)
      .replace("    if(execute(argc,argv))return 0;","    if(!load_program())return 3;\n    if(execute(argc,argv))return 0;");
    if(gui)source=addPanel(source,panel.replace("inputs[FIELD_COUNT],captions[FIELD_COUNT]","inputs[8],captions[8]"));
    const first=await compile(tc,source,await engineObjects(tc,signal,0),signal);
    const second=await compile(tc,source,await engineObjects(tc,signal,1),signal);
    must(first.equals(second),"固定运行库构建不可复现。");
    files.set(gui?"app-gui.bin":"app-cli.bin",first);
    files.set("LICENSE.txt",license);
  }
  for(const [name,bytes] of files)must(sha(bytes)===pins[name],"运行库摘要不符。"+name);
  return files;
}
function assemblePortable(tc,app,reference){
  // No executable sections are rewritten. This is a standard single-file
  // runtime with a length-bounded serialized application and a footer.
  tc.verify();
  const pieces=[];
  const byte=(...values)=>{
    must(values.every(n=>Number.isInteger(n)&&n>=0&&n<=255));pieces.push(Buffer.from(values));
  };
  const word=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);pieces.push(b)};
  const real=n=>{const b=Buffer.alloc(8);b.writeDoubleLE(n);pieces.push(b)};
  const string=s=>{word(s.length);pieces.push(Buffer.from(s,"utf16le"))};
  const script=s=>{const b=Buffer.from(s,"utf8");byte(2);word(b.length);pieces.push(b)};
  byte(+app.stateful,app.steps.length);
  for(const step of app.steps){
    const op=step.kind.toUpperCase();
    const native=["TRIM","CLEAN","UNIQUE","SORT","REVERSE","COUNT","STORE","APPEND"].indexOf(op);
    const guest=["UPPER","LOWER","ACCUMULATE"].indexOf(op);
    if(reference&&Object.hasOwn(textRules,op))script(textRules[op]);
    else if(native>=0)byte(0,native);
    else if(guest>=0)byte(1,guest);
    else{
      must(step.kind==="js"&&step.code.isWellFormed());
      const numeric=!reference&&numericCall(step.code);
      if(!numeric)script(step.code);
      else{
        const [sep,places,percent,factor,offset]=numeric.args;
        byte(3,numeric.kind);word(sep);byte(places+1,percent);real(factor);real(offset);
      }
    }
  }
  const gui=tc.gui;
  if(gui){
    byte(gui.fields.length,themes.indexOf(gui.theme),layouts.indexOf(gui.layout),+gui.auto);
    word(gui.separator.charCodeAt(0));
    for(const key of ["title","description","action","result"])string(gui[key]);
    for(const f of gui.fields){
      string(f.label);string(f.value.replaceAll("\n","\r\n"));
      byte(kinds.indexOf(f.kind),+f.required,+(f.min!==undefined),+(f.max!==undefined));
      real(f.min??0);real(f.max??0);byte(f.options?.length??0);
      for(const s of f.options??[])string(s);
    }
  }
  const body=Buffer.concat(pieces),footer=Buffer.alloc(16);
  must(body.length>0&&body.length<=131072);
  footer.write("DB23",0);footer.writeUInt32LE(tc.host.length,4);footer.writeUInt32LE(body.length,8);
  footer.writeUInt32LE(require("node:zlib").crc32(body),12);
  return Buffer.concat([tc.host,body,footer]);
}
class NativeMismatch extends Error{}
function invalidFields(rows,gui){
  return rows.length!==gui.fields.length||rows.some((s,i)=>{
    const f=gui.fields[i],n=s.trim();
    if((f.required&&!n)||(f.kind!=="multiline"&&/[\n\r]/.test(s)))return true;
    if(f.kind==="number"&&n)return !guiNumber.test(n)||!Number.isFinite(Number(n))||Number(n)<f.min||Number(n)>f.max;
    if(f.kind==="choice")return !f.options.includes(s);
    if(f.kind==="check")return s!=="0"&&s!=="1";
    return false;
  });
}
async function testExe(bytes,app,tests,inputs,signal,gui){
  const work=scratch(),outputs=[],states=[];
  let guiPassed=0;
  try{
    work.put("tool.exe",bytes);
    const executable=path.join(work.dir,"tool.exe");
    const output=async({input,state},rows,allowRejection=false)=>{
      const payload=rows?{fields:rows,state}:{input,state};
      const raw=await launch(work,executable,[rows?"--fields":"--json"],signal,JSON.stringify(payload),allowRejection);
      work.verify();
      if(raw===null)return null;
      const actual=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
      fields(actual,["text","state"]);
      return {text:field(actual.text),state:field(actual.state)};
    };
    for(const [i,sample] of tests.entries()){
      const actual=await output(sample);
      if(actual.text!==sample.expected||actual.state!==sample.expectedState)
        throw new NativeMismatch("原生程序第 "+(i+1)+" 项验收不一致。");
      if(gui){
        const rows=gui.fields.length===1?[sample.input]:sample.input.split(gui.separator);
        const errorCase=/^(?:输入无效|无效输入|输入错误|格式错误|invalid\b|error\b)/i.test(sample.expected.trim());
        const invalid=invalidFields(rows,gui);
        must(!invalid||errorCase,"窗口字段无法表达第 "+(i+1)+" 项有效样例。");
        const result=await output(sample,rows,errorCase&&invalid);
        if(result===null)continue;
        must(result.text===sample.expected&&result.state===sample.expectedState,
          "窗口表单第 "+(i+1)+" 项验收不一致。");
        if(!errorCase)guiPassed++;
      }
    }
    if(gui)must(guiPassed>0,"窗口需要至少一项可通过表单的有效样例。");
    if(!app.stateful){
      const raw=await launch(work,executable,gui?["--raw"]:[],signal,tests[0].input);
      work.verify();must(raw.equals(Buffer.from(tests[0].expected)),"原生文本管道复验不一致。");
    }
    for(const sample of inputs){
      const actual=await output(sample);
      const reference=await require("./core.cjs").softwareV4.run(app,sample.input,sample.state,signal);
      must(actual.text===reference.text&&actual.state===reference.state,"原生结果与隔离计算结果不一致。");
      outputs.push(actual.text);states.push(actual.state);
    }
    return {outputs,states,...(gui?{guiPassed}:{})};
  }finally{work.close()}
}
async function buildNative(raw,signal=new AbortController().signal,options={}){
  signal.throwIfAborted();
  fields(options,["trials","inputs","expectedSha256","reference","gui"]);
  const gui=options.gui===undefined?undefined:validateGui(options.gui);
  const pinned=Object.hasOwn(options,"expectedSha256");
  if(pinned)must(typeof options.expectedSha256==="string"&&/^[0-9a-f]{64}$/.test(options.expectedSha256),"需要指定发布时的程序摘要。");
  if(Object.hasOwn(options,"reference"))must(pinned&&typeof options.reference==="boolean","需要已发布的构建方式。");
  const api=require("./core.cjs").softwareV4,app=api.validate(raw);
  const trials=list(Object.hasOwn(options,"trials")?options.trials:[]).map(x=>example(x,app.stateful,true));
  const inputs=list(Object.hasOwn(options,"inputs")?options.inputs:[]).map(x=>example(x,app.stateful,false));
  const tests=[...app.tests.map(x=>example(x,app.stateful,true)),...trials];
  must(!(gui?.auto&&app.stateful),"含状态的程序需要手动确认计算。");
  const tc=installation(gui);
  must((await api.check(app,signal)).pass,"原定义没有通过隔离验收。");
  if(trials.length){
    const checked=app.stateful?trials:trials.map(({input,expected})=>({input,expected}));
    must((await api.check({...app,tests:checked},signal)).pass,"附加样例未通过隔离验收。");
  }
  signal.throwIfAborted();tc.verify();
  async function attempt(program,fallback){
    signal.throwIfAborted();tc.verify();
    const first=tc.host?assemblePortable(tc,app,fallback):await compile(tc,program.source,await engineObjects(tc,signal,0),signal);
    const second=tc.host?assemblePortable(installation(gui),app,fallback):await compile(tc,program.source,await engineObjects(tc,signal,1),signal);
    must(first.equals(second),"两次独立构建结果不同，拒绝执行。");
    if(pinned)must(sha(first)===options.expectedSha256,"重建结果与已批准的程序摘要不一致，拒绝执行。");
    const results=await testExe(first,app,tests,inputs,signal,gui);
    signal.throwIfAborted();tc.verify();
    return {compiler:tc.compiler,architecture,fingerprint:tc.fingerprint,...program,...results,...(gui?{gui}:{}),
      checks:["isolated-oracle","pinned-sources","reproducible-build","native-replay",
        ...(tc.host?["portable-host-sha256"]:[]),
        ...(fallback?["reference-rebuild"]:[]),...(gui?["win32-gui","native-fields"]:[]),...(app.stateful?[]:["utf8-stdio"]),...(inputs.length?["differential"]:[])],
      passed:tests.length,sha256:sha(first),bytes:first.length,base64:first.toString("base64")};
  }
  if(pinned)return attempt(emit(app,tc,options.reference===true),options.reference===true);
  const program=emit(app,tc);
  try{return await attempt(program,false)}
  catch(e){
    // Only an actual answer difference on the fixed acceptance suite may
    // change lowering. Never retry on a permission, execution, integrity,
    // cancellation or live-input error.
    if(!(e instanceof NativeMismatch))throw e;
    const reference=emit(app,tc,true);
    if(reference.source===program.source)throw e;
    return attempt(reference,true);
  }
}
async function runNative(app,text,signal=new AbortController().signal,state=""){
  field(text);field(state);
  const result=await buildNative(app,signal,{inputs:[state?{input:text,state}:text]});
  return {text:result.outputs[0],state:result.states[0],sha256:result.sha256,passed:result.passed};
}
// The approval layer passes the fixed project version, never a path, argv,
// title search or PID. Keep the owned child handle until the process exits.
async function openGui(app,signal=new AbortController().signal,options={}){
  fields(options,["trials","expectedSha256","reference","gui"]);
  must(Object.hasOwn(options,"gui")&&Object.hasOwn(options,"expectedSha256"),"仅可打开已核验的窗口程序。");
  const approved=options.expectedSha256;
  const result=await buildNative(app,signal,options);
  signal.throwIfAborted();
  must(result.gui&&result.sha256===approved,changed);
  const work=scratch();
  let child;
  try{
    const data=Buffer.from(result.base64,"base64");
    must(sha(data)===approved,changed);
    work.put("program.exe",data);
    const env={SystemRoot:"C:\\Windows",WINDIR:"C:\\Windows",TEMP:work.dir,TMP:work.dir,PATH:"C:\\Windows\\System32;C:\\Windows"};
    work.verify();signal.throwIfAborted();
    child=spawn(path.join(work.dir,"program.exe"),["--gui"],{cwd:work.dir,env,shell:false,windowsHide:false,stdio:"ignore"});
  }catch(error){work.close();throw error}
  const close=()=>{
    if(child.pid&&!child.killed&&child.exitCode===null&&child.signalCode===null)child.kill();
  };
  const closed=new Promise(resolve=>child.once("close",()=>{
    signal.removeEventListener("abort",close);
    // Never remove a replaced file or follow a substituted directory.
    try{work.close()}catch{}
    resolve();
  }));
  signal.addEventListener("abort",close,{once:true});
  try{
    await new Promise((resolve,reject)=>{
      child.once("spawn",resolve);
      child.on("error",()=>reject(Error("已核验的窗口程序无法启动。")));
    });
    signal.throwIfAborted();work.verify();
    return {pid:child.pid,closed,close,sha256:approved};
  }catch(error){close();await closed;throw error}
}
module.exports={describeNative,buildNative,runNative,validateGui,openGui,releaseHosts};
