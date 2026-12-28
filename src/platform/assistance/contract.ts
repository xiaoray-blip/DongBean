import {isRuleSet,type CleanStep} from "../../lib/serviceDesk";

export type Kind="study"|"compare"|"create"|"media";
export type Topic="first"|"subtitle"|"clip"|"resources";
export type Mode="silent"|"prepare"|"hint"|"guide"|"collaborate"|"execute"|"create";
export type Control="status"|"pause"|"resume"|"forget";
export type EventName=Control|"inspect"|"ask"|"start"|"answered"|"blocked"|"apply"|"prepare"|"dismiss"|"undo"|"complete"|"leave";
export type Offer={
  id:string;
  action:"save"|"list"|"practice"|"excerpt"|"review"|"changes"|Topic;
  title:string;detail:string;label:string;
  index?:number;
  rules?:CleanStep[];
  verified?:boolean;
};
export type Reply={
  ok:boolean;kind:Kind;mode:Mode;reason:string;paused:boolean;persistent:boolean;
  assistId?:string;offer?:Offer;recorded?:boolean;
};
export const labels={create:"清单",study:"阅读",compare:"表格",media:"影音"} as const;
export function isKind(kind:string):kind is Kind{return Object.hasOwn(labels,kind)}
export const validId=(id:unknown):id is string=>typeof id==="string"&&/^[a-zA-Z0-9_-]{1,100}$/.test(id);
const actions:Record<Kind,string[]>={
  create:["save","list","resources"],study:["practice","excerpt","resources"],
  compare:["review","changes","resources"],media:["first","clip","subtitle","resources"]
};

export function usable(kind:Kind,offer?:Offer):offer is Offer{
  if(!offer||!validId(offer.id)||!actions[kind].includes(offer.action)||
    ![offer.title,offer.detail,offer.label].every(v=>typeof v==="string"&&v.length>0&&v.length<=320))return false;
  if(offer.action==="list")return offer.verified===true&&isRuleSet(offer.rules);
  if(["review","practice","excerpt"].includes(offer.action))return Number.isSafeInteger(offer.index)&&offer.index!>=0;
  return true;
}

// Only explicit navigation questions use the shortcut. Longer questions,
// supplied material, negatives and other goals stay with the normal dialogue.
export function guidanceRequest(kind:string,text:string):Topic|"ask"|undefined{
  if(!isKind(kind)||text.length>46)return;
  const normalized=text.normalize("NFKC").replace(/\s/g,"").replace(/[?!。]+$/,"");
  if(/^(?:请|咚豆,?)?(?:帮帮我|帮我看看下一步|下一步(?:怎么做|做什么|怎么办)|接下来怎么做|我卡住了|指导我一下)$/.test(normalized))return "ask";
  if(/^(?:请)?(?:找|查找|帮我找|打开|看看)(?:一下)?(?:相关|可用|任务)?(?:资源|资料|教程)$/.test(normalized))return "resources";
  if(kind!=="media")return;
  if(/^(?:(?:我想|我要|请|帮我|找|找一下|打开|添加|加|怎么加|怎么添加|在哪加|在哪里加|如何加|如何添加|在哪里找|在哪找|哪里能加)?字幕(?:功能|标记)?(?:在哪里|在哪儿?|怎么加|怎么添加|怎么做|怎么用)?|怎么给视频加字幕)$/.test(normalized))return "subtitle";
  if(/^(?:我想|我要|帮我|带我|教我|做|制作|怎么|如何)?(?:做|制作|剪|剪辑)?(?:我的)?第一个?(?:部|段|个)?(?:视频|作品|片段)$/.test(normalized))return "first";
  if(/^(?:我想|我要|帮我|教我|怎么|如何)?(?:剪|截取|剪辑|选取)(?:一段|一个)?(?:视频|片段|选段)$/.test(normalized))return "clip";
}
