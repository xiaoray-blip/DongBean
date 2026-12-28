// Public capability domains only. Never derive a label from a module or its inputs.
const names:Record<string,string>={
  companion:"对话",data:"数据处理",desktop:"桌面",experience:"经验回顾",games:"游戏",guidance:"需求引导",
  handoff:"任务交接",human:"试用反馈",lab:"实验与模拟",life:"日常安排",memory:"记忆",model:"模型",
  native:"本机工具",practice:"练习",preferences:"偏好",programs:"应用程序",repair:"修复",
  research:"研读与研究",resources:"资料",session:"会话",software:"软件构建",studio:"创作",
  sync:"同步",tools:"工具",vault:"本机档案",workflow:"流程",workspace:"工作空间"
};
export function platformCategory(domain?:string){
  return domain&&Object.hasOwn(names,domain)?names[domain]:"工作模块";
}
