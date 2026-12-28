"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const space=fs.existsSync(path.resolve(__dirname,"../src/space/accountSites.ts"))?"../src/space":"../space";
const {accountSite}=require(path.resolve(__dirname,space,"accountSites.ts"));
const {embeddedSite}=require(path.resolve(__dirname,space,"embedSites.ts"));

// Offline checks only. No discovery, network calls, account access or GUI.
const expected=new Map(Object.entries({
  word:"www.microsoft365.com/launch/word?auth=2",
  excel:"www.microsoft365.com/launch/excel?auth=2",
  ppt:"www.microsoft365.com/launch/powerpoint?auth=2",
  onenote:"www.microsoft365.com/launch/onenote?auth=2",
  visio:"www.microsoft365.com/launch/visio?auth=2",
  outlook:"outlook.live.com/mail/",
  powerbi:"app.powerbi.com/",
  tencentdocs:"docs.qq.com/desktop/",
  kdocs:"www.kdocs.cn/latest",
  wps:"www.kdocs.cn/latest",
  et:"www.kdocs.cn/latest",
  wpp:"www.kdocs.cn/latest",
  googledocs:"docs.google.com/",
  gcalendar:"calendar.google.com/calendar/u/0/r",
  overleaf:"www.overleaf.com/project",
  foxit:"pdfonline.foxit.com/",
  notion:"app.notion.com/login",
  evernote:"app.evernote.com/",
  trello:"trello.com/login",
  todoist:"app.todoist.com/app/",
  feishu:"www.feishu.cn/messenger/",
  teams:"teams.microsoft.com/v2/",
  meeting:"meeting.tencent.com/user-center/",
  gmeet:"meet.google.com/",
  deepseek:"chat.deepseek.com/",
  claude:"claude.ai/new",
  figma:"www.figma.com/login",
  canva:"www.canva.com/login/",
  illustrator:"illustrator.adobe.com/",
  xmind:"app.xmind.com/",
  cad:"web.autocad.com/",
  matlab:"matlab.mathworks.com/",
  rstudio:"posit.cloud/content",
  arduino:"app.arduino.cc/sketches",
  steam:"store.steampowered.com/",
  epic:"store.epicgames.com/"
}));

test("account routes are exact catalog matches, separate from public tools",()=>{
  const catalog=fs.readFileSync(path.join(__dirname,"../electron/workApps.cjs"),"utf8");
  const ids=new Set(Array.from(catalog.matchAll(/^\s*(?:register|web)\(\s*["']([^"']+)["']/gm),m=>m[1]));
  for(const id of expected.keys())assert(ids.has(id),"unknown ID "+id);
  for(const id of ids){
    const site=accountSite(id);
    if(!expected.has(id)){assert.equal(site,undefined,id);continue}
    assert.equal(embeddedSite(id),undefined,id);
    assert.deepEqual(Object.keys(site).sort(),["detail","title","url"]);
    assert.equal(site.url,"https://"+expected.get(id),id);
    const u=new URL(site.url);
    assert.equal(u.href,site.url);
    assert.equal(u.username+u.password+u.port+u.hash,"");
    assert.equal(u.search,u.hostname==="www.microsoft365.com"?"?auth=2":"");
    assert.doesNotMatch(u.pathname,/download|signup|redirect|pricing|products/i);
    assert(site.title.trim());
    assert.match(site.detail,/登录/);
  }
});

test("lookups reject untrusted strings and return fresh immutable-by-copy entries",()=>{
  for(const id of ["","STEAM"," steam","steam ","steam?arg=x","steam\0","../steam","steam.exe",
    "https://store.steampowered.com/","__proto__","constructor","toString",[],["steam"],null,undefined,7,
    {toString(){throw Error("must not coerce")}}])assert.equal(accountSite(id),undefined);
  const a=accountSite("steam");
  a.url="https://example.invalid/";
  a.title="";
  assert.equal(accountSite("steam").url,"https://store.steampowered.com/");
  assert(accountSite("steam").title);
});

test("visible descriptions disclose service, account and device boundaries",()=>{
  for(const id of ["teams","gmeet","feishu","meeting"])
    assert.match(accountSite(id).detail,/不开放麦克风和摄像头/);
  assert.match(accountSite("meeting").title,/会议管理/);
  for(const id of ["word","excel","ppt","onenote","visio"])
    assert.match(accountSite(id).detail,/工作或学校账户/);
  for(const id of ["et","wps","wpp"])assert.match(accountSite(id).title,/金山文档/);
  for(const id of ["deepseek","claude"])assert.match(accountSite(id).detail,/提交给/);
  for(const id of ["steam","epic"])assert.match(accountSite(id).detail,/不能安装或运行游戏/);
  assert.match(accountSite("steam").detail,/仅浏览商店和社区/);
  assert.match(accountSite("arduino").detail,/无法通过 USB/);
  assert.match(accountSite("foxit").detail,/上传/);
});
