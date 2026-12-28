"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {embeddedSite}=require(fs.existsSync(path.join(__dirname,"../src/space/embedSites.ts"))?"../src/space/embedSites.ts":"../space/embedSites.ts");

const expected=new Map(Object.entries({
  code:"https://vscode.dev/",
  github:"https://github.com/explore",
  drawio:"https://app.diagrams.net/",
  excalidraw:"https://excalidraw.com/",
  photoshop:"https://photoshop.adobe.com/",
  acrobat:"https://www.adobe.com/acrobat/online/pdf-editor.html",
  reader:"https://www.adobe.com/acrobat/online/pdf-editor.html",
  wpspdf:"https://pdf.wps.cn/",
  zotero:"https://zbib.org/",
  scholar:"https://scholar.google.com/",
  zoom:"https://app.zoom.us/wc/join",
  music:"https://music.163.com/",
  qqmusic:"https://y.qq.com/",
  chatgpt:"https://chatgpt.com/",
  lichess:"https://lichess.org/"
}));

test("check every native and web app ID without launching or scanning applications",()=>{
  const source=fs.readFileSync(path.join(__dirname,"../electron/workApps.cjs"),"utf8");
  const ids=new Set(Array.from(source.matchAll(/^\s*(?:register|web)\(\s*["']([^"']+)["']/gm),m=>m[1]));
  assert(ids.size>=77,"incomplete source catalog");
  for(const id of expected.keys())assert(ids.has(id),id);
  for(const id of ids) {
    const site=embeddedSite(id);
    if(!expected.has(id)){assert.equal(site,undefined,id);continue}
    assert.equal(site.url,expected.get(id),id);
    assert(site.title.trim()&&site.detail.trim());
    const u=new URL(site.url);
    assert.equal(u.protocol,"https:");
    assert.equal(u.username+u.password+u.search+u.hash+u.port,"");
    assert(!/login|auth|signup|download|redirect/i.test(u.pathname));
    assert.equal(u.href,site.url);
  }
});

test("IDs are literal, immutable lookups, including untyped IPC data",()=>{
  for(const id of ["","CODE"," code","code ","code/../code","code?path=x","code\0","__proto__",
    "constructor","toString","https://vscode.dev/","gitHub",["code"],null,undefined,{},123,
    {toString(){throw Error("must not coerce")}}])assert.equal(embeddedSite(id),undefined);
  const result=embeddedSite("code");
  result.url="https://untrusted.invalid/";
  result.title="";
  assert.equal(embeddedSite("code").url,expected.get("code"));
  assert(embeddedSite("code").title);
});

test("limited features are identified in the visible metadata",()=>{
  for(const id of ["acrobat","reader","photoshop","wpspdf"])assert.match(embeddedSite(id).detail,/上传/);
  assert.match(embeddedSite("zotero").title,/ZoteroBib/);
  assert.match(embeddedSite("zoom").detail,/麦克风/);
});
