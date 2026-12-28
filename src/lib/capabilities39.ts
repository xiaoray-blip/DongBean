// Only the dispatch name is classified. Neither payloads nor confirmation
// tokens belong in this table. Membership never grants permission to run.
export type Capability39 = {
  domain:string;
  kind:"observe"|"action"|"control"|"background"|"approval";
  label:string;
};

const index:Record<string,Capability39>=Object.create(null);

function group(domain:string,kind:Capability39["kind"],labels:Record<string,string>){
  for(const [op,label] of Object.entries(labels)){
    if(Object.hasOwn(index,op)||op in Object.prototype)throw Error("操作名称冲突："+op);
    index[op]=Object.freeze({domain,kind,label});
  }
}

group("human","observe",{humanStatus:"查看本轮目标和反馈"});
group("human","control",{
  humanStart:"指定本轮目标",humanTry:"试用改善方案",humanReview:"反馈本轮感受",humanEnd:"结束本轮活动",
  humanUndo:"撤销本轮改善",humanForget:"清除指定经验",humanUse:"选择认可的方法"
});

group("session","observe",{
  status:"查看个人环境",runtime:"查看本机模型状态",machine:"检查设备能力",recovery36:"查看安全启动状态",
  continuity:"查看持续工作和操作记录"
});
group("session","control",{
  stop:"立即停止",discard:"取消提议",undo:"撤销变更",redo:"重做变更",
  grantSession:"授予本次会话能力",revokeSession:"撤回本次授权",pauseWork:"暂停后台工作",resumeWork:"恢复后台工作"
});
group("session","approval",{confirm:"确认当前提议"});
group("session","background",{tick:"调度已授权的任务"});
group("vault","control",{
  feedbackCenter:"管理本机反馈和偏好授权",unlock:"解锁本机档案",enableContinuity:"启用本机加密档案",disableContinuity:"停用本机加密档案",
  saveLocal:"保存本机快照",resumeLocal:"恢复本机快照",backup:"创建内部快照",restore:"恢复档案",
  import:"导入加密档案",export:"导出加密档案"
});

group("guidance","observe",{greet:"获取初次问候",needs:"查看需求线索",needContext:"查看当前计划和改善机会"});
group("guidance","action",{
  guide:"生成初始环境",needStart:"开始引导对话",needAnswer:"继续引导对话",needHint:"查看引导建议",
  needDraft:"生成个人计划草案",needApply:"建立个人环境",needStudy:"对照选定资料",needTry:"试用需求建议",
  setup36:"建立个人空间与工作流"
});
group("guidance","control",{
  needBack:"退回上一轮引导",needEnd:"结束引导",needFeedback:"反馈建议效果",needForget:"清除需求记录"
});
group("experience","observe",{cycleStatus:"查看试用和认可记录"});
group("experience","control",{
  cyclePreview:"预览本轮改善",cycleEnd:"停止本轮试用",cycleDecide:"决定是否保留改善",
  cycleUndo:"回退上一轮方法",cycleForget:"忘记指定方法"
});
group("experience","action",{cycleAnswer:"验证练习答案",cycleResume:"恢复阅读位置"});
group("preferences","control",{
  identity:"调整伙伴形象和性格",preference:"调整个人偏好",settings:"设置参与程度和学习权限",
  visit:"记录应用使用",rate:"反馈应用偏好",eraseHabits:"清除使用习惯"
});
group("memory","observe",{memoryList:"查看长期记忆"});
group("memory","action",{remember:"保存指定记忆",recall:"检索个人记忆"});
group("memory","control",{forget:"删除指定记忆"});
group("companion","action",{ask:"与伙伴讨论",voice:"使用本机语音"});
group("companion","control",{cancelAnswer:"停止本次问答"});

group("workspace","observe",{spaceRead:"查看空间配置",board:"查看工作空间"});
group("workspace","action",{
  spaceWrite:"保存空间调整",design:"设计工作空间",template:"生成空间模板",loadTemplate:"导入空间模板"
});
group("workspace","control",{removeSpace:"移除工作空间",revision:"切换布局版本"});
group("workflow","action",{serviceAgent:"按需求执行本机任务并核对成果",plan:"规划工作流",finish:"完成计划步骤",flow:"运行工作流"});
group("workflow","control",{restartPlan:"重新开始计划"});
group("life","action",{agenda:"更新日程提醒"});
group("data","action",{table:"整理和分组表格"});
group("games","action",{play:"对弈与复盘"});
group("studio","action",{compose:"生成创作作品"});
group("lab","action",{bench:"运行模拟实验",calculate:"进行数值计算",experiment:"运行隔离开发实验"});
group("resources","action",{
  resource:"保存资料",editResource:"修改资料",read:"阅读资料",search:"检索资料",document:"提取文档内容",
  vision:"分析图像",exchange:"转换资料格式",relay:"从授权目录导入材料",readFiles:"读取选定项目文件"
});
group("resources","control",{pickFolder:"选择项目目录",closeFolder:"释放目录访问权"});
group("research","observe",{missionStatus:"查看课题进展"});
group("research","action",{study:"分析选定资料"});
group("research","control",{
  mission:"安排研究任务",pauseMission:"暂停课题",resumeMission:"继续课题",reviewMission:"补充课题复核意见",removeMission:"移除课题"
});

group("tools","observe",{review:"查看工具定义"});
group("tools","action",{
  tool:"生成工具",loadTool:"导入工具",bind:"把工具加入空间",use:"使用工具",share:"生成工具分享内容"
});
group("tools","control",{rollbackTool:"回退工具版本"});
group("software","observe",{software:"查看软件和草稿",softwareInfo:"查看软件版本信息"});
group("software","action",{
  softwareBrief:"拟定软件验收样例",invent:"生成并检验软件",importSoftware:"导入软件",useSoftware:"运行个人软件"
});
group("software","control",{
  softwarePolicy:"设置软件草稿权限",acceptDraft:"接受软件草稿",discardDraft:"丢弃软件草稿",
  enableSoftware:"复验并启用软件",disableSoftware:"停用软件",rollbackSoftware:"回退软件版本",removeSoftware:"移除软件"
});
group("repair","observe",{softwareChanges:"查看软件改进记录",repairReport:"查看修复报告"});
group("repair","action",{challengeChange:"追加验收测试",retryChange:"重新尝试修复",trialChange:"试运行修复版本"});
group("repair","control",{
  softwareWatch:"设置软件改进权限",softwareFeedback:"反馈软件问题",forgetRepairs:"清除修复记录",
  acceptChange:"接受软件改进",rejectChange:"拒绝软件改进"
});
group("practice","observe",{practice:"查看积累的操作方法",practiceInfo:"查看练习和验证详情"});
group("practice","action",{showWork:"演示处理步骤",tryPractice:"试用练习成果"});
group("practice","control",{practicePolicy:"设置练习范围",adoptPractice:"采纳练习成果",forgetPractice:"清除练习成果"});
group("native","observe",{nativeStatus:"查看编译环境与交付记录"});
group("native","action",{inventNative:"创建原生软件",nativeBuild:"构建原生软件",nativeOpen:"打开已验证程序"});
group("native","control",{nativeClose:"关闭交付程序",nativeForget:"清除程序交付记录"});

group("model","observe",{growth:"查看成长评估",versions:"查看模型版本",answerPatterns:"查看工具应答规则"});
group("model","action",{
  train:"训练模型",trainNext:"运行下一轮训练",progressCheck:"独立评估模型效果",
  softwareLessons:"生成工具教学样本",checkAnswer:"用工具核验模型回答"
});
group("model","control",{
  selectModel:"选择模型版本",learningPolicy:"设置训练策略",rollbackTraining:"回退训练版本",
  activateTraining:"复验并启用个人模型",recoverBase:"隔离失效选择并恢复基础模型",
  challengeTraining:"比较基座与个人模型的公开任务",
  eraseExamples:"删除训练样本",correction:"提交纠正样例",answerPattern:"设置工具应答规则",forgetPattern:"删除应答规则"
});
group("sync","observe",{syncStatus:"查看同步状态"});
group("sync","action",{syncNow:"同步已授权的环境"});
group("sync","control",{syncLink:"建立同步连接",syncUnlink:"断开同步连接",syncReview:"复核同步变更"});
group("programs","observe",{programs:"查看外部程序能力"});
group("programs","action",{program:"调用已授权程序",probeProgram:"验证程序兼容性",native:"使用本机应用能力"});
group("desktop","observe",{windowList:"查看可用窗口",windowRoutes:"查看已保存的窗口流程"});
group("desktop","action",{
  windowInspect:"检查已授权窗口控件",windowAction:"操作选定控件",windowSequence:"执行窗口操作序列",
  assistWindow:"规划窗口操作",saveWindowRoute:"保存窗口流程",runWindowRoute:"运行已选窗口流程"
});
group("desktop","control",{windowGrant:"授权指定窗口",windowRevoke:"撤销窗口授权",removeWindowRoute:"删除窗口流程"});
group("handoff","observe",{deskRecipes:"查看跨软件流程"});
group("handoff","action",{
  desktopTransfer:"跨应用传递处理结果",assistTransfer:"规划跨应用协作",saveDeskRecipe:"保存跨应用流程",runDeskRecipe:"执行跨应用流程"
});
group("handoff","control",{removeDeskRecipe:"删除跨应用流程"});

export const capabilities39:Readonly<Record<string,Capability39>>=Object.freeze(index);

export function capability39(op:unknown):Capability39|undefined{
  return typeof op==="string"&&Object.hasOwn(capabilities39,op)?capabilities39[op]:undefined;
}
