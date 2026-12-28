import {useMemo} from "react";
import type {Board,Cell} from "../lib/living";
import {loadState,type UserState} from "../lib/store";
import {OFFICIAL_SITE_REGISTRY} from "../lib/officialSiteRegistry";

type App={id:string;kind:"native"|"webapp"};
type Service={id:string;name:string;host:string;match:RegExp;topic?:RegExp};
export type Source={id:string;name:string;url:string;reason:string;installed?:App["kind"];mode:"web"|"local"};
export type Choices={sources:Source[];pending:boolean};
function platform(id:string,key:string,match:RegExp,topic?:RegExp):Service{
 const site=OFFICIAL_SITE_REGISTRY.find(s=>s.id===key)!;
 return {id,match,topic,name:site.title,host:site.host};
}
const services:Service[]=[
 platform("bili","bilibili",/哔哩|哔站|b\s*站|bili/i,/动漫|番剧|追番|看番|科普|网课|教学|教程|纪录片/),
 platform("qq","qq-video",/腾讯视频|qq视频|v\.qq\.com|tencent video/i,/追剧|影视|看剧|电视剧|电影/),
 platform("iqiyi","iqiyi",/爱奇艺|iqiyi/i,/影视|追剧|电影/),
 platform("youku","youku",/优酷|youku/i,/看剧|剧集/),
 platform("mgtv","mango",/芒果|湖南卫视|mgtv|mango\s*tv/i,/综艺/),
 platform("douyin","douyin",/抖音|douyin/i,/短视频|刷视频/),
 platform("kuaishou","kuaishou",/快手|kuaishou/i,/短视频/),
 {id:"xigua",name:"西瓜视频",host:"www.ixigua.com",match:/西瓜视频|ixigua/i},
 {id:"huya",name:"虎牙直播",host:"www.huya.com",match:/虎牙|huya/i,topic:/游戏直播|看直播/},
 {id:"douyu",name:"斗鱼直播",host:"www.douyu.com",match:/斗鱼|douyu/i,topic:/游戏直播|看直播/},
 platform("youtube","youtube",/you\s*tube|youtu\.be|油管/i),
 platform("netflix","netflix",/奈飞|网飞|netflix/i),
 {id:"acfun",name:"AcFun",host:"www.acfun.cn",match:/a\s*站|acfun/i},
 {id:"sohu",name:"搜狐视频",host:"tv.sohu.com",match:/搜狐视频/},
 {id:"migu",name:"咪咕视频",host:"www.miguvideo.com",match:/咪咕视频/},
 {id:"yang",name:"央视频",host:"www.yangshipin.cn",match:/央视频/},
 {id:"tiktok",name:"TikTok",host:"www.tiktok.com",match:/tiktok/i},
 {id:"twitch",name:"Twitch",host:"www.twitch.tv",match:/twitch/i},
 {id:"vimeo",name:"Vimeo",host:"vimeo.com",match:/vimeo/i},
 {id:"hulu",name:"Hulu",host:"www.hulu.com",match:/hulu/i},
 {id:"disney",name:"Disney+",host:"www.disneyplus.com",match:/迪士尼\+|disney/i},
 {id:"prime",name:"Prime Video",host:"www.primevideo.com",match:/prime\s*video/i},
 {id:"apple",name:"Apple TV",host:"tv.apple.com",match:/apple\s*tv/i},
 {id:"hbo",name:"HBO Max",host:"www.hbomax.com",match:/hbo/i}
];
export const files:Source={id:"local",mode:"local",name:"本地影音",url:"",reason:"咚豆内置播放器"};
const bare=(h:string)=>h.toLowerCase().replace(/^www\./,"");
function belongs(domain:string,h:string){
 return h===domain||h.endsWith("."+domain);
}
const preferLocal=/本地|本机|离线|硬盘|下载的|文件夹|不联网|听歌|听音乐|音乐播放|听播客|听书|音频|录音/;
const offlineOnly=/不联网|不要联网|不用网络|只看本地|仅限本地|仅本地|离线播放|离线观看/;
type Profile=Pick<UserState,"homeBrowsePrefs"|"homeBrowseLibrary"|"privacyMode">;
export function rankVideo(title:string,apps:App[],profile:Profile,learn:boolean,now=Date.now()):Source[]{
 if(profile.privacyMode||offlineOnly.test(title))return [files];
 const prefs=profile.homeBrowsePrefs;
 const favorites=profile.homeBrowseLibrary.items.filter(item=>item.kind==="favorite").sort((a,b)=>b.addedAt-a.addedAt);
 const ranked:{source:Source;score:number}[]=[];
 const specified=services.find(s=>s.match.test(title));
 for(const s of services){
   const domain=bare(s.host),hosts=[domain,s.host];
   if(hosts.some(h=>prefs.hostBlockedAt[h]!=null||(prefs.hostCooldownUntil[h]||0)>now))continue;
   const named=s.match.test(title),topic=!!s.topic?.test(title);
   const app=apps.find(a=>a.id===s.id);
   const favorite=favorites.findIndex(f=>{
     try{
       const u=new URL(f.href);
       return u.protocol==="https:"&&!u.username&&!u.password&&belongs(domain,u.hostname)&&
        prefs.hostBlockedAt[bare(u.hostname)]==null&&!(prefs.hostCooldownUntil[bare(u.hostname)]>now);
     }catch{return false}
   });
   const affinity=learn?(prefs.hostAffinity[domain]??prefs.hostAffinity[s.host]??.5):.5;
   const score=(named?10000:0)+(topic?1250:0)+(favorite<0?0:900-Math.min(favorite,100))+
    (app?.kind==="native"?440:app?410:0)+Math.max(-500,Math.min(640,(affinity-.5)*1000));
   const reason=named?"按你的安排":topic?"匹配观看内容":favorite>=0?"来自你的收藏":
    app?"按本机应用匹配":affinity>.5?"按你的偏好":"在线视频";
   // Always enter a public, known site. Never send a transcript or a saved link's parameters.
   const channel=s.id==="bili"?/纪录片/.test(title)?"/documentary/":/科技|科普|编程|数码/.test(title)?"/v/tech/":/热门/.test(title)?"/v/popular/all/":"/":"/";
   const url="https://"+s.host+channel;
   // Installed clients and PWAs affect ranking only. Playback stays in the embedded guest.
   ranked.push({score,source:{id:s.id,name:s.name,url,mode:"web",reason,installed:app?.kind}});
 }
 const order=ranked.sort((a,b)=>b.score-a.score).map(x=>x.source);
 if(specified&&!order.some(s=>s.id===specified.id))return [{...files,reason:"指定站点已暂停推荐"},...order];
 return preferLocal.test(title)&&!specified?[files,...order]:[...order,files];
}
const recentBySession=new Map<string,string>();
export function rememberSource(key:string,id:string){
 recentBySession.set(key,id);
}
export function useVideoSources(board:Board|undefined,safe:boolean,learn:boolean){
 const hasPlayer=board?.design.cells.some(c=>c.kind==="player");
 const key=board?.id||"";
 // Installed apps are offered through the task's permission-scoped resource bar.
 const snapshot=useMemo(()=>hasPlayer&&!safe?loadState():undefined,[key,hasPlayer,safe]);
 return (cell:Cell):Choices=>{
   if(safe)return {pending:false,sources:[files]};
   if(!snapshot||snapshot.privacyMode)return {pending:false,sources:[files]};
   const text=cell.title==="影音"&&board?.design.cells.length===1?board.design.title:cell.title;
   const previous=recentBySession.get(key+"|"+cell.id);
   const sources=rankVideo(text,[],snapshot,learn);
   const index=sources.findIndex(s=>s.id===previous);
   if(index>0)sources.unshift({...sources.splice(index,1)[0],reason:"本次选择"});
   return {pending:false,sources};
 };
}
