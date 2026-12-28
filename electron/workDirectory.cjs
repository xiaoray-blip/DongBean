"use strict";
// One public directory per supported subject. No renderer-supplied URL, text,
// credentials or headers are passed to the network layer.
const entries=new Map();
function add(tags,href,paths,kind="docs"){
 for(const tag of tags)entries.set(tag,{href,paths,kind});
}
const paper=/^\/abs\/\d{4}\.\d{4,5}(?:v\d+)?$/;
add(["学术论文 引文检索"],"https://arxiv.org/list/cs/recent",paper,"arxiv");
add(["中文写作 笔记整理"],"https://www.markdownguide.org/basic-syntax/",/^\/(?:getting-started|cheat-sheet|extended-syntax|hacks|tools)\/$/);
add(["编程开发 开源项目"],"https://developer.mozilla.org/zh-CN/docs/Web",/^\/zh-CN\/docs\/Web\/(?:JavaScript|CSS|HTML|API|HTTP|SVG|Accessibility|Performance|Security|WebAssembly)\/?$/,"mdn");
add(["Python 数据处理","开发工具 文本处理"],"https://docs.python.org/zh-cn/3/",/^\/zh-cn\/3\/(?:tutorial|library|reference|howto|using|faq)\/(?:index\.html)?$/);
add(["数据库 表结构设计"],"https://www.sqlite.org/docs.html",/^\/(?:lang|quickstart|whentouse|datatype3|queryplanner|cli|foreignkeys|fts5)\.html$/);
add(["数据分析 图表实例"],"https://pandas.pydata.org/docs/",/^\/docs\/(?:getting_started|user_guide|reference)\/index\.html$/);
add(["命令行 脚本参考"],"https://learn.microsoft.com/zh-cn/powershell/",/^\/zh-cn\/powershell\/(?:module|scripting)\/[\w/-]+$/);
add(["图书 文献管理"],"https://www.zotero.org/support/zh/start",/^\/support\/zh\/[a-z_]+$/);
add(["绘图 三维建模 配色","三维建模 材质渲染"],"https://docs.blender.org/manual/zh-hans/latest/",/^\/manual\/zh-hans\/latest\/(?:getting_started|modeling|sculpt_paint|render|animation|editors|scene_layout)\/index\.html$/);
add(["游戏设计 开发教程"],"https://docs.godotengine.org/zh-cn/stable/",/^\/zh-cn\/stable\/(?:getting_started|tutorials)\/[\w/-]+\.html$/);
add(["视频剪辑 学习 时间轴"],"https://docs.blender.org/manual/zh-hans/latest/editors/video_sequencer/index.html",
  /^\/manual\/zh-hans\/latest\/editors\/video_sequencer\/[\w/-]+\.html$/);
const cache=new Map();
function plain(text){
 return text.replace(/<[^>]{1,200}>/g," ").replace(/&amp;/g,"&").replace(/&quot;/g,'"')
  .replace(/&#39;/g,"'").replace(/&(?:lt|gt|nbsp);/g," ").replace(/\s+/g," ").trim().replace(/^title:\s*/i,"").slice(0,180);
}
function papers(html){
 const rows=[];
 for(const block of html.split(/<dt\b[^>]{0,250}>/i).slice(1,64)){
   const href=block.match(/<a\s[^>]{0,320}?\bhref\s*=\s*["'](?:https:\/\/arxiv\.org)?(\/abs\/[\d.v]+)["']/i)?.[1];
   const title=block.match(/<div\b[^>]{0,200}class=['"][^'"]{0,100}\blist-title\b[^'"]{0,100}['"][^>]*>([\s\S]{1,1400}?)<\/div>/i)?.[1];
   if(href&&title)rows.push({href,text:title});
 }
 return rows;
}
async function directoryResults({anchors,excludeHosts,signal},{politeFetchText,analyzeDiscoveryHtml,isDiscoveryUrl}){
 if(signal.aborted||!Array.isArray(anchors)||!Array.isArray(excludeHosts))return [];
 if(anchors.some(v=>typeof v!=="string"||/\s/u.test(v)))return [];
 const entry=entries.get(anchors.join(" "));
 if(!entry)return [];
 const {href,paths,kind}=entry;
 const base=new URL(href);
 const host=base.hostname.replace(/^www\./,"");
 if(excludeHosts.some(raw=>{
   const h=raw.toLowerCase().replace(/^www\./,"").replace(/\.$/,"");
   return host===h||host.endsWith("."+h);
 }))return [];
 const cached=cache.get(href);
 if(cached?.until>Date.now())return cached.rows;
 const rows=[];
 try{
   const html=await politeFetchText(href,0,{signal,requireRobots:true,retries:0,timeoutMs:9300,maxBodyBytes:1200000,
     allowRedirect:next=>new URL(next).origin===base.origin&&!new URL(next).username&&!new URL(next).password});
   if(signal.aborted)return [];
   const list=kind==="arxiv"?papers(html):analyzeDiscoveryHtml(html,href,{expanded:true}).links;
   for(const row of list){
     if(!row.href||!row.text||row.auxiliary||!URL.canParse(row.href,href))continue;
     const u=new URL(row.href,href);
     if(u.origin!==base.origin||u.username||u.password||u.search||u.hash||u.href===href||!paths.test(u.pathname)||
        rows.some(x=>x.href===u.href))continue;
     // The generic directory ranker discards all "developer" subdomains as
     // infrastructure. MDN has a finite set of exact public chapter paths above.
     if(kind!=="mdn"&&!isDiscoveryUrl(u.href))continue;
     const title=plain(row.text);
     if(title.length<2)continue;
     rows.push({href:u.href,title,blurb:base.hostname+" · "+title});
     if(rows.length===3)break;
   }
 }catch{if(signal.aborted)return []}
 if(signal.aborted)return [];
 cache.set(href,{until:Date.now()+(rows.length?300000:35000),rows});
 return rows;
}
module.exports={directoryResults};

