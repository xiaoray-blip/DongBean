import { cleaningSteps, recipes, type CleanStep, type Recipe } from "../serviceDesk";
import { inferService } from "../serviceIntent";
import type { WorldTask } from "../worldNeeds";
import { labels } from "./listTool";
import { check, isTask, route, type Payload } from "./protocol";
import { goalPace } from "./cycle/pace";

type Goal = { kind: WorldTask; reason: string; rules?: CleanStep[] };

const expressions: Record<CleanStep, RegExp> = {
  trim: /(?:去掉?|去除|清理|移除)?(?:首尾|两端|前后)(?:空格|空白)/g,
  compact: /(?:合并|压缩)(?:连续|多余|重复|多个)?(?:空格|空白)/g,
  unique: /(?:逐?行)?去重|(?:去掉|去除|移除)重复(?:的)?(?:项|行|内容|条目)/g,
  sort: /(?:按自然顺序|自然|升序)?排序|按升序排列/g,
  number: /(?:添加|自动|加上|加|打上|标上)?(?:编号|序号)/g
};
const connectors = /(?:做一个|做个|做成|生成|制作|创建|设计|开发|整理|清理|清洗|处理|帮我|把|将|给|这份|这张|这些|这个|我的|一个|一份|文本|文字|名单|清单|列表|数据|小工具|工具|一下|首先|最后|然后|接着|并且|先|再|并|和|的|吧|[,、;])/g;

// Several steps may form one goal only if every qualifier is accounted for.
// Never silently drop an unsupported request such as descending sort or upload.
function listGoal(goal: string): Goal | undefined {
  let rest = goal;
  const rules: CleanStep[] = [];
  for (const rule of cleaningSteps) {
    const stripped = rest.replace(expressions[rule], "");
    if (stripped !== rest) rules.push(rule);
    rest = stripped;
  }
  if (!rules.length && !/整理(?:这份|我的)?(?:名单|清单|列表|文本)/.test(goal)) return;
  check(!rest.replace(connectors, ""), "请确认清单需要的步骤和顺序。");
  if (/先|然后|再|接着|最后/.test(goal)) {
    const order = rules.map(key => goal.search(expressions[key]));
    check(order.every((at, i) => !i || order[i - 1] < at), "请确认顺序，整理工具会先清理空白、去重，再排序和编号。");
  }
  return {
    kind: "create",
    reason: rules.length ? rules.map(key => labels[key]).join("，") : "选择清单需要的整理步骤。",
    rules: rules.length ? rules : undefined
  };
}

const deferredOrDeclined = /日程|闹钟|明天|每[天周月]|定时|提醒|预约|稍后|别|禁止|不想|不准|不要|无需|勿(?!扰)|取消|跳过/;
const drawing = /^(?:打开|进入|用)?(?:画布|画板|画画|绘画|画一画|画个画|画一幅画|涂鸦|看图|整理图片)(?:一下|吧|啦)?$/;
const reading = /^(?:先)?整理(?:一下)?(?:这份|这些|我的)?(?:学习)?(?:资料|文档|材料|笔记|文章)(?:[,、]?(?:再|并且?|然后|顺便)?(?:生成|制作|做成|出|设计|准备)?(?:一些|一组|几道)?(?:填空)?(?:练习题?|题目|卡片|提纲|大纲))*$/;

function explicitGoal(raw: string): Goal | undefined {
  const text = raw.normalize("NFKC").replace(/[ \u3000]/g, "").replace(/[。!?]+$/, "");
  check(!deferredOrDeclined.test(text), "请确认现在要做的一件事。");
  const goal = text.replace(/^(?:请|麻烦)?(?:你)?(?:帮我|给我|我想要?|我要|想要?)?/, "");
  if (drawing.test(goal)) return { kind: "board", reason: "打开画布，直接开始画。" };
  if (reading.test(goal)) return { kind: "study", reason: "整理资料，按段落提取要点和填空练习。" };
  return listGoal(goal);
}

const selectors: Record<Recipe, RegExp> = {
  unit: /单位换算|换算单位/,
  budget: /收支|记账|账本/,
  stats: /数据速览|数据概览/,
  csv: /(?:清洗|清理)表格|(?:表格|数据)清洗/,
  list: /清单|名单|列表|文本(?:清理|整理|处理)|(?:整理|清理)文本|行去重|文本去重/
};

function requestedRecipe(text: string): Recipe | undefined {
  const goal = text.normalize("NFKC").replace(/\s/g, "");
  const matches = (Object.keys(selectors) as Recipe[]).filter(key => selectors[key].test(goal));
  check(matches.length <= 1, "请先选择一种工具。");
  return matches[0];
}

function numeral(value: string) {
  if (/^\d{1,3}$/.test(value) || value.includes(".")) return Number(value);
  const digit = (s: string) => "零一二三四五六七八九".indexOf(s);
  const parts = value.match(/^(一百)?零?(?:([一二三四五六七八九]?)十)?([一二三四五六七八九])?$/);
  if (!parts) return NaN;
  const [, hundreds, tens, ones] = parts;
  const tensValue = tens === undefined ? 0 : tens ? digit(tens) : 1;
  return (hundreds ? 100 : 0) + tensValue * 10 + (ones ? digit(ones) : 0);
}

export function minutesForFocus(text: string): number | undefined {
  const goal = text.normalize("NFKC").replace(/\s/g, "").replace(/两/g, "二");
  if (!/分钟|小时|刻钟|秒|[0-9]|半|[一二三四五六七八九十百]分|mins?\b/i.test(goal)) return;
  const duration = goal.match(/(?:[0-9零一二三四五六七八九十百]+(?:\.\d+)?个?半?小时半?|半小时|[0-9零一二三四五六七八九十百]+(?:分钟?|刻钟|minutes?|mins?))/i);
  const message = "请指定一个 1 到 120 分钟的整数时长。";
  check(duration, message);
  const rest = goal.replace(duration[0], "").replace(/一下|一会儿?/g, "");
  check(!/[0-9一二三四五六七八九十百半秒小时分刻+\-]/.test(rest), message);
  const token = duration[0].replace("个", "");
  const base = numeral(token.replace(/半|小时|分钟?|刻钟|minutes?|mins?/gi, ""));
  const minutes = token.includes("小时") ? base * 60 + (token.includes("半") ? 30 : 0)
    : base * (token.includes("刻钟") ? 15 : 1);
  check(Number.isInteger(minutes) && minutes >= 1 && minutes <= 120, message);
  return minutes;
}

export function planService(req: Payload) {
  check(req.text === undefined || (typeof req.text === "string" && req.text.length <= 650));
  const original=req.text?.trim()??"";
  const {goal:text}=goalPace(original);
  check(!original||text,"请说一件希望我在这里完成的事。");
  const specific = text ? explicitGoal(text) : undefined;
  const intent = specific ?? (text ? inferService(text) : null);
  const kind = text ? intent?.kind : req.kind;
  check(isTask(kind) && (req.kind === undefined || kind === req.kind), "请说一件希望我在这里完成的事。");

  const resourceTopic = intent && "resourceTopic" in intent ? intent.resourceTopic : undefined;
  const lesson = kind === "media" && (resourceTopic !== undefined || /学.*(?:剪辑|剪片|剪视频|编辑视频)/.test(text));
  const recipe = kind === "create" ? (specific ? "list" : requestedRecipe(text)) : undefined;
  const minutes = kind === "focus" ? minutesForFocus(text) : undefined;
  const plan = { ok: true, kind, lesson, recipe, minutes, rules: specific?.rules, resourceTopic };

  if (lesson) return {
    ...plan, reason: "用一段本地素材练习选段和回放。",
    steps: ["选一段素材", "标出起点和终点", "回放选段并核对时长"]
  };
  if (resourceTopic) return { ...plan, reason: intent!.reason, steps: ["匹配当前任务", "在工作空间选择资料", "就地查看或练习"] };
  if (recipe && recipe !== "list") {
    const name = recipes[recipe].name;
    return { ...plan, reason: "打开" + name + "，核对输入后再处理。", steps: ["打开" + name, "核对输入", "运行并查看结果"] };
  }
  const steps = route(kind);
  return { ...plan, reason: intent?.reason ?? steps[0], steps };
}
