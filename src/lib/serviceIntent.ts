/** A local preview suggestion only. This never applies a plan, opens a file,
 * starts a process or grants access. Leave ambiguous work to the interview. */
export type ServiceKind = "study" | "compare" | "media" | "create" | "focus";
type Suggestion = { kind: ServiceKind; reason: string; resourceTopic?: string };
const explanations: Record<ServiceKind, string> = {
  study: "把原文和笔记放在一起，随时练习。",
  compare: "按项目对齐两份表，核对差异和缺项。",
  media: "在这里播放本地音视频，标出想保留的片段。",
  create: "把重复的处理步骤做成可复用的小工具。",
  focus: "把暂时用不到的东西收起来，留一点安静时间。"
};
function offer(kind: ServiceKind): Suggestion {
  return { kind, reason: explanations[kind] };
}

// No free-form text (including names) is echoed back or used as a route.
const address = /[\p{Cc}\p{Cf}\p{Cs}<>@\\/]|(?:https?|ftp|file|javascript|data):|www\.|(?:\d{1,3}\.){3}\d{1,3}|[a-z0-9-]+\.(?!(?:csv|tsv|txt|md|markdown|docx|pptx|pdf)\b)[a-z]{2,63}\b/iu;
const privateData = /密钥|密码|口令|助记词|验证码|身份证|手机号|银行卡|凭证|私钥|令牌|住址|我叫|真实姓名|账[号户]|帐号|机密|(?:^|\D)1[3-9](?:[- ]?\d){9}(?!\d)|\d{15,}|bearer\s|token|secret|api[-_ ]?key|password|passwd|sk-[a-z0-9_-]{10,}/i;
const external = /访问|下载|上传|安装|启动|执行|运行|调用|自动操作|自动剪辑|写入|覆盖|删除|转账|支付|购买|下单|发送|发给|转发|邮件|短信|分享给|发布|爬取|爬虫|联网|网站|网页|网址|上网|在线|云端|搜索|查找|查资料|搜资料|微信|登录|浏览器|软件|程序|应用商店|客户端|外部应用|\b(?:upload|install|delete|send|execute|download|app)\b/i;
const unsupported = /调试|代码|脚本|编程|终端|视频(?:会议|通话|聊天|电话)|打电话|开会|游戏|下棋|画画|绘画|拍摄|录制|换背景|壁纸/;
const refusal = /不(?:想|必|需|再|要|看|做|读|听|学|是|喜欢|播放|用|打算|能|可以|愿意)|别(?:再|给|听|看|读|播|学|做|写|记|打[开扰])|先别|取消|停止|拒绝|跳过|算了|退出|关掉|关闭|禁止|暂缓|\b(?:not|never|stop|cancel|skip|don['’]t)\b/i;
const blocked = (s: string) => address.test(s) || privateData.test(s) ||
  external.test(s) || unsupported.test(s) || refusal.test(s);

// Resource requests name a subject and material, never an external action.
// Consume the entire short goal so "find a tutorial and execute it" cannot
// be treated as a safe partial match. Only a fixed subject crosses the route.
const subjects: [RegExp, ServiceKind, string][] = [
  [/python(?:编程|语言)?|pandas|jupyter|numpy/i,"study","Python 数据处理"],
  [/视频剪辑|剪辑视频|剪视频|剪片|视频编辑|编辑视频/,"media","视频剪辑 学习 时间轴"],
  [/数据(?:分析|可视化)|可视化|统计图|图表|报表|柱状图|折线图|饼图|echarts/i,"compare","数据分析 图表实例"],
  [/英语词汇|英语|英文|单词|听力|雅思|托福|english/i,"study","英语词汇 听力练习"],
  [/机器学习|人工智能|深度学习|大模型|生成式模型|神经网络|pytorch/i,"study","人工智能 模型研究"],
  [/学术论文|论文|文献|引文|期刊|预印本|arxiv/i,"study","学术论文 引文检索"],
  [/数据库|sqlite|mysql|sql|postgresql/i,"study","数据库 表结构设计"],
  [/编程|代码|前端|后端|javascript|typescript|java|rust|html|css|git/i,"study","编程开发 开源项目"],
  [/三维建模|建模|blender|3d建模/i,"study","三维建模 材质渲染"],
  [/绘画|绘图|插画|配色|平面设计/,"study","创意绘图 设计配色"],
  [/公开课|课程讲义|慕课/,"study","大学公开课 课程讲义"]
];
const requestWords = /请问|麻烦|可以|能否|能不能|帮忙|帮我|给我|推荐|告诉我|教我|想要|需要|我想|我要|我|请|想|找一找|找一下|查一查|查找|搜索|查|搜|找|看看|看一看|看|学习|学学|学|了解|入门|基础|零基础|初学者|初学|新手|从零开始|适合|如何|怎样|怎么|做法|做|绘制|制作|使用|练习|示例|教程|指南|手册|资料|资源|素材|文档|课程|讲义|案例|参考|例子|有关|相关|关于|一些|几份|一份|几个|一点|一下|有吗|有没有|哪里|有哪些|能|有|个|的|点|些|吗|呢|吧|啊|呀|了|给|要|下/g;
function resourceGoal(text:string): Suggestion | undefined {
  const value=text.normalize("NFKC").replace(/\s/g,"").replace(/[。!?]+$/g,"");
  if (!value || value.length>120 || address.test(text) || address.test(value) || privateData.test(value) ||
      refusal.test(value) || /[,、].*[,、]|[;。!?]/.test(value) ||
      !/学|教程|手册|文档|课程|资料|示例|素材|讲义|资源|指南|怎么|如何|怎样|入门|练习|案例|查找|推荐|搜索/.test(value)) return;
  const clauses=value.split(/[,、]/);
  if (clauses.length>1 && !/^(?:请|麻烦|帮我|给我|我想|想|找|查|搜|推荐)/.test(clauses[1])) return;
  for (const [pattern,kind,resourceTopic] of subjects) {
    if (!pattern.test(clauses[0])) continue;
    if (value.replace(pattern,"").replace(/[,、]/,"").replace(requestWords,"")) continue;
    return {kind,resourceTopic,reason:"在当前任务中匹配"+resourceTopic+"相关资料。"};
  }
}

function classify(input: string): ServiceKind | null {
  const s = input.toLowerCase().replace(/\s+/g, "");
  const routine = /数据速览|数据概览|收支|记账|账本|单位换算|换算单位|文本(?:清理|整理|处理)|(?:整理|清理)(?:文本|清单)|(?:清洗|清理)表格|(?:表格|数据)清洗|行去重|文本去重|小工具|创[造作]工具|制作工具|做个工具|工具制作|工具工坊|动手创造|造工具|dbtool|^创作$/.test(s);
  const table = /csv|tsv|表格|报表|清单|两(?:份|张|个)?表|数据表|两(?:份|组|套)数据/.test(s);
  const compare = table && /比对|对比|比较|比一下|对照|差异|差别|不同|变化|对齐|对账|核对|找出?差|两(?:份|张|个)?表|^数据表$|^表格$|^(csv|tsv)$/.test(s);
  const media = /视频|电影|影片|影音|看片|看剧|追剧|音频|音乐|录音|听点?歌|听书|播客|剪辑|剪片|选片段|^播放$|\b(?:mp4|mp3)\b/.test(s);
  const study = /阅读|读点东西|(?:看|读)(?:[这那一]?[本份篇个段])?(?:书|资料|文档|材料|文章|论文|小说|报告|原文)|资料与文件|笔记|手记|摘录|复习|学习|学(?:点|些|一点)?(?:东西|知识|英语)|刷题|练习|文献|教材|课本|pdf|markdown|^读一读$/.test(
    // Learning to edit/play media is a single media goal.
    s.replace(/学习?(?:怎么|如何)?(?:剪辑|剪视频|视频剪辑|剪片|编辑视频)/g, "剪辑")
      .replace(/学习(?:视频|影音|音频)/g, "视频")
  );
  const focus = /专注|专心|休息(?!日)|暂停一下|安静|独处|冥想|免打扰|勿扰|放空|放松一下|歇一会|静一静|番茄钟|不打扰/.test(s);
  const matches: ServiceKind[] = [];
  if (compare) matches.push("compare");
  if (routine) matches.push("create");
  if (media) matches.push("media");
  if (study) matches.push("study");
  if (focus) matches.push("focus");
  return matches.length === 1 ? matches[0] : null;
}

export function inferService(text: string, steps: string[] = []): Suggestion | null {
  if (typeof text !== "string" || !Array.isArray(steps) || steps.length > 32) return null;
  const goal=resourceGoal(text);
  if (goal && steps.every(s=>typeof s==="string" && (s===text || resourceGoal(s)?.resourceTopic===goal.resourceTopic))) return goal;
  const goals = new Set<ServiceKind>();
  for (const [i, raw] of [text, ...steps].entries()) {
    if (typeof raw !== "string" || raw.length > 650) return null;
    const input = raw.normalize("NFKC").trim();
    if (!input && !i) continue;
    if (!input || blocked(input) || blocked(input.replace(/\s+/g, ""))) return null;
    // The interview sometimes splits "学习剪辑视频" into a verb and its object.
    // Only join that pair when the full, unsplit request says the same thing.
    if (i && /^学习(?:怎么|如何)?$/.test(input) && typeof steps[i] === "string" &&
        /^(?:剪辑视频|剪视频|剪片)$/.test(steps[i]) && text.includes(input + steps[i])) continue;
    // A compound request may include steps the desk cannot do. Do not
    // silently discard a missing step or compete with the full workflow.
    for (const phrase of input.replace(/[,;。!?]+$/, "").split(/(?:[,;。]|然后|接着|再|顺便|同时还|并且?|或者|还是|和(?=做|读|写|学|听|看|玩|画|去))+/)) {
      const kind = classify(phrase);
      if (!kind) return null;
      goals.add(kind);
    }
  }
  return goals.size === 1 ? offer([...goals][0]) : null;
}

type Metadata = { name: string; size: number; type: string };
const kib = 1024;
function localFile(file: Metadata): Exclude<ServiceKind, "focus"> | null {
  if (!file || typeof file.name !== "string" || typeof file.type !== "string" ||
      !Number.isSafeInteger(file.size) || file.size <= 0 || file.name.length > 255 ||
      /[\p{Cc}\p{Cf}\p{Cs}<>\/\\:]/u.test(file.name) || /[. ]$/.test(file.name)) return null;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  // OS-provided MIME may be absent or generic. Never route a claim of
  // executable or active HTML content based on the extension alone.
  if (/html|javascript|ecmascript|svg|executable|msdownload|x-sh|x-bat|x-msdos/.test(type)) return null;
  if (/^.+\.(?:csv|tsv)$/.test(name) && file.size <= 256 * kib) return "compare";
  if (/^.+\.(?:txt|md|markdown)$/.test(name) && file.size <= 1024 * kib) return "study";
  if (/^.+\.(?:pdf|docx|pptx)$/.test(name) && file.size <= 8 * 1024 * kib) return "study";
  if (/^.+\.(?:mp4|m4v|webm|mkv|mov|ogv|mp3|wav|m4a|oga|ogg|flac|opus|aac)$/.test(name)) return "media";
  if (/^.+\.dbtool\.json$/.test(name) && file.size <= 16 * kib) return "create";
  return null;
}
export function routeFiles(files: ReadonlyArray<Metadata>): Suggestion | null {
  if (!Array.isArray(files) || files.length < 1 || files.length > 2) return null;
  const kind = localFile(files[0]);
  if (!kind || (files.length === 2 && (kind !== "compare" || localFile(files[1]) !== "compare"))) return null;
  return offer(kind);
}
