"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),path=require("node:path");
const root=path.resolve(__dirname,"..");
const esbuild=require(path.join(root,"node_modules/esbuild"));
const js=esbuild.buildSync({entryPoints:[path.join(root,"src/space/videoSources.ts")],write:false,bundle:true,platform:"node",format:"cjs",external:["react","../lib/store"]});
const mod={exports:{}};
new Function("module","require",js.outputFiles[0].text)(mod,id=>["react","../lib/store"].includes(id)?{}:require(id));
const {rankVideo}=mod.exports;
function pick(title="看视频",apps=[],favs=[],prefs={},learn=false,privacyMode=false){
 return rankVideo(title,apps,{privacyMode,homeBrowseLibrary:{items:favs.map((href,i)=>({href,addedAt:i,kind:"favorite"}))},
  homeBrowsePrefs:{hostCooldownUntil:{},hostBlockedAt:{},hostAffinity:{},...prefs}},learn,50)[0];
}
const webapp=[{id:"bili",kind:"webapp"}],native=[{id:"qq",kind:"native"}];
test("explicit service precedes topic, app and favorites",()=>{
 for(const [title,id] of Object.entries({"看YouTube上的编程视频":"youtube","优酷追剧":"youku","在腾讯视频看视频":"qq","B站看游戏直播":"bili","在爱奇艺看纪录片":"iqiyi","刷抖音":"douyin","用芒果TV追剧":"mgtv","看Twitch直播":"twitch","看Netflix":"netflix","看迪士尼+":"disney"})){
  assert.equal(pick(title,webapp,["https://v.qq.com/"]).id,id,title);
 }
});
test("native app, installed web app, private mode, local and web-only",()=>{
 assert.equal(pick("看视频",webapp).installed,"webapp");
 assert.equal(pick("看视频",webapp).mode,"web");
 assert.equal(pick("看视频",native).installed,"native");
 assert.equal(pick("看视频",native).mode,"web");
 assert.equal(pick("用网页看视频",native).mode,"web");
 assert.equal(pick("看视频",native,[],{},false,true).id,"local");
 for(const t of ["听歌","看本地视频","打开离线电影"])assert.equal(pick(t,native).mode,"local");
});
test("installed clients and PWAs only select the platform, including explicit app requests",()=>{
 for(const [apps,title,url] of [
  [native,"用腾讯视频客户端看视频","https://v.qq.com/"],
  [webapp,"用已装应用打开B站","https://www.bilibili.com/"],
  [webapp,"用B站客户端看编程教学","https://www.bilibili.com/v/tech/"]
 ]){
   const s=pick(title,apps);
   assert.equal(s.mode,"web");
   assert.equal(s.url,url);
   assert.equal(s.installed,apps[0].kind);
 }
 for(const title of ["不联网看B站","离线播放腾讯视频"]){
   assert.equal(pick(title,[...native,...webapp]).id,"local");
 }
});
test("favorite links contribute platform only, never query text, secrets or arbitrary hosts",()=>{
 const q=pick("看视频",webapp,["https://v.qq.com/x/cover/abc?token=secret#extra"]);
 assert.equal(q.url,"https://v.qq.com/");
 for(const href of ["https://v.qq.com.evil.invalid/","https://u:p@v.qq.com/","http://v.qq.com","file:///v.qq.com"]){
   assert.equal(pick("看视频",webapp,[href]).id,"bili");
 }
});
test("blocked sites, cooldown and gated affinity",()=>{
 for(const key of ["hostBlockedAt","hostCooldownUntil"]){
   assert.notEqual(pick("看视频",webapp,["https://www.bilibili.com/"],{[key]:{"bilibili.com":60}}).id,"bili");
 }
 const p={hostAffinity:{"v.qq.com":1.3}};
 assert.equal(pick("看视频",webapp,[],p,true).id,"qq");
 assert.equal(pick("看视频",webapp,[],p,false).id,"bili");
});
test("topic picks a suitable service and channel",()=>{
 assert.equal(pick("看纪录片").url,"https://www.bilibili.com/documentary/");
 assert.equal(pick("看游戏直播").id,"huya");
 assert.equal(pick("刷短视频").id,"douyin");
});
