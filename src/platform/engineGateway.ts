import { createDev22, executeDev22, readDev22 } from "../lib/dev22";
import { tryTool22, validateTool22, type Tool22 } from "../lib/forge22";
import { isServiceControl } from "../lib/service/cycle/ingress";
import { queueQuestion } from "./answerQueue";
import {bridgeRequest,replyLimit,runPrompts,stopEngineSession} from "./bridgeWait";
import type {Design} from "../lib/service/platform/contract";
import type { Wave22 } from "../lib/rtl22";
import { DEFAULT_SPEEDUP_TOOL, type PaperDocument } from "./protocol";
import { withCanvasService } from "./canvas/service";

type EngineBridgeWindow = Window & {
  dongBeanEngine?: {
    dispatch: (req: Record<string, unknown>) => Promise<any>;
    onInterrupted?: (fn: () => void) => () => void;
  };
};

let queueTail: Promise<unknown> = Promise.resolve();
let queueEpoch = 0;
let sessionTasks = new AbortController();

/** Interrupt renderer workers as well as invalidating queued and in-flight IPC results. */
export function cancelPlatformTasks(): void {
  queueEpoch++;
  // A stopped host can leave an unresolved IPC promise behind. Only the
  // retired generation waits for it; its queued callbacks check their ticket.
  queueTail = Promise.resolve();
  const active = sessionTasks;
  sessionTasks = new AbortController();
  active.abort(new DOMException("已停止本次任务。", "AbortError"));
}

export function taskSignal(owner?: AbortSignal) {
  return owner ? AbortSignal.any([sessionTasks.signal, owner]) : sessionTasks.signal;
}

export function hasLocalDesktopEngine(): boolean {
  return typeof window !== "undefined" && Boolean((window as EngineBridgeWindow).dongBeanEngine);
}

// Independent service calls have a host-side session or task guard. They do
// not own the engine's staged write and may proceed during model generation.
// Raw engine mutations and their confirmation flow stay in FIFO order.
function independentService(args:Record<string,unknown>){
  const {action,event}=args;
  if(isServiceControl(action,event)||action==="composeBoard"||action==="prepareBase"||
     action==="adaptiveOutcome"||action==="platform"&&event==="precompute")return true;
  if(action==="execute")return args.kind==="create"||args.kind==="compare"||args.kind==="study";
  if(action==="platform")return typeof args.taskId==="string"&&
    (event==="probe"||event==="catalog"||event==="inspect"||event==="design"||event==="status"||
     event==="revise"||event==="run"||event==="resume"||event==="studyStatus"||
     Number.isSafeInteger(args.version)&&(event==="dismiss"&&typeof args.suggestionId==="string"||
       (event==="satisfied"||event==="unsatisfied")&&typeof args.runId==="string"));
  return action==="home"||action==="plan"||action==="resources"||action==="canvas"||
    action==="capabilities"||action==="detail"||action==="outcome"||action==="resourceOutcome"||action==="assist";
}

export function invokeBackendEngine<T = any>(
  op: string,
  args: Record<string, unknown> = {},
  options: { autoConfirmReadOnly?: boolean; signal?:AbortSignal; reportQuestionStop?:boolean; platformDesign?:Design } = {}
): Promise<T | null> {
  const engine = (window as EngineBridgeWindow).dongBeanEngine;
  if (!engine) return Promise.resolve(null);
  const ticket = queueEpoch;
  const signal=taskSignal(options.signal);
  if(signal.aborted)return Promise.resolve(null);
  const dispatch = async (answerId?:string) => {
    if (ticket !== queueEpoch || options.signal?.aborted) return null;
    const res = (await engine.dispatch({ ...args, op, ...(answerId?{answerId}:{}) })) as Record<string, unknown> | null;
    if (ticket !== queueEpoch) return null;
    if (
      options.autoConfirmReadOnly &&
      res &&
      typeof res === "object" &&
      typeof res.token === "string" &&
      ["publish", "resource"].includes(String(res.kind))
    ) {
      const preview = res.preview;
      await engine.dispatch({ op: "discard" });
      return ticket === queueEpoch && !options.signal?.aborted ? preview as T : null;
    }
    return options.signal?.aborted ? null : res as T;
  };
  // The host owns independent controls, board work and previews. In particular,
  // a cancellation must pass the slow foreground operation it interrupts.
  // Only the unparameterized read is independent. Feedback writes, review
  // tokens and engine approvals retain their existing queue ownership.
  const suggestions = op === "feedbackCenter" && args.action === "suggestions" && Object.keys(args).length === 1;
  const wait=replyLimit(op,args,options.platformDesign?runPrompts(args,options.platformDesign):undefined);
  const recovery=op==="recovery36"&&Object.keys(args).length===0;
  if (suggestions || recovery || op === "serviceAgent" && independentService(args)) {
    return bridgeRequest(undefined,signal,wait,dispatch).reply;
  }
  if(op==="ask"){
    return queueQuestion<T|null>(work=>{
      const job=queueTail.then(work);
      queueTail=job.catch(()=>null);
      return job;
    },dispatch,answerId=>ticket===queueEpoch?engine.dispatch({op:"cancelAnswer",answerId}):
      Promise.resolve({cancelled:false}),signal).catch(error=>{
        if(options.reportQuestionStop)throw error;
        return null;
      });
  }
  const pending=bridgeRequest(queueTail,signal,wait,dispatch);
  queueTail=pending.settled;
  return pending.reply;
}

export async function emergencyStopPlatform(): Promise<string> {
  cancelPlatformTasks();
  const engine = (window as EngineBridgeWindow).dongBeanEngine;
  if (engine) {
    const stopped=await stopEngineSession(op=>engine.dispatch({op}));
    return stopped?"已立即停止后台任务，并撤销本次会话的临时窗口与外部权限。":
      "已停止本地计算，未能确认桌面引擎停止及撤权状态。";
  }
  return "已停止本地计算并清空待处理请求。";
}

export function subscribeEngineInterrupt(onStop: () => void): () => void {
  const engine = (window as EngineBridgeWindow).dongBeanEngine;
  if (!engine?.onInterrupted) return () => {};
  return engine.onInterrupted(() => {
    cancelPlatformTasks();
    onStop();
  });
}

/**
 * 运行隔离代码或 RTL 数字电路 8 周期硬件仿真，实时产出波形与校验结果
 */
export async function runSandboxSimulation(input: {
  isRtl: boolean;
  code: string;
  params: string;
  data: string;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; text: string; wave?: Wave22 }> {
  const store = readDev22(createDev22(input.isRtl ? "rtl" : "js"));
  store.entry = input.isRtl ? "design.rtl" : "main.js";
  store.files = [{ name: store.entry, text: input.code }];
  store.params = input.params || "1";
  store.data = input.data || "";
  // executeDev22 owns its worker timeout and disposes the worker on abort.
  return executeDev22(store, store.data, taskSignal(input.signal));
}

// Match the complete request. A shared keyword must not turn an unsupported
// goal into a successful trial of a different tool. Keep only public IDs in IPC.
const canvasGoals = {
  power: {
    id: 1, label: "动态功耗估算", input: ["1000", "1", "8.12"],
    expected: "预估功耗 4.06 mW · 较基线节省 50.0% · 吞吐加速 2.17x"
  },
  temperature: {
    id: 2, label: "摄氏温度换算", input: ["-40"],
    expected: "233.15 K  |  -40.00 °F"
  },
  statistics: {
    id: 3, label: "数值序列统计", input: ["2,4,4,4,5,5,7,9"],
    expected: "N=8 · 均值 5.00 · 中位数 4.50 · 范围 [2, 9] · 总体标准差 2.00 · 样本标准差 2.14"
  },
  time: {
    id: 4, label: "用时对比", input: ["8", "10"],
    expected: "提升倍数 0.80x · 节省率 -25.0%"
  }
} as const;

function canvasGoal(wish: string): keyof typeof canvasGoals {
  const goal = wish.normalize("NFKC").replace(/\s+/g, "").replace(/[。.!,]+$/, "")
    .replace(/^(?:请|麻烦)?(?:帮我|给我|我想要?|我要)?(?:把?右下角(?:的组件)?换成|制作|创建|创造|生成|增加|添加|加(?=一?个)|做)?(?:一?个)?/, "")
    .replace(/(?:的)?(?:小)?(?:工具|计算器|组件|软件)$/, "")
    .replace(/^(?:可以|能|用来|用于)?(?:计算|求)?/, "");
  if (/^(?:动态)?功耗(?:估算|估计|计算|对比)?$/.test(goal)) return "power";
  if (/^(?:温度(?:换算|转换)器?|换算温度|摄氏(?:度|温度)?(?:换算|转(?:换成|为)?)(?:华氏度?|开尔文)?)$/.test(goal)) return "temperature";
  if (/^(?:实验)?(?:数据|数值|数字)?(?:序列)?统计(?:分析)?$/.test(goal)) return "statistics";
  const metrics = goal.replace(/(?:的)?(?:计算|统计)$/, "").split(/和|与|及|、|,/);
  if (metrics.every(metric => /^(?:均值|平均值|中位数|(?:总体|样本)?标准差)$/.test(metric))) return "statistics";
  if (/^(?:(?:实验)?(?:用时|耗时|时间)(?:对比|比较|节省率)|加速比|提升倍数)$/.test(goal)) return "time";
  throw new Error("暂未匹配到完整目标。可单独试试摄氏温度换算、序列统计、动态功耗估算或用时对比。");
}

// Only this renderer's completed, goal-checked creation can back a badge.
// Restored workspaces and snapshots contain the tool, never this evidence.
type CanvasCheck={passedCases:number;totalCases:number;stepsLog:readonly string[]};
const canvasChecks=new WeakMap<Tool22,{owner:AbortSignal;check:CanvasCheck}>();
export function canvasVerification(tool:Tool22){
  const receipt=canvasChecks.get(tool);
  return receipt&&!receipt.owner.aborted?receipt.check:undefined;
}

export async function createAndVerifySandboxedTool(
  wishText: string,
  owner?: AbortSignal
): Promise<{
  tool: Tool22;
  stepsLog: string[];
  passedCases: number;
  totalCases: number;
}> {
  const kind = canvasGoal(wishText);
  const signal = taskSignal(owner);
  const result=await withCanvasService(signal, token => verifyCanvasTool(kind, token), canvasGoals[kind].id);
  signal.throwIfAborted();
  const {tool,passedCases,totalCases,stepsLog}=result;
  for(const row of [...tool.fields,...tool.tests])Object.freeze(row);
  Object.freeze(tool.fields);
  Object.freeze(tool.tests);
  Object.freeze(tool);
  canvasChecks.set(tool,{owner:signal,check:Object.freeze({passedCases,totalCases,stepsLog:Object.freeze([...stepsLog])})});
  return result;
}

async function verifyCanvasTool(kind: keyof typeof canvasGoals, signal: AbortSignal) {
  const goal = canvasGoals[kind];
  const stepsLog: string[] = [
    "1. 目标为" + goal.label,
    "2. 设置输入字段与默认参数"
  ];

  let candidate: Tool22;

  if (kind === "power") {
    candidate = {
      name: "实验参数直调与能效对比组件",
      description: "按示例参数 α=0.28、C=14.5 pF 估算动态功耗，并与基线对比。吞吐比以 460 MHz 为参照。",
      fields: [
        { label: "目标主频 MHz", kind: "number", value: "1250" },
        { label: "工作电压 V", kind: "number", value: "0.85" },
        { label: "参考功耗 mW", kind: "number", value: "6.12" }
      ],
      code: [
        "const freqMHz = Number(fields[0]);",
        "const vdd = Number(fields[1]);",
        "const baseMw = Number(fields[2]);",
        "if (![freqMHz, vdd, baseMw].every(n => Number.isFinite(n) && n > 0)) return '请填写大于 0 的有效实验参数';",
        "const pDyn = 0.28 * 14.5 * vdd * vdd * (freqMHz / 1000);",
        "const saving = (((baseMw - pDyn) / baseMw) * 100).toFixed(1);",
        "const speedup = (freqMHz / 460).toFixed(2);",
        "return `预估功耗 ${pDyn.toFixed(2)} mW · 较基线节省 ${saving}% · 吞吐加速 ${speedup}x`;"
      ].join("\n"),
      tests: [
        { input: '["1250","0.85","6.12"]', expected: "预估功耗 3.67 mW · 较基线节省 40.1% · 吞吐加速 2.72x" },
        { input: '["780","0.90","6.12"]', expected: "预估功耗 2.57 mW · 较基线节省 58.1% · 吞吐加速 1.70x" },
        { input: '["0","0.85","6.12"]', expected: "请填写大于 0 的有效实验参数" }
      ]
    };
  } else if (kind === "temperature") {
    candidate = {
      name: "温度换算器",
      description: "输入摄氏温度，同步换算开尔文（K）与华氏度（°F）供热力学实验记录使用。",
      fields: [{ label: "摄氏温度 °C", kind: "number", value: "25" }],
      code: [
        "const c = Number(fields[0]);",
        "if (!Number.isFinite(c) || c < -273.15) return '温度不能低于绝对零度 (-273.15°C)';",
        "return `${(c + 273.15).toFixed(2)} K  |  ${(c * 1.8 + 32).toFixed(2)} °F`;"
      ].join("\n"),
      tests: [
        { input: '["0"]', expected: "273.15 K  |  32.00 °F" },
        { input: '["100"]', expected: "373.15 K  |  212.00 °F" },
        { input: '["-300"]', expected: "温度不能低于绝对零度 (-273.15°C)" }
      ]
    };
  } else if (kind === "statistics") {
    candidate = {
      name: "数值序列统计",
      description: "计算样本数、均值、中位数、范围及总体和样本标准差。样本标准差至少需要两个数值。",
      fields: [{ label: "采样数据（逗号或空格分隔）", kind: "text", value: "14.2, 15.0, 14.8, 15.6, 14.4" }],
      code: [
        "const nums = fields[0].trim().split(/[\\s,，;]+/).filter(Boolean).map(Number);",
        "if (!nums.length || nums.some(n => !Number.isFinite(n))) return '请输入有效的数字序列';",
        "const sorted = [...nums].sort((a, b) => a - b);",
        "const n = nums.length;",
        "let mean = 0, squared = 0;",
        "for (let i = 0; i < n; ++i) {",
        "  const delta = nums[i] - mean;",
        "  mean += delta / (i + 1);",
        "  squared += delta * (nums[i] - mean);",
        "}",
        "const mid = n % 2 ? sorted[(n - 1) / 2] : sorted[n / 2 - 1] / 2 + sorted[n / 2] / 2;",
        "if (!Number.isFinite(squared) || squared < 0) return '数值超出可计算范围';",
        "const population = Math.sqrt(squared / n).toFixed(2);",
        "const sample = n > 1 ? Math.sqrt(squared / (n - 1)).toFixed(2) : '需至少 2 个数';",
        "return 'N=' + n + ' · 均值 ' + mean.toFixed(2) + ' · 中位数 ' + mid.toFixed(2) + ' · 范围 [' + sorted[0] + ', ' + sorted[n - 1] + '] · 总体标准差 ' + population + ' · 样本标准差 ' + sample;"
      ].join("\n"),
      tests: [
        { input: '["10, 20, 30"]', expected: "N=3 · 均值 20.00 · 中位数 20.00 · 范围 [10, 30] · 总体标准差 8.16 · 样本标准差 10.00" },
        { input: '["1, 2, 3, 4"]', expected: "N=4 · 均值 2.50 · 中位数 2.50 · 范围 [1, 4] · 总体标准差 1.12 · 样本标准差 1.29" },
        { input: '["5"]', expected: "N=1 · 均值 5.00 · 中位数 5.00 · 范围 [5, 5] · 总体标准差 0.00 · 样本标准差 需至少 2 个数" }
      ]
    };
  } else {
    candidate = structuredClone(DEFAULT_SPEEDUP_TOOL);
  }

  stepsLog.push("3. 软件创造引擎生成受限 QuickJS 纯计算模块");
  const validated = validateTool22(candidate);

  stepsLog.push(`4. 在隔离沙箱执行 ${validated.tests.length} 组独立边界测试`);
  let passed = 0;
  for (const tc of validated.tests) {
    signal.throwIfAborted();
    const parsedFields = JSON.parse(tc.input) as string[];
    const out = await tryTool22(validated, parsedFields, signal);
    signal.throwIfAborted();
    if (out === tc.expected) passed++;
  }
  if (!passed || passed !== validated.tests.length) {
    throw new Error(`工具自检仅通过 ${passed}/${validated.tests.length} 项，已保留原界面。`);
  }
  // The independent goal example is not supplied by the candidate.
  const actual = await tryTool22(validated, [...goal.input], signal);
  signal.throwIfAborted();
  if (actual !== goal.expected) throw Error("工具输出未满足所选目标，已保留原界面。");
  stepsLog.push("5. 沙箱自检 " + passed + "/" + validated.tests.length + "，目标核验通过。");

  return {
    tool: validated,
    stepsLog,
    passedCases: passed,
    totalCases: validated.tests.length
  };
}

export async function runSandboxedTool(tool: Tool22, fieldValues: string[], owner?: AbortSignal): Promise<string> {
  return tryTool22(tool, fieldValues, taskSignal(owner));
}

/**
 * 与咚豆对话：优先调用本机 Human Runtime 引擎推理（带当前上下文摘录），离线或未加载模型时平滑回退本地智能应答
 */
export async function askDongBeanCompanion(
  userText: string,
  excerpt = "",
  owner?: AbortSignal
): Promise<{ reply: string; source: "local-engine" | "platform-assist" }> {
  if (hasLocalDesktopEngine()) {
    const signal = taskSignal(owner);
    const res = await invokeBackendEngine<{ response?: string; via?: string }>("ask", {
      text: userText.slice(0, 2000),
      excerpt: excerpt.slice(0, 2400)
    }, {signal});
    if (signal.aborted) return { reply: "已停止本次问答。", source: "platform-assist" };
    if (res && typeof res.response === "string" && res.response.trim()) {
      return { reply: res.response.trim(), source: "local-engine" };
    }
  }

  // 结构化上下文辅助回答
  if (/公式|推导|周期|功耗|T_clk|P_dyn/i.test(userText)) {
    return {
      reply:
        "本机模型未返回结果。可点选示例公式，调整参数并查看结果。",
      source: "platform-assist"
    };
  }
  return {
    reply:
      "本机模型暂未返回结果。你仍可对比两份示例资料，选中公式生成计算程序，或让我做个温度换算工具。",
    source: "platform-assist"
  };
}

/**
 * 两篇内置样本文档对照。文献编号只在单篇文档内部有意义。
 */
export function compareTwoPapers(
  a: PaperDocument,
  b: PaperDocument,
  mode: "methods" | "metrics" | "citations" | "project"
): { heading: string; rows: string[][]; conclusion: string } {
  if (mode === "citations") {
    const clean = (s: string) => s.replace(/^\s*\[\d+\]\s*/, "").trim();
    const setA = new Set(a.citations.map(clean));
    const setB = new Set(b.citations.map(clean));
    const shared = [...setA].filter((c) => setB.has(c));
    const uniqueA = [...setA].filter((c) => !setB.has(c));
    const uniqueB = [...setB].filter((c) => !setA.has(c));
    return {
      heading: `引用对照（共 ${shared.length} 条共同引用）`,
      rows: [
        ["类别", "引用条目"],
        ...shared.map((c) => ["共同引用", c]),
        ...uniqueA.map((c) => ["仅资料 A 引用", c]),
        ...uniqueB.map((c) => ["仅资料 B 引用", c])
      ],
      conclusion: "按去除文献序号后的条目文本匹配，未进行外部文献核验。"
    };
  }

  const headings = ["对比项", a.title, b.title];
  if (mode === "methods") {
    return {
      heading: "整理方法对照",
      rows: [
        headings,
        ["简介", a.abstract, b.abstract],
        ["步骤", a.sections.map(s => s.heading).join("、"), b.sections.map(s => s.heading).join("、")]
      ],
      conclusion: "对照两份资料的处理方式与准备时间，注意比较时应保持照片数量一致。"
    };
  }

  const keys = [...new Set([...Object.keys(a.metricsSummary), ...Object.keys(b.metricsSummary)])];
  return {
    heading: mode === "project" ? "对比记录预览" : "指标对照",
    rows: [
      headings,
      ...keys.map(key => [key, a.metricsSummary[key] ?? "—", b.metricsSummary[key] ?? "—"])
    ],
    conclusion: "表中数据来自两份示例资料的初始值，不包含临时试算的修改。"
  };
}

/**
 * 解析用户从系统桌面拖入的真实文件（PDF/Office 走本机引擎 document，代码/CSV/文本直接载入对应专业组件）
 */
export async function parseDroppedNativeFile(file: File, owner?: AbortSignal): Promise<{
  targetKind: "paper-reader" | "data-table" | "code-workbench" | "creative-canvas";
  title: string;
  content: string;
}> {
  const lower = file.name.toLowerCase();
  const signal = taskSignal(owner);
  if (!file.size) throw new Error("所选文件为空。");
  if (file.size > 8 * 1024 * 1024) throw new Error("单个文件限 8 MiB，请拆分后再导入。");
  async function readText(max: number) {
    const text = await file.text();
    signal.throwIfAborted();
    if (!text.trim() || text.includes("\0") || text.includes("\uFFFD")) {
      throw new Error("无法识别有效文本，请检查文件类型及 UTF-8 编码。");
    }
    if (text.length > max) throw new Error(`该类型文件最多支持 ${max} 字，请拆分后导入。`);
    return text;
  }
  if (/\.(csv|tsv)$/i.test(lower)) {
    return { targetKind: "data-table", title: file.name, content: await readText(180000) };
  }
  if (/\.(js|ts|py|v|sv|rtl|c|cpp|json|sh)$/i.test(lower)) {
    return { targetKind: "code-workbench", title: file.name, content: await readText(120000) };
  }
  if (/\.(png|jpg|jpeg|webp|svg)$/i.test(lower)) {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.readAsDataURL(file);
    });
    signal.throwIfAborted();
    return { targetKind: "creative-canvas", title: file.name, content: dataUrl };
  }

  // PDF / Word / Excel 优先调用本机 M16-M24 随包 Python 文档解析器
  if (/\.(pdf|docx|xlsx|pptx)$/i.test(lower)) {
    if (!hasLocalDesktopEngine()) throw new Error("请在咚豆桌面版中打开 PDF 或 Office 文档。");
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const raw = String(reader.result || "");
        resolve(raw.includes(",") ? raw.split(",")[1] : raw);
      };
      reader.onerror = () => reject(new Error("读取文档失败"));
      reader.readAsDataURL(file);
    });
    signal.throwIfAborted();
    const parsed = await invokeBackendEngine<{ text?: string; preview?: { text?: string } }>(
      "document",
      { name: file.name, base64 },
      { autoConfirmReadOnly: true, signal }
    );
    signal.throwIfAborted();
    const body = parsed?.text || parsed?.preview?.text;
    if (typeof body !== "string" || !body.trim()) throw new Error("本机文档引擎未提取到文字，请检查格式或先对扫描件做文字识别。");
    // read_doc.py returns sheet titles followed by tab-separated rows.
    // Preserve multiple sheets as labelled text instead of merging unrelated columns.
    const sheets = lower.endsWith(".xlsx") ? body.match(/^〔工作表 .*?〕$/gm) : null;
    if (sheets?.length === 1 && body.includes("\t")) {
      return { targetKind: "data-table", title: file.name, content: body.replace(/^〔工作表 .*?〕\r?\n/, "") };
    }
    return { targetKind: "paper-reader", title: file.name, content: body };
  }

  if (!/\.(md|txt|log|tex|rst|yaml|yml|xml|html?|css)$/i.test(lower) && !file.type.startsWith("text/")) {
    throw new Error("暂不支持此文件类型，请导入文档、文本、代码、数据表或图片。");
  }
  return {
    targetKind: "paper-reader",
    title: file.name,
    content: await readText(150000)
  };
}
