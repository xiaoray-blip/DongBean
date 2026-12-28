import {moduleSubject} from "../../lib/service/platform/waitIntent";

// Only reserve conversational turns and the personal module library here.
// No knowledge of tools or domains belongs in the renderer's routing logic.
export type ModuleControl="pause"|"dismiss"|"end"|"clarify";
// Reserve complete requests only. A named edit ("取消刚才的排序"), an
// explanation and a compound instruction still belong to their prior routes.
export function moduleControl(text:string):ModuleControl|undefined{
  if(!text||text.length>80)return;
  const raw=text.normalize("NFKC").trim().replace(/[。.!]+$/,"");
  if(/^(?:please\s+)?(?:pause (?:the )?(?:help|guidance)|stop helping me|do not disturb)$/i.test(raw))return "pause";
  if(/^(?:please\s+)?(?:dismiss (?:this |the )?(?:suggestion|tip)|no thanks)$/i.test(raw))return "dismiss";
  if(/^(?:please\s+)?(?:(?:cancel|end|stop|close) (?:this |the |current )?(?:task|module)|stop running)$/i.test(raw))return "end";
  const line=raw.replace(/\s+/g,"").replace(/^(?:请|麻烦|你|帮我|我想|先){0,4}/,"").replace(/(?:吧|啦|了)$/,"");
  if(/^(?:(?:暂停|停止|关闭|取消)(?:本次|这类|当前|模块|主动)?(?:帮助|引导|提示|建议)|(?:别|不要|不用)再(?:打扰|提示|提醒|帮)(?:我)?|别打扰我)$/.test(line))return "pause";
  if(/^(?:(?:不用|不需要)(?:这条|这个|本次)?(?:建议|提示|帮助)?|(?:收起|取消|拒绝|忽略|关闭)(?:这条|这个|刚才的?)(?:建议|提示|帮助))$/.test(line))return "dismiss";
  if(/^(?:取消|暂停|停止|取消刚才的?操作|取消上一步)$/.test(line))return "clarify";
  if(/^(?:(?:取消|停止|结束|关闭|退出)(?:本次|这次|当前的?|这个|刚才的?)?(?:工作模块|模块|任务|操作|运行)|(?:别|不要|不用)(?:再|继续)?(?:运行|执行|做这个模块))$/.test(line))return "end";
}

export function moduleFollowup(text:string){
  if(text.length>1000)return false;
  const s=moduleSubject(text).normalize("NFKC").trim();
  if(!s||s.length>1000||/(?:[?？]|为什么|怎么|如何|请问|可以吗|能否|什么是|解释|(?:吗|呢)[。!]*$)/.test(s))return false;
  // A named removal can amend the open module even though it cannot start
  // a fresh one. A general refusal or a bare cancellation has no target.
  const change=/^(?:请|麻烦|帮我|先|我想){0,3}(?:不要再|取消刚才的?)(.*)$/.exec(s.replace(/\s+/g,"").replace(/[。!]+$/,""));
  if(change){
    const target=change[1].replace(/(?:了|吧|啦)$/,"");
    return target.length>=2&&!/(?:工作模块|模块|工作台|任务|全部|所有|操作|请求|指令|建议|提示|打扰|帮助|帮我|继续|执行|运行|创建|生成|搭建|保存|授权|提醒|说话|调整|修改|添加|删除|这(?:个|些|件事|一步)|刚才|上一步|步骤)/.test(target);
  }
  return moduleIntent(s)==="probe"&&/^(?:请|麻烦|帮我|把它|把|将|给我|再|还要|也|接着|目前|当前|这里|刚才|这个|结果|最后|显示方式|输出方式|展示方式|在此基础上|我想|需要|继续|你|想要|我|给它|然后|并|另外|\s){0,5}(?:去掉|删掉|删除|移除|剔除|撤掉|改成|变成|改为|修改|调整|补充|替换|换成|换为|增加|加入|添加|加上|加个|加一|新增|只保留|重新|追加|按.+排序)/.test(s);
}
export function moduleIntent(text:string):"probe"|"library"|undefined{
  const subject=moduleSubject(text);
  const s=subject.normalize("NFKC").trim().replace(/\s+/g,"").replace(/[。!]+$/,"");
  if(!s||text.length>1000)return;
  if(/^(?:查看|打开|看看|显示)?(?:我的|我保留的|已保留的)(?:工作)?模块$/.test(s))return subject===text?"library":undefined;
  if(/^(?:请|我|先|我先|我暂时)?(?:不用|别|不要|取消|暂停|停止|不想|不需要|无需|拒绝|关掉|退出|请问|怎么|如何|为什么|解释|能否|可否)|(?:是什么|吗|呢|\?)$/.test(s))return;
  return "probe";
}
