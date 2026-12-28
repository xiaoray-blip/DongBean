"use strict";

// Main-process catalog. Only IDs from this table cross the launch boundary.
const fs=require("node:fs/promises");
const cp=require("node:child_process");
const path=require("node:path").win32;
const {discover,local,identity,childEnv,firefoxTarget,embedDescriptor}=require("./videoApps.cjs").scanner;

const microsoft=["Microsoft Corporation"];
const windows=["Microsoft Windows","Microsoft Corporation"];
const adobe=["Adobe Inc.","Adobe Systems Incorporated"];
const tencent=["Tencent Technology (Shenzhen) Company Limited","深圳市腾讯计算机系统有限公司","腾讯科技（深圳）有限公司"];
const kingsoft=["珠海金山办公软件有限公司","北京金山办公软件股份有限公司","Zhuhai Kingsoft Office Software Co., Ltd."];
const jetbrains=["JetBrains s.r.o."];
const catalog=new Map(), executables=new Map(), hosts=new Map();
function register(id,label,kinds,exe,publishers,options={}) {
  const spec={id,label,kinds:kinds.split(" "),exe,publishers,...options};
  catalog.set(id,spec);
  executables.set(exe,spec);
}

// Keep the established native catalog IDs for Office, Code and VMware.
register("code","VS Code","dev terminal forge pad","code.exe",microsoft);
register("word","Word","pad library record","winword.exe",microsoft,{office:true});
register("excel","Excel","data records record","excel.exe",microsoft,{office:true});
register("ppt","PowerPoint","board forge library","powerpnt.exe",microsoft,{office:true});
register("onenote","OneNote","pad record library todo","onenote.exe",microsoft);
register("outlook","Outlook","life todo talk","outlook.exe",microsoft,{office:true});
register("access","Access","records data","msaccess.exe",microsoft);
register("visio","Visio","board forge","visio.exe",microsoft);
register("project","Project","todo life","winproj.exe",microsoft);
register("wps","WPS 文字","pad record library","wps.exe",kingsoft);
register("et","WPS 表格","data records record","et.exe",kingsoft);
register("wpp","WPS 演示","board forge library","wpp.exe",kingsoft);
register("wpspdf","WPS PDF","library","wpspdf.exe",kingsoft);
register("acrobat","Adobe Acrobat","library","acrobat.exe",adobe);
register("reader","Acrobat Reader","library","acrord32.exe",adobe);
register("foxit","福昕 PDF 阅读器","library","foxitpdfreader.exe",["Foxit Software Incorporated","福建福昕软件开发股份有限公司"]);
register("sumatra","SumatraPDF","library","sumatrapdf.exe",["Krzysztof Kowalczyk"]);
register("zotero","Zotero","library record records","zotero.exe",["Corporation for Digital Scholarship"]);
register("typora","Typora","pad record","typora.exe",["Qiyun (Shanghai) Technology Co., Ltd."]);
register("obsidian","Obsidian","pad library record todo","obsidian.exe",["Dynalist Inc."],{product:"Obsidian"});
register("notion","Notion","pad todo records life","notion.exe",["Notion Labs, Inc."],{product:"Notion"});
register("evernote","Evernote","pad library record","evernote.exe",["Evernote Corporation","Bending Spoons S.p.A."]);
register("notepad","记事本","pad record","notepad.exe",windows,{system:true,original:"notepad.exe.mui"});
register("npp","Notepad++","pad dev","notepad++.exe",["Notepad++"]);
register("calc","计算器","data record","calc.exe",windows,{system:true});
register("charmap","字符映射表","pad record","charmap.exe",windows,{system:true,original:"charmap.exe.mui"});
register("paint","画图","board","mspaint.exe",windows,{system:true,original:"mspaint.exe.mui"});
register("photoshop","Photoshop","board forge","photoshop.exe",adobe);
register("illustrator","Illustrator","board forge","illustrator.exe",adobe);
register("figma","Figma","board forge","figma.exe",["Figma, Inc."],{product:"Figma"});
register("blender","Blender","board forge","blender.exe",["Blender Foundation","Stichting Blender Foundation"]);
register("krita","Krita","board","krita.exe",["Stichting Krita Foundation","Krita Foundation"]);
register("inkscape","Inkscape","board","inkscape.exe",["Software Freedom Conservancy, Inc."]);
register("drawio","draw.io","board forge","draw.io.exe",["JGraph Ltd"],{product:"draw.io"});
register("cad","AutoCAD","board forge","acad.exe",["Autodesk, Inc."]);
register("xmind","Xmind","board todo","xmind.exe",["XMind Ltd.","Xmind Ltd."],{product:"Xmind"});
register("matlab","MATLAB","dev data record","matlab.exe",["The MathWorks, Inc."]);
register("rstudio","RStudio","data dev record","rstudio.exe",["Posit Software, PBC","RStudio, PBC"]);
register("powerbi","Power BI Desktop","data records","pbidesktop.exe",microsoft);
register("dbeaver","DBeaver","records data dev","dbeaver.exe",["DBeaver Corporation"]);
register("visualstudio","Visual Studio","dev forge terminal","devenv.exe",microsoft);
register("cursor","Cursor","dev forge terminal","cursor.exe",["Anysphere, Inc."]);
register("idea","IntelliJ IDEA","dev terminal","idea64.exe",jetbrains);
register("pycharm","PyCharm","dev terminal data","pycharm64.exe",jetbrains);
register("clion","CLion","dev terminal","clion64.exe",jetbrains);
register("arduino","Arduino IDE","dev forge record","arduino ide.exe",["Arduino SA"],{product:"Arduino IDE"});
register("vmware","VMware Workstation","dev launch","vmware.exe",["Broadcom Inc","VMware, Inc."]);
register("feishu","飞书","talk life todo records","feishu.exe",["Beijing Feishu Technology Co.,Ltd.","北京飞书科技有限公司"],{original:"feishu launcher.exe"});
register("meeting","腾讯会议","talk life","wemeetapp.exe",tencent,{product:"腾讯会议"});
register("wechat","微信","talk","weixin.exe",tencent,{product:"Weixin"});
register("qqchat","QQ","talk","qq.exe",tencent,{product:"QQ"});
register("zoom","Zoom","talk life","zoom.exe",["Zoom Video Communications, Inc.","Zoom Communications, Inc."]);
register("teams","Microsoft Teams","talk life","ms-teams.exe",microsoft);
register("steam","Steam","game launch","steam.exe",["Valve Corp.","Valve Corporation"]);
register("epic","Epic Games","game launch","epicgameslauncher.exe",["Epic Games, Inc."]);
register("music","网易云音乐","player","cloudmusic.exe",["NetEase (Hangzhou) Network Co., Ltd","网易（杭州）网络有限公司"]);
register("qqmusic","QQ 音乐","player","qqmusic.exe",tencent);
register("vlc","VLC","player","vlc.exe",["VideoLAN","VideoLAN Association"]);
register("potplayer","PotPlayer","player","potplayermini64.exe",["Kakao Corp."]);
register("firefox","Firefox","web","firefox.exe",["Mozilla Corporation"]);
register("edge","Microsoft Edge","web","msedge.exe",microsoft);
register("chrome","Google Chrome","web","chrome.exe",["Google LLC"]);

// Only site-root Firefox web apps. Paths, account URLs and custom launch options
// are deliberately unsupported. Native entries win if both are installed.
function web(id,label,kinds,...names) {
  if (!catalog.has(id)) catalog.set(id,{id,label,kinds:kinds.split(" ")});
  for(const host of names) hosts.set(host,id);
}
web("notion","Notion","pad todo records life","notion.so","www.notion.so");
web("figma","Figma","board forge","figma.com","www.figma.com");
web("drawio","draw.io","board forge","app.diagrams.net","draw.io","www.draw.io");
web("feishu","飞书","talk life todo records","www.feishu.cn","feishu.cn");
web("github","GitHub","dev forge","github.com");
web("tencentdocs","腾讯文档","pad data records","docs.qq.com");
web("kdocs","金山文档","pad data records","www.kdocs.cn","kdocs.cn");
web("googledocs","Google 文档","pad data","docs.google.com");
web("gcalendar","Google 日历","life todo","calendar.google.com");
web("gmeet","Google Meet","talk life","meet.google.com");
web("trello","Trello","life todo","trello.com");
web("todoist","Todoist","todo life","todoist.com","app.todoist.com");
web("canva","Canva","board forge","www.canva.com","canva.com");
web("excalidraw","Excalidraw","board","excalidraw.com");
web("overleaf","Overleaf","record library pad","www.overleaf.com","overleaf.com");
web("scholar","Google 学术","library record","scholar.google.com");
web("chatgpt","ChatGPT","talk","chatgpt.com");
web("claude","Claude","talk","claude.ai");
web("deepseek","DeepSeek","talk","chat.deepseek.com");
web("lichess","Lichess","game","lichess.org");

const pattern=[
  "Microsoft|Adobe|Office|Word|Excel|PowerPoint|Outlook|OneNote|Visio|Access|Project|WPS|金山|腾讯|文档|福昕|Acrobat|Foxit|PDF|Zotero",
  "Notion|Obsidian|Evernote|Typora|Notepad|记事本|画图|计算器|Photoshop|Illustrator|Figma|Blender|Krita|Inkscape|draw\\.io|AutoCAD|Autodesk|Xmind",
  "MATLAB|RStudio|Power BI|DBeaver|Visual Studio|Code|Cursor|JetBrains|IntelliJ|PyCharm|CLion|Arduino|VMware|飞书|Feishu|WeMeet|Zoom|Teams|微信|Weixin|QQ",
  "Steam|Epic Games|云音乐|CloudMusic|VLC|VideoLAN|PotPlayer|Firefox|Mozilla|Edge|Chrome|GitHub|Google|谷歌|日历|Trello|Todoist|Canva|Excalidraw|Overleaf|学术|ChatGPT|Claude|DeepSeek|Lichess"
].join("|");

function configuration(only) {
  const names=only?[only]:[...executables.keys()];
  const fixed=[];
  function add(root,...relative) {
    if(!local(root)) return;
    const file=path.join(root,...relative);
    if(names.includes(path.basename(file).toLowerCase())) fixed.push(file);
  }
  for(const spec of executables.values()) if (spec.system) add(process.env.SystemRoot,"System32",spec.exe);
  for(const root of new Set([process.env.ProgramW6432,process.env.ProgramFiles,process.env["ProgramFiles(x86)"]])) {
    add(root,"Microsoft VS Code","Code.exe");
    add(root,"VMware","VMware Workstation","vmware.exe");
    for(const folder of ["Microsoft Office/root/Office16","Microsoft Office/Office16"]) {
      for(const exe of ["WINWORD.EXE","EXCEL.EXE","POWERPNT.EXE","ONENOTE.EXE","OUTLOOK.EXE","MSACCESS.EXE","VISIO.EXE","WINPROJ.EXE"]) add(root,folder,exe);
    }
  }
  add(process.env.LOCALAPPDATA,"Programs","Microsoft VS Code","Code.exe");
  return {names,fixed,pattern,work:true};
}
async function candidate(row) {
  const {file,args,publisher,original,certificate}=row;
  if (!local(file) || typeof args!=="string" || typeof original!=="string" || !/^[A-F0-9]{40}$/i.test(certificate)) return;
  const exe=path.basename(file).toLowerCase(),spec=executables.get(exe);
  if (!spec || !spec.publishers.includes(publisher)) return;
  if (original.toLowerCase()!==exe && original.toLowerCase()!==spec.original &&
      !(original==="" && spec.product && row.product===spec.product)) return;
  if (spec.system && file.toLowerCase()!==path.join(process.env.SystemRoot,"System32",exe).toLowerCase()) return;
  let target={id:spec.id,argv:spec.office?["/safe"]:[]};
  // The official Weixin shortcut uses a fixed menu marker. Drop the marker
  // instead of forwarding any shortcut-supplied arguments.
  if (args.trim() && !(row.shortcut && spec.id==="wechat" && args==="--scene=startmenu")) {
    if (exe!=="firefox.exe" || !row.shortcut) return;
    target=await firefoxTarget(args,hosts);
    if (!target) return;
  }
  const stamp=await identity(file,false,row);
  if (stamp) return {...target,file,stamp,certificate,exe};
}
async function scan(only) {
  const items=new Map();
  for (const row of await discover(configuration(only))) {
    const item=await candidate(row).catch(()=>null);
    if (!item || (only && item.exe!==only)) continue;
    const prior=items.get(item.id);
    if (!prior || (prior.profile && !item.profile)) items.set(item.id,item);
  }
  return items;
}

// Editors get an isolated empty profile. Never forward a file, a project, user
// input or the original shortcut's command line to a native application.
async function editorProfile() {
  const root=process.env.TEMP;
  if (!await identity(root,true)) throw Error("临时目录不可用");
  const folder=await fs.mkdtemp(path.join(root,"dongbean-editor-"));
  return {folder,args:["--new-window","--disable-extensions","--disable-telemetry","--skip-welcome",
    "--skip-release-notes","--user-data-dir",folder,"--extensions-dir",path.join(folder,"extensions")]};
}
function createWorkApps() {
  let cache=new Map(),pending,expires=0,opening=false;
  async function update(refresh) {
    if (pending) return pending;
    if (!refresh && Date.now()<expires) return cache;
    pending=scan().then(next=>{
      expires=Date.now()+120000;
      return cache=next;
    },()=>{
      expires=Date.now()+3000;
      return cache=new Map();
    }).finally(()=>{pending=undefined});
    return pending;
  }
  async function verified(id,stillRequested) {
    if (stillRequested()!==true) return null;
    const before=cache.get(id) || (await update(false)).get(id);
    if (pending) await pending;
    const valid=()=>JSON.stringify(cache.get(id))===JSON.stringify(before)&&stillRequested()===true;
    if (!before || !valid()) return null;
    // Verify just this executable and shortcut again, including signature,
    // profile identity, version metadata and filesystem identity.
    const app=(await scan(before.exe)).get(id);
    if (!app || JSON.stringify(before)!==JSON.stringify(app) || !valid()) return null;
    return {app,valid};
  }
  return {
    async list(refresh=false) {
      const apps=await update(refresh);
      const result=[];
      for (const {id,label,kinds} of catalog.values()) {
        const item=apps.get(id);
        if (item) result.push({id,label:label+(item.profile?" · 网页应用":""),kinds:[...kinds]});
      }
      return result;
    },
    async prepareEmbed(id,stillRequested=()=>true) {
      if (opening || !catalog.has(id) || typeof stillRequested!=="function") return null;
      // Installed site shortcuts and standalone browsers use the in-app webview.
      if (!catalog.get(id).exe || ["firefox","edge","chrome"].includes(id)) return null;
      opening=true;
      let profile,description;
      try {
        const checked=await verified(id,stillRequested);
        if (!checked || checked.app.profile) return null;
        const {app,valid}=checked;
        if (id==="code" || id==="cursor") profile=await editorProfile();
        description=await embedDescriptor(app,profile?.args||app.argv,valid,profile?.folder);
        return description;
      } catch {return null}
      finally {
        if (profile && !description) await fs.rmdir(profile.folder).catch(()=>{});
        opening=false;
      }
    },
    async open(id,stillRequested=()=>true) {
      if (opening || !catalog.has(id) || typeof stillRequested!=="function") return false;
      opening=true;
      let profile,started=false;
      try {
        const checked=await verified(id,stillRequested);
        if (!checked) return false;
        const {app,valid}=checked;
        if (id==="code" || id==="cursor") profile=await editorProfile();
        if (await identity(app.file)!==app.stamp || !valid()) return false;
        started=await new Promise(resolve=>{
          const child=cp.spawn(app.file,profile?.args || app.argv,{
            cwd:path.dirname(app.file),env:childEnv(),shell:false,windowsHide:false,stdio:"ignore"
          });
          child.once("error",()=>resolve(false));
          child.once("spawn",()=>{child.unref();resolve(true)});
        });
        return started;
      } catch {return false}
      finally {
        if (profile && !started) await fs.rmdir(profile.folder).catch(()=>{});
        opening=false;
      }
    }
  };
}
module.exports={createWorkApps};
