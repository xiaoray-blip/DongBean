"use strict";

// Main-process only. The renderer never receives shortcut contents, profiles or paths.
const fs = require("node:fs/promises");
const path = require("node:path").win32;
const cp = require("node:child_process");
const {createHash} = require("node:crypto");
const sites = {
  bili:    ["www.bilibili.com", "bilibili.com"],
  qq:      ["v.qq.com"],
  iqiyi:   ["www.iqiyi.com", "iqiyi.com"],
  youku:   ["www.youku.com", "youku.com"],
  mgtv:    ["www.mgtv.com", "mgtv.com"],
  douyin:  ["www.douyin.com", "douyin.com"],
  kuaishou:["www.kuaishou.com", "kuaishou.com"],
  xigua:   ["www.ixigua.com", "ixigua.com"],
  youtube: ["www.youtube.com", "youtube.com"],
  netflix: ["www.netflix.com", "netflix.com"],
  huya:    ["www.huya.com", "huya.com"],
  douyu:   ["www.douyu.com", "douyu.com"]
};
const native = {
  "bilibili.exe": ["bili", "上海宽娱数码科技有限公司", "上海幻电信息科技有限公司", "Shanghai Kuanyu Digital Technology Co., Ltd."],
  "qqlive.exe": ["qq", "Tencent Technology (Shenzhen) Company Limited", "深圳市腾讯计算机系统有限公司", "腾讯科技（深圳）有限公司"],
  "qyclient.exe": ["iqiyi", "北京爱奇艺科技有限公司", "Beijing Qiyi Century Science & Technology Co., Ltd.", "北京奇艺世纪科技有限公司"],
  "iqiyi.exe": ["iqiyi", "北京爱奇艺科技有限公司", "北京奇艺世纪科技有限公司"],
  "youku.exe": ["youku", "优酷信息技术（北京）有限公司", "合一信息技术（北京）有限公司"],
  "mgtv.exe": ["mgtv", "湖南快乐阳光互动娱乐传媒有限公司"],
  "douyin.exe": ["douyin", "北京微播视界科技有限公司", "北京字节跳动科技有限公司", "北京抖音科技有限公司"],
  "kuaishou.exe": ["kuaishou", "北京快手科技有限公司", "北京达佳互联信息技术有限公司"],
  "huya.exe": ["huya", "广州虎牙信息科技有限公司"],
  "douyu.exe": ["douyu", "武汉斗鱼网络科技有限公司"]
};
const browsers = {
  "firefox.exe":"Mozilla Corporation",
  "chrome_proxy.exe":"Google LLC", "msedge_proxy.exe":"Microsoft Corporation"
};
const hosts = new Map(), appIds = new Map();
for (const [id, names] of Object.entries(sites)) for (const name of names) {
  hosts.set(name, id);
  // Chromium standalone apps whose manifest ID is exactly the site root.
  const hex = createHash("sha256").update("https://"+name+"/").digest("hex").slice(0,32);
  appIds.set(hex.replace(/./g, ch => String.fromCharCode(97+parseInt(ch,16))), id);
}

// Fixed script, no command interpolation. Only matching shortcuts and App Paths
// registrations are examined. Ignore links, network targets and filesystem aliases.
const scanScript = String.raw`
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
$config = [Console]::In.ReadToEnd() | ConvertFrom-Json
$names = $config.names
$limit=if ($config.work) {96} else {36}
$known = @{}
$found = [Collections.Generic.List[object]]::new()
function normal([string]$file) {
  if ($file -notmatch '^[A-Za-z]:\\[^:*?"<>|/]+$' -or $file.Length -gt 512 -or [IO.Path]::GetFullPath($file) -ne $file) {return $false}
  if ([IO.DriveInfo]::new($file.Substring(0,3)).DriveType -ne 'Fixed') {return $false}
  for ($part=$file; $part; $part=[IO.Path]::GetDirectoryName($part)) {
    if ([IO.File]::GetAttributes($part) -band [IO.FileAttributes]::ReparsePoint) {return $false}
  }
  return $true
}
function inspect([string]$file,[string]$argsText,[bool]$shortcut) {
  try {
    $base=[IO.Path]::GetFileName($file)
    if ($names -notcontains $base -or $argsText.Length -gt 1024 -or $known.Count -ge $limit) {return}
    if (!$known.ContainsKey($file)) {
      if (!(normal $file) -or ![IO.File]::Exists($file)) {return}
      $known[$file]=$null
      $before=[IO.FileInfo]::new($file)
      $mtime=$before.LastWriteTimeUtc.Ticks
      $length=$before.Length
      $sig=Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $file
      if ($sig.Status -ne 'Valid' -or !$sig.SignerCertificate) {return}
      $info=[Diagnostics.FileVersionInfo]::GetVersionInfo($file)
      $orig=[string]$info.OriginalFilename
      if (!$config.work -and $orig -ne $base) {return}
      $after=[IO.FileInfo]::new($file)
      if ($after.LastWriteTimeUtc.Ticks -ne $mtime -or $after.Length -ne $length) {return}
      $known[$file]=@{publisher=$sig.SignerCertificate.GetNameInfo(0,$false); certificate=$sig.SignerCertificate.Thumbprint; modified=[string]$mtime; bytes=[string]$length; original=$orig; product=[string]$info.ProductName}
    }
    $s=$known[$file]
    if ($s -and $found.Count -lt (2*$limit)) {
      $found.Add(@{file=$file; publisher=$s.publisher; certificate=$s.certificate; args=$argsText; shortcut=$shortcut; modified=$s.modified; bytes=$s.bytes; original=$s.original; product=$s.product})
    }
  } catch {}
}
foreach ($path in $config.fixed) {inspect $path "" $false}
foreach ($key in @("HKEY_CURRENT_USER\Software","HKEY_LOCAL_MACHINE\Software","HKEY_LOCAL_MACHINE\Software\WOW6432Node")) {
  foreach ($n in $names) {
    if (!$config.work -and $n -match '^(firefox|msedge_proxy|chrome_proxy)\.') {continue}
    try {
      $p=[Microsoft.Win32.Registry]::GetValue("$key\Microsoft\Windows\CurrentVersion\App Paths\$n","",$null)
      if ($p) {inspect $p.Trim('"') "" $false}
    } catch {}
  }
}
$shell=New-Object -ComObject WScript.Shell
$pattern=$config.pattern
function visit([string]$folder,[int]$depth) {
  try {
    if (!(normal $folder)) {return}
    foreach ($lnk in [IO.Directory]::EnumerateFiles($folder,'*.lnk')) {
      if ([IO.Path]::GetFileName($lnk) -notmatch $pattern) {continue}
      try {
        if (!(normal $lnk)) {continue}
        $link=$shell.CreateShortcut($lnk)
        inspect $link.TargetPath $link.Arguments $true
      } catch {}
    }
    if ($depth -gt 0) {
      foreach ($dir in [IO.Directory]::EnumerateDirectories($folder)) {
        if ([IO.Path]::GetFileName($dir) -match "$pattern|firefox|edge|chrome|应用|apps|视频|tencent|腾讯") {visit $dir ($depth-1)}
      }
    }
  } catch {}
}
foreach ($loc in @('Programs','CommonPrograms')) {visit ([Environment]::GetFolderPath($loc)) 2}
[Console]::Write((ConvertTo-Json -InputObject $found.ToArray() -Compress))
`;

function local(file) {
  return typeof file === "string" && /^[a-z]:\\[^:"<>|*?/\x00-\x1f]+$/i.test(file) &&
    !/[. ](?:\\|$)/.test(file) && path.normalize(file) === file;
}
async function identity(file, folder=false, signed) {
  if (!local(file) || (await fs.realpath(file)).toLowerCase() !== file.toLowerCase()) return;
  const st = await fs.lstat(file,{bigint:true});
  if (st.isSymbolicLink() || !(folder ? st.isDirectory() : st.isFile() && st.size>0n)) return;
  // FileInfo uses 100 ns ticks since 0001, Node uses nanoseconds since 1970.
  if (signed && (String(st.size)!==signed.bytes || String(st.mtimeNs/100n+621355968000000000n)!==signed.modified)) return;
  return [st.dev,st.ino,folder ? "" : st.size,folder ? "" : st.mtimeNs].join("/");
}
const videoScan = {
  names:[...Object.keys(native),...Object.keys(browsers)],
  pattern:"bilibili|哔哩|腾讯视频|qqlive|爱奇艺|iqiyi|优酷|youku|芒果tv|mgtv|抖音|douyin|快手|kuaishou|西瓜视频|ixigua|youtube|netflix|奈飞|虎牙|huya|斗鱼|douyu",
  fixed:[],work:false
};
async function discover(config=videoScan) {
  const root = process.env.SystemRoot;
  if (process.platform !== "win32" || !/^[a-z]:\\windows$/i.test(root)) return [];
  const exe=path.join(root,"System32","WindowsPowerShell","v1.0","powershell.exe");
  if (!await identity(exe)) return [];
  return new Promise((resolve,reject)=>{
    const child=cp.execFile(exe,["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",
      Buffer.from(scanScript,"utf16le").toString("base64")],{
      cwd:path.dirname(exe),windowsHide:true,shell:false,timeout:config.work?18000:9000,maxBuffer:262144,encoding:"utf8",
      env:{...childEnv(),PSModulePath:path.join(path.dirname(exe),"Modules")}
    },(err,output)=>{
      if (err) return reject(new Error("视频应用检测未完成"));
      try { resolve(JSON.parse(output)) } catch { reject(new Error("无法识别检测结果")) }
    });
    child.stdin.on("error",()=>{});
    child.stdin.end(JSON.stringify(config));
  });
}
function childEnv() {
  const env={};
  for (const key of ["SystemRoot","SystemDrive","WINDIR","USERPROFILE","APPDATA","LOCALAPPDATA","TEMP","TMP",
    "PROGRAMDATA","ProgramFiles","ProgramFiles(x86)","USERNAME","COMPUTERNAME","HOMEDRIVE","HOMEPATH"]) {
    if(process.env[key]) env[key]=process.env[key];
  }
  env.PATH=path.join(process.env.SystemRoot,"System32");
  return env;
}
async function firefoxTarget(args,lookup) {
  const match=/^"-taskbar-tab" "([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})" "-new-window" "(https:\/\/([a-z0-9.]+)\/?)" "-profile" "([^"]+)" "-container" "0" *$/i.exec(args);
  if (!match || !process.env.APPDATA) return;
  const [,uuid,url,host,folder]=match;
  const id=lookup.get(host.toLowerCase());
  const root=path.join(process.env.APPDATA,"Mozilla","Firefox","Profiles");
  if (!id || !local(folder) || path.dirname(folder).toLowerCase()!==root.toLowerCase()) return;
  const profile=await identity(folder,true);
  if (!profile) return;
  return {id,profile,argv:["-taskbar-tab",uuid,"-new-window",url,"-profile",folder,"-container","0"]};
}
async function candidate(row) {
  const {file,publisher,certificate,args,shortcut}=row;
  if (!local(file) || typeof args!=="string" || !/^[0-9A-F]{40}$/i.test(certificate)) return;
  const name=path.basename(file).toLowerCase();
  let id, argv=[], profile, kind="native";
  if (Object.hasOwn(native,name)) {
    const [key,...publishers]=native[name];
    if (!publishers.includes(publisher) || args.trim()) return;
    id=key;
  } else {
    if (!shortcut || !Object.hasOwn(browsers,name) || browsers[name]!==publisher) return;
    kind="webapp";
    if (name==="firefox.exe") {
      const target=await firefoxTarget(args,hosts);
      if (!target) return;
      ({id,profile,argv}=target);
    } else {
      const match=/^(?:--profile-directory=Default|"--profile-directory=(Default|Profile \d{1,3})") --app-id=([a-p]{32}) *$/.exec(args);
      if (!match || !(id=appIds.get(match[2]))) return;
      argv=["--profile-directory="+(match[1]||"Default"),"--app-id="+match[2]];
    }
  }
  const stamp=await identity(file,false,row);
  if (stamp) return {id,kind,file,argv,stamp,certificate,profile};
}
// Main-process only. Do not send these fields to the renderer. The window
// owner must check verify() immediately before creating its own child process.
async function embedDescriptor(item,args,valid,profileDir) {
  if (!local(item.file) || item.profile || item.kind==="webapp") return null;
  const {id,file,stamp,certificate}=item;
  const profileStamp=profileDir?await identity(profileDir,true):undefined;
  if (profileDir && !profileStamp) return null;
  let discarded=false;
  async function verify() {
    try {
      if (discarded || valid()!==true) return false;
      if (profileDir && await identity(profileDir,true)!==profileStamp) return false;
      return await identity(file)===stamp && !discarded && valid()===true;
    } catch {return false}
  }
  async function discard() {
    if (discarded) return;
    discarded=true;
    // Only remove the same empty, unused editor directory we created.
    // Never recursively remove a profile that the editor has started using.
    if (profileDir && await identity(profileDir,true).catch(()=>null)===profileStamp)
      await fs.rmdir(profileDir).catch(()=>{});
  }
  if (!await verify()) return null;
  const description={
    id,kind:"native",file,args:Object.freeze([...args]),cwd:path.dirname(file),
    env:Object.freeze(childEnv()),stamp,certificate,...(profileDir?{profileDir}:{})
  };
  Object.defineProperties(description,{verify:{value:verify},discard:{value:discard}});
  return Object.freeze(description);
}
function createVideoApps() {
  let cache=new Map(), pending, expires=0, opening=false;
  async function update(refresh) {
    if (pending) return pending;
    if (!refresh && Date.now()<expires) return cache;
    pending=(async()=>{
      const next=new Map();
      try {
        for (const row of await discover()) {
          const app=await candidate(row).catch(()=>null);
          if (app && (!next.has(app.id) || (next.get(app.id).kind==="webapp" && app.kind==="native"))) next.set(app.id,app);
        }
        expires=Date.now()+60000;
      } catch {expires=Date.now()+3000}
      cache=next;
      return next;
    })().finally(()=>{pending=undefined});
    return pending;
  }
  return {
    async list(refresh=false) {
      return [...(await update(refresh)).values()].map(({id,kind})=>({id,kind}));
    },
    async prepareEmbed(id,stillRequested=()=>true) {
      if (opening || typeof id!=="string" || !Object.hasOwn(sites,id) || typeof stillRequested!=="function") return null;
      opening=true;
      try {
        if (stillRequested()!==true) return null;
        const before=cache.get(id);
        if (pending) await pending;
        if (stillRequested()!==true) return null;
        const app=(await update(true)).get(id);
        if (!app || app.kind!=="native" || (before && JSON.stringify(before)!==JSON.stringify(app))) return null;
        const valid=()=>JSON.stringify(cache.get(id))===JSON.stringify(app)&&stillRequested()===true;
        return await embedDescriptor(app,app.argv,valid);
      } catch {return null}
      finally {opening=false}
    },
    async open(id,stillRequested=()=>true) {
      if (opening || typeof id!=="string" || !Object.hasOwn(sites,id)) return false;
      opening=true;
      try {
        const before=cache.get(id);
        if (pending) await pending;
        const app=(await update(true)).get(id);
        if (!app || (before && JSON.stringify(before)!==JSON.stringify(app)) || await identity(app.file)!==app.stamp) return false;
        if (!stillRequested()) return false;
        return await new Promise(resolve=>{
          const child=cp.spawn(app.file,app.argv,{cwd:path.dirname(app.file),env:childEnv(),stdio:"ignore",shell:false,windowsHide:false});
          child.once("error",()=>resolve(false));
          child.once("spawn",()=>{child.unref();resolve(true)});
        });
      } catch {return false}
      finally {opening=false}
    }
  };
}
// Internal main-process helpers. Never register these directly on an IPC channel.
module.exports={createVideoApps, scanner:{discover,local,identity,childEnv,firefoxTarget,embedDescriptor}};
