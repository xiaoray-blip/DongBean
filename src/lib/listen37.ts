import {cautious,clock,normalizeHours,secrets,stopGuide} from "./dayV2";
import {step36} from "./draft36";
import type {Kind} from "./living";

type When={day?:number;at?:string;approx?:boolean};
export type Event37=When&{label:string;kind:Kind|"";separate?:boolean;quiet?:boolean};
export type Answer37=When&{
  events:Event37[];
  loose:boolean;uncertain:boolean;decline:boolean;sensitive:boolean;
  quiet?:boolean;hidden?:boolean;
  friction?:"find"|"switch"|"forget"|"interrupt"|"repeat"|"none";
  layout?:"side"|"focus"|"cards"|"last"|"timed";
};
const privateData=/家庭住址|住在|(?:我的)?(?:邮箱|微信号|电话|证件号|地址)(?:是|为|:)|住址|家庭地址|我家在|[收寄]件地址|身份证|银行卡|社保号|手机号|电话号码|联系电话|真实姓名|我叫|我的名字|账号|帐号|秘密|机密|隐私信息|私钥|口令|令牌|验证码|密码|(?:^|\D)1[3-9](?:[- ]?\d){9}(?!\d)|\d{15,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:authorization|password|passwd|token|secret)\s*[:=]|(?:https?:\/\/|[a-z]:[\\/])/i;
const flexible=/不固定|没(?:有)?(?:什么)?(?:固定|规律)|随时(?!间)|不一定|时间不定|没准|灵活安排|昼夜不定|有空(?:就|再|的?时候)|看(?:情况|心情)|不定时|想起来就|不按时间|每[天次]都?不太?一样/;
const unsure=/不(?:太|大)?(?:清楚|知道|确定|会用|记得)|记不太?清|没(?:有)?(?:什么)?(?:想好|想过|头绪|想法)|想不(?:好|到|起来|出来)|说不(?:清|准)|有点迷茫|能做什么|有什么功能|你来(?:定|决定|安排)|随便(?!放松|逛|看看)|都行|还在想|给个建议/;
const nothing=/^(?:暂时|目前|好像|都|也|我|感觉|用着|现在|还算|还|基本上|其实|挺|很|一切|总体|倒是|比较)*(?:没有|没了|没啥|没什么|无|没问题|没困难|顺手|顺利|还好|还行|挺好|就这些|没别的)(?:什么|的|啊|吧|呢|了|其他|更多|别的|问题|困扰|困难|麻烦|不方便|不顺手|不满意|痛点|烦恼)*$/;
const frictions:[NonNullable<Answer37["friction"]>,RegExp][]=[
  ["find",/找不到|找不着|找起来|不好找|难找|忘了.{0,6}在哪|到处找|总在找|翻半天|找.{0,12}(?:费劲|麻烦|太久|很久|半天|困难|费时|很慢)|文件太乱|资料太乱/],
  ["switch",/切来切去|(?<!自动)切换|来回切|反复切|换来换去|来回跳|窗口太多|开太多窗口|换窗口|跳来跳去/],
  ["forget",/忘(?:记|事|了|掉|做|回|带|写|打|保存)|健忘|记不住|漏(?:掉|事|做|看|回)|容易忘|经常忘|丢三落四/],
  ["interrupt",/被.{0,8}(?:打扰|打断|干扰)|打断我|总是?打扰|消息太多|老是弹|通知太多|弹窗|容易分心/],
  ["repeat",/重复|反复(?:做|填|输|操作|打开)|每次都(?:得|要)|复制粘贴|来回(?:复制|粘贴|录入)|手动.{0,8}(?:太久|麻烦|费劲)|一遍又一遍/]
];
const layouts:[NonNullable<Answer37["layout"]>,RegExp][]=[
  ["side",/并排|并列|左右(?:分|排|摆|放|对|两|各)|分屏|对照着看|同时看|同屏|一边.{1,12}一边|放在一起/],
  ["focus",/专注|沉浸|全屏|单页|一次只|只看一个|一个窗口|只留一个|只做一件|简洁|极简/],
  ["cards",/卡片|滑动|上下刷|一张张|一张一张|刷着看|瀑布流/],
  ["last",/接着上|接着昨天|上次的(?:工作|进度|内容|页面)|昨天的(?:工作|进度)|恢复现场|恢复之前|(?:继续|恢复|回到|记得|打开)上(?:一)?[次回]|继续之前/],
  ["timed",/按(?:照)?(?:我的)?(?:时间|时段|日程)|跟随(?:时间|时段)|随时间|分时段|到了?点(?:自动|换)|不同时间|不同的时段|根据时间/]
];
const resumePrompts=/不用安静|不要安静|不用勿扰|不必安静|恢复提示|恢复提醒/;
const quietPrompts=/安静|勿扰|(?:少|别|不要|不想被|不|不希望被|不用|用不着)(?:来|再|主动|总是|频繁)?(?:打扰|打断|提醒|出声|说话|主动)|只在我|叫你再|少说|静默/;
const activePrompts=/(?:可以|主动|偶尔|及时|多|适当).{0,5}(?:提醒|提示|建议|问我|说话|聊天)|主动(?:点|一点|些|聊|问)|一起动手/;
function promptPreference(s:string){
  if(resumePrompts.test(s))return false;
  if(quietPrompts.test(s))return true;
  if(activePrompts.test(s))return false;
}
function preferences(s:string,out:Answer37){
  if(nothing.test(s))out.friction="none";
  else for(const [key,re] of frictions)if(re.test(s)){out.friction=key;break}
  const positive=s.replace(/(?:不用|不要|不想|不喜欢|不希望|别)(?:再|那么|太|这么)?(?:卡片|分屏|专注|全屏|左右并排|并排|按时间|上次)/g,"");
  for(const [key,re] of layouts)if(re.test(positive)){
    out.layout=key;break;
  }
  const quiet=promptPreference(s);if(quiet!==undefined)out.quiet=quiet;
  if(/(?:不要|不想|别|不用)隐藏|显示(?:角色|头像|形象|你)|常驻|陪在旁边/.test(s))out.hidden=false;
  else if(/隐藏|不要(?:角色|头像|形象)|别显示|不显示|不想看到|纯工具|不喜欢拟人|别出现/.test(s))out.hidden=true;
}

// A subject in a video title (programming, games, classes) is not a second task.
const videoSite=/哔哩哔哩|[ab]\s*站|腾讯视频|优酷|爱奇艺|芒果\s*TV|搜狐视频|西瓜视频|视频号|抖音|快手|虎牙|斗鱼|央视频|咪咕视频|油管|奈飞|网飞|迪士尼\+|\b(?:bilibili|acfun|you\s*tube|youtu\.be|youku|iqiyi|tencent\s*video|mango\s*tv|douyin|kuaishou|tiktok|twitch|vimeo|netflix|hulu|hbo(?:\s*max)?|disney|(?:amazon\s*)?prime\s*video|apple\s*tv)\b|(?:^|\W)(?:v\.qq\.com|mgtv\.com)\b/i;
const videoContent=/视频|直播|追剧|刷剧|看剧|追番|看番|动漫|影视|综艺|电影|电视剧|看电视|短剧|番剧|纪录片|\b(?:videos?|movies?|livestreams?|live\s+streams?|tv\s+shows?)\b/i;
const viewing=/看|刷|播放|追剧|追番|收看|点播|观影|\b(?:watch(?:ing)?|stream(?:ing)?|play)\b/i;
const noViewing=/(?:不想|不要|不会|不用|不再|别|从不|不喜欢|不|没)(?:在|用|上|去|打开|追剧|追番|播放|看|刷)|\b(?:no|never|don['’]t|do\s+not|stop|avoid)\s+(?:watch(?:ing)?|stream(?:ing)?|play(?:ing)?|open)\b/i;
function videoKind(s:string):Kind|undefined{
  if(!videoSite.test(s)&&!videoContent.test(s))return;
  if(/视频(?:电话|通话|会议|聊天|连线)|开视频(?:会|聊天)|\bvideo\s*(?:calls?|chat|conference)\b/i.test(s))return "talk";
  if(/剪辑|剪片|(?:剪|制作|编辑|拍摄?).{0,10}视频|视频(?:编辑|制作)|\b(?:edit(?:ing)?\s+videos?|video\s+edit(?:ing|or))\b/i.test(s)&&
    !(viewing.test(s)&&/教程|教学|网课|讲解|课程|tutorial/i.test(s)))return "board";
  // Preserve explicit non-viewing work, e.g. developing a streaming site.
  if(!viewing.test(s)&&/(?:开发|编写|调试).{0,12}(?:网站|软件|应用|程序|播放器)/.test(s))return "dev";
  if(!viewing.test(s)&&/写代码|开发|写程序|编写|调试|做笔记|记笔记|写报告|打游戏|玩游戏|发消息|聊天|沟通|讨论|开会/.test(s))return;
  if(viewing.test(s)||videoSite.test(s)||/直播|(?:游戏|课程|教学|编程|学习)视频|视频教程|电视剧|纪录片|短剧|\b(?:videos?|movies?)\b/i.test(s))return "player";
}

// Prefer specific actions over generic words such as "视频" or "游戏".
const kinds:[Kind,RegExp][]=[
  ["dev",/编程|代码|写脚本|写程序|开发(?:游戏|软件|网站|应用|程序)|游戏开发|跑程序|仿真|调试|写个?网页|python|vscode|coding/i],
  ["board",/设计|绘图|绘画|画画|画图|做图|美工|剪辑|剪视频|修图|修照片|建模|做动画|做游戏|制图|画稿|摄影|海报|剪片|photoshop|figma|cad\b/i],
  ["record",/实验|测量记录|研究结果/],
  ["records",/记账|记帐|账本|登记|录入|盘点|库存|订单|进销存|开票|发票|排单|排班/],
  ["data",/做账|数据|表格|做表|对账|核算|统计|报表|算账|财务|会计|预算|excel/i],
  ["pad",/写(?:作业|教材|论文)|笔记|日记|写作|做记录|会议纪要|写(?:一篇|点|写)?(?:文章|稿|报告|汇报|总结|文档|作业|小说|文案|方案|材料|东西)|文案|做(?:课件|方案)|备课|周报|日报|改(?:稿|作业|合同)|整理(?:资料|文档|合同)|办公|处理(?:文件|文档)|打字|ppt|word\b|wps/i],
  ["todo",/清单|待办|列计划|列任务|分配任务/],
  ["life",/日程|日历|日常计划|留个?提醒|安排(?:工作|行程)|健身|运动|锻炼|做饭|菜谱/],
  ["talk",/发消息|沟通|交流|开会|会议|开早会|群聊|聊天|客服|(?:接待|联系)客户|邮件|邮箱|回(?:复)?(?:一下)?(?:消息|信息|微信|客户)|回访|答疑|讨论|对接|打电话|视频通话|钉钉|飞书|微信/],
  ["library",/论文|文献|文章|读(?:书|文|材料|资料|报告)|看(?:书|小说|教材|文档|资料)|阅读|学习|学点东西|学英语|背单词|背词|网课|课程|上课|考试|刷题|备考|复习|查阅|资料库|pdf/i],
  ["game",/游戏|下棋|打牌|开黑|打几局|玩一会|玩两把|steam/i],
  ["player",/综艺|视频|追剧|看剧|追番|看番|电影|听歌|听音乐|听播客|听书|看电视|动漫|刷剧|哔哩哔哩|b站|抖音/i],
  ["web",/新闻|网站|网页|上网|冲浪|浏览|查资料|查信息|搜索|搜资料|查新闻|看新闻|看新鲜事|逛逛|刷(?:微博|小红书|知乎)|网购|购物|逛淘宝|看资讯|看行情|看盘|刷消息|看消息/]
];
const negative=/^(?:不是|不想|不打算|不太|不喜欢|不需要|不希望|不再|从不|不会|不怎么|别|不要|不用|不用再|不安排|不做|很少用|没在|没用|取消|去掉|删掉|不[看读写玩打听学刷上用开查做回聊])|(?:就)?算了$/;
const boilerplate=/^(?:我(?:们)?|然后|接着|再去|再|先|最后|就|还|也|一般|平(?:时|常)|通常|比较|偶尔|基本(?:上)?|经常|习惯(?:于)?|有时候?|主要(?:是|用来)?|会(?!议|计)|喜欢|想要|想|希望|需要|要|常常|每天|可以|大多(?:数时候)?|用(?:电脑|它)来|用电脑|打开电脑(?:后)?|开机(?:后)?|一开机|起床(?:后)?|下班|上班(?:后)?|在家|在公司|去|是|得|做的(?:事情|事|是)|为了|比如|比如说|有时|一边|就会|还有|连着|接下来|并且|顺便|一起|只|常|也会|更多是|很多时候|首先|其次|\s)+/;
const requestOnly=/换个时间|改(?:一下)?时间|调(?:整)?时间|换时间|改到|换到|挪到|推迟|提前|放到|改成|调整到|别再问|想换|晚一点|早一点|提建议|给我建议|提醒我|叫我|主动点|主动一点|多主动|偶尔提醒|(?:轻|多|少)提醒|不用提醒|只整理|给我入口|一起动手|隐藏|显示角色|勿扰|安静|静默|桌面布局|设计.{0,12}界面|打扰|打断|提醒一下|说话|陪伴方式|自动切|跟随时间|分时段|上次|次的进度|昨天的进度|卡片|分屏|并排|全屏|专注模式|沉浸|怎么用|怎么做|有什么|能不能|可以吗|随便(?!放松|逛|看看)|你来|帮我设计|帮我安排/;
function action(raw:string){
  const s=raw.trim().replace(/^(?:一天里最常做的是|一到|只在|就在|大约|大概|一般在|通常在)/,"").replace(boilerplate,"").replace(/(?:的?时候|期间|时)?(?:总是|老是|经常|容易|最怕|最烦|总会|很难|总被|会被|希望你|别打扰|不要(?:主动)?打扰|别提醒|不要(?:主动)?提醒|想让你).*$/,"")
    .replace(/(?:左右|以后|的话|一下|吧|呢|啊|呀|嘛|了|然后|再|和|并且|以及|接着|之后|的时候|时|期间|用电脑|为主|\s)+$/,"").trim();
  if(!s||/^做.{1,12}的$/.test(s)||nothing.test(s)||negative.test(s)||requestOnly.test(s)||unsure.test(s)||flexible.test(s)||
      frictions.some(([,re])=>re.test(s))||/[麻烦困]烦|不方便|太慢|不顺手|太多|太乱|很烦|不习惯|不太会|缺点|痛点|上一(?:个|步)|下一个|软件之间/.test(s))return;
  const label=s.slice(0,34);
  const kind=videoKind(s)??kinds.find(([,re])=>re.test(s))?.[0]??step36(label).kind;
  if(!kind&&!/^(?:写|读|看|学|打|玩|做|开|记|听|画|整理|处理|练习|检查|处理|修改|管理|运营|制作|发布|打印|编辑|打开|浏览|上传|分析|核对|搜索|翻译|跟进|收发|跑|制作|交付|参加|给.{1,8}(?:发|做|上|写|讲)).+|^(?:随便)?放松$/.test(s))return;
  return {kind,label};
}

// Day names and hours are separate tokens, so "工作日，下午两点" describes
// a single context. Do not turn "主动一点" or "一小时" into clock times.
const timeMarks=/周一(?:到|至|-)周五|星期一(?:到|至|-)星期五|工作日|上班日|平日|星期[六天日]|周[末六日天]|双休(?:日)?|每(?:一)?天|每日|今天|今日|假期|假日|放假|节假日|晚饭后|晚餐后|吃完晚饭|午饭后|午餐后|早饭后|早餐后|睡觉前|睡前|下班后|下班以后|傍晚|晚间|夜里|夜晚|晚上|早上|早晨|清晨|一早|上午|中午|午休|白天|下午|凌晨|午夜|(?<![动静早晚多慢快少轻高低短小大写看学做说听有给想\d])(?:\d{1,3}|[一二两三四五六七八九十零]{1,3})(?::\d{1,3}|[点时](?!点|儿|间)(?:半|一刻|三刻|\d{1,3}分?|[一二两三四五六七八九十零]{1,3}分)?钟?)/g;
const days=[/^每/,/^工作日|上班日|平日|(?:到|至|-)周五|星期五/,/^周[末六日天]|星期[六日天]|双休/,/^今/,/假/];
const coarse:Record<string,string>={晚饭后:"晚上",晚餐后:"晚上",吃完晚饭:"晚上",午饭后:"下午",午餐后:"下午",早饭后:"早上",早餐后:"早上",睡觉前:"睡前",下班以后:"下班后",夜晚:"晚上"};
const splitActions=/[、&→/]|(?<!Disney|迪士尼|Apple TV)\+|然后|接下来|接着|之后|再去|最后|再(?!(?:说|看情况|想|问|见|次|安排|提醒|打扰|给))|并且|同时|一边/i;
const verbs=/查文献|查资料|查论文|阅读论文|读论文|看论文|写代码|做实验|跑实验|记笔记|做笔记|看视频|刷视频|玩游戏|打游戏|写报告|开会|回邮件|看邮件|收邮件|听音乐|听歌|看书|记账|剪视频|画图|做表格|回消息|刷题|整理资料|沟通|批改作业|剪辑视频/g;
// A matching verb is only a split point after an independent action.
function adjacent(text:string){
  if(noViewing.test(text)&&(videoSite.test(text)||videoContent.test(text)))return [];
  const items:Event37[]=[];
  let start=0;
  for(const verb of text.matchAll(verbs)){
    const prefix=text.slice(start,verb.index);
    const before=action(prefix);
    if(!before?.kind)continue;
    const service=videoSite.test(before.label);
    if(service&&/^(?:用|使用|通过|打开|在|上|刷|登录)?\s*(?:客户端|网站|平台|上|里|APP)?\s*$/i.test(before.label.replace(videoSite,"")))continue;
    if(/(?:看|观看|刷)(?:别人|他人|主播|老师)?$/.test(prefix)&&/^(?:写代码|打游戏|玩游戏|剪辑视频|做实验).{0,12}(?:直播|视频|教程|教学|讲解)/.test(text.slice(verb.index)))continue;
    if(/^(?:用|使用|通过|打开|在|和|跟|给)/.test(before.label)&&!(before.kind==="player"&&viewing.test(before.label)))continue;
    items.push(before);
    start=verb.index!;
  }
  const last=action(text.slice(start));
  if(last)items.push(last);
  return items;
}
function actions(text:string){
  text=text.trim().replace(/(?:我)?(?:做的)?第一件事(?:情)?(?:通常|一般|往往)?(?:就是|是)?|最先|(?:打开|开|用)电脑(?:之后|以后|上|后|主要)?|在电脑上|上次/g,"");
  const preference=promptPreference(text);
  if(preference!==undefined){
    const marker=resumePrompts.test(text)?resumePrompts:preference?quietPrompts:activePrompts;
    text=text.slice(0,text.search(marker)).replace(/(?:的时候|时|期间|请|希望你|我希望|你可以|你|保持|尽量|就|我想|麻烦你|最好|需要你)+$/,"");
  }
  if(!text||negative.test(text.replace(boilerplate,"")))return [];
  if(frictions.some(([,re])=>re.test(text))){
    const before=text.match(/^(.{1,36}?)(?:的时候|时|期间)(?:总是?|老是|经常|容易|常常|不希望被|不想被|被|总会|需要)/);
    if(!before)return [];
    text=before[1];
  }
  text=text.replace(/^(?:我)?(?:想要?|希望|喜欢)?(?:分屏|并排|左右并排|全屏|专注)(?:用|地)?/,"")
    .replace(/(?:不固定|有空时|有空的时候|随时|有空就|看情况|没规律|时间不定)(?=.{2,})/g,"");
  const result:Event37[]=[];
  for(const part of text.split(splitActions)){
    const pieces=part.split(/和|以及|还有|并(?=[做写读听看查记回])|跟(?=[看学读写])/);
    const items=pieces.map(adjacent);
    if(items.length===1||items.every(x=>x.length))result.push(...items.flat());
    else result.push(...adjacent(part));
  }
  return result;
}
const group=/^(?:另外(?:一(?:个|件|条))?|另一(?:个|件|条)|单独(?:一组|一条)?|换一组|还有一件(?:事)?)(?:流程|事情|任务|工作流)?(?:是|就是)?/;
export function listen37(raw:string):Answer37{
  const out:Answer37={events:[],loose:false,uncertain:false,decline:false,sensitive:false};
  if(!raw||raw.length>1400)return {...out,uncertain:true};
  const s=raw.normalize("NFKC").replace(/[\p{Cf}\t]/gu,"").trim();
  if(secrets(s)||privateData.test(s)||/[\p{Cc}<>]/u.test(s.replace(/[\r\n]/g,"")))return {...out,sensitive:true};
  if(cautious(s)||stopGuide(s)&&!/^先不(?:看|打|玩|写|做|学|想|用|要)/.test(s)||/不想继续|先到这|到此为止|就到这|不说了|跳过(?:这|引导)|不用再问/.test(s))return {...out,decline:true};
  if(!s||s.length>1400)return {...out,uncertain:true};
  out.loose=flexible.test(s);
  out.uncertain=unsure.test(s);
  let when:When={},period="",newGroup=false,tail=false;
  // A preference belongs to this activity or time slot. Keep the answer-level
  // value too, for replies containing only a preference and no activity.
  const slotPreferences=new Map<string,boolean>();
  const slot=(t:When)=>[t.day??"",t.at??""].join("/");
  const emit=(items:Event37[],body:string,explicitTime=false)=>{
    const quiet=promptPreference(body);
    if(quiet!==undefined&&explicitTime&&!items.length){
      slotPreferences.set(slot(when),quiet);
      tail=false;
    }
    for(const item of items){
      const prev=out.events.at(-1);
      const separate=prev&&(newGroup||prev.day!==when.day||prev.at!==when.at);
      out.events.push({...item,...when,...(separate?{separate:true}:{}),...(quiet===undefined?{}:{quiet})});
      tail=false;newGroup=false;
    }
  };
  for(const clause of s.split(/[,;。!?\r\n]+/)){
    const phrase=clause.trim();
    if(!phrase)continue;
    preferences(phrase,out);
    if(group.test(phrase)){newGroup=true;when={};period=""}
    const text=phrase.replace(group,"").replace(/^(?:我)?不.+?而是/,"").replace(/非工作日|休息日/g,"");
    if(promptPreference(text)===undefined&&negative.test(text.replace(timeMarks,"").replace(boilerplate,""))&&!/改到|改成|换成|换到|而是/.test(text))continue;
    let body="",start=0,rangeEnd=false;
    for(const match of text.matchAll(timeMarks)){
      const token=match[0];
      const gap=text.slice(start,match.index);
      start=match.index!+token.length;
      // The schedule has one start time, not a duration. An explicit range
      // must never move the start to its ending hour.
      if(when.at&&(start>token.length&&/^(?:到|至|[-~])$/.test(gap.trim())||rangeEnd&&!gap)){
        rangeEnd=!/^[\d一二两三四五六七八九十零]/.test(token);
        continue;
      }
      rangeEnd=false;
      body+=gap;
      // Preserve a postfix time ("看书通常在晚上"), but close the previous
      // activity when another verb follows ("看书晚上写作").
      if(body){
        const prior=actions(body),after=text.slice(start).replace(timeMarks,"");
        if(prior.length&&(actions(after).length||promptPreference(after)!==undefined)){
          emit(prior,body);body="";
        }
      }
      const day=days.findIndex(re=>re.test(token));
      if(day>=0){
        if(when.day!==day){period="";when={day}}
      }else{
        const normalized=normalizeHours(token).replace("一刻","15").replace("三刻","45");
        const exact=/^\d/.test(normalized);
        if(!exact)period=coarse[token]??token;
        const at=clock(period+(exact?normalized:""));
        when=when.day===undefined?{}:{day:when.day};
        if(at){when.at=at;if(!exact||/大约|大概|左右|点多/.test(phrase))when.approx=true}
        else if(exact)out.uncertain=true;
      }
      tail=true;
    }
    body+=text.slice(start);
    emit(actions(body),body,start>0);
  }
  if(!out.events.length)return {...out,...when};
  if(tail&&!newGroup){
    // A trailing standalone time qualifies the last group only.
    for(let i=out.events.length-1;i>=0;i--){
      const event=out.events[i];
      delete event.approx;delete event.at;
      Object.assign(event,when);
      if(event.separate)break;
    }
  }
  for(const event of out.events){
    const preference=slotPreferences.get(slot(event));
    if(preference!==undefined&&event.quiet===undefined)event.quiet=preference;
  }
  return out;
}
