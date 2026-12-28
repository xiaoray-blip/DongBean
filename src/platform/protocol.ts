import type { Tool22 } from "../lib/forge22";
import type { Wave22 } from "../lib/rtl22";

export type MaterialTone = "porcelain" | "paper" | "obsidian";
export type RhythmMode = "auto" | "work" | "study" | "rest";

export type ComponentKind =
  | "omni-start"
  | "web-isolated"
  | "paper-reader"
  | "code-workbench"
  | "waveform-chart"
  | "data-table"
  | "creative-canvas"
  | "experiment-log"
  | "media-game"
  | "native-bridge"
  | "dynamic-applet";

export type SingleLayoutNode = {
  type: "single";
  id: string;
  componentId: string;
  exclusive?: boolean;
};

export type SplitLayoutNode = {
  type: "split";
  id: string;
  direction: "horizontal" | "vertical";
  ratio: number;
  pinnedFirst?: boolean;
  pinnedSecond?: boolean;
  first: LayoutNode;
  second: LayoutNode;
};

export type FreeCardPosition = {
  componentId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
};

export type FreeLayoutNode = {
  type: "free";
  id: string;
  cards: FreeCardPosition[];
};

export type SwipeLayoutNode = {
  type: "swipe";
  id: string;
  axis: "vertical" | "horizontal";
  activeIndex: number;
  itemIds: string[];
  label?: string;
};

export type LayoutNode =
  | SingleLayoutNode
  | SplitLayoutNode
  | FreeLayoutNode
  | SwipeLayoutNode;

export type DataBinding = {
  id: string;
  fromId: string;
  fromPort: "simWave" | "csvData" | "metrics" | "selectedFormula" | "codeSnapshot";
  toId: string;
  toPort: "waveSource" | "tableSource" | "chartSource" | "logAppend";
};

export type PaperFormula = {
  id: string;
  latexText: string;
  plainExpr: string;
  meaning: string;
  derivation: string;
  pythonCode: string;
  variables: Array<{ symbol: string; label: string; min: number; max: number; step: number; defaultValue: number; unit: string }>;
  evaluate: (vars: Record<string, number>) => number;
  unit: string;
};

export type PaperDocument = {
  id: string;
  title: string;
  authors: string;
  venue: string;
  abstract: string;
  sections: Array<{
    id: string;
    heading: string;
    paragraphs: string[];
    formula?: PaperFormula;
  }>;
  metricsSummary: Record<string, string>;
  citations: string[];
};

export type ExperimentSnapshot = {
  id: string;
  runLabel: string;
  variantTitle: string;
  params: string;
  clockMHz: number;
  powerMw: number;
  areaUm2: number;
  passText: string;
  codeExcerpt: string;
  at: number;
};

export type ComponentInstance = {
  id: string;
  kind: ComponentKind;
  title: string;
  subtitle?: string;
  config: Record<string, unknown>;
};

export type EnvironmentSpec = {
  id: string;
  name: string;
  description: string;
  revision: number;
  tone: MaterialTone;
  muscleMemoryLocked: boolean;
  layout: LayoutNode;
  components: Record<string, ComponentInstance>;
  bindings: DataBinding[];
  updatedAt: number;
};

/**
 * 以人为主体的正循环验证契约：
 * - 先验证：新布局、新软件组件、新陪伴边界均先以试用验证态运行
 * - 沉默不算同意：不弹窗追问；若用户未明确认可，会话结束不推广为长期习惯
 * - 没改善就退回：一键恢复 previousEnv / previousRhythm，且保留用户写下的内容数据
 */
export type PositiveLoopTrial = {
  id: string;
  kind: "environment" | "component" | "rhythm" | "layout";
  title: string;
  question: string;
  scopeOptions: Array<{ key: string; label: string }>;
  selectedScopeKey: string;
  previousEnvSnapshot: EnvironmentSpec;
  previousRhythm?: RhythmMode;
  previousCompanionQuiet?: boolean;
  targetSlotComponentId?: string;
  createdAt: number;
};

export type AdoptedPersonalRule = {
  id: string;
  title: string;
  scopeKey: string;
  scopeLabel: string;
  kind: "rest-quiet" | "environment-default" | "workflow" | "layout-preference";
  envId?: string;
  rhythm?: RhythmMode;
  companionQuiet?: boolean;
  adoptedAt: number;
};

export type DemonstratedStep = {
  id: string;
  verb: string;
  targetId: string;
  targetTitle: string;
  detail: string;
  input?: { params?: string; values?: string[] };
  at: number;
};

export type PersonalWorkflow = {
  id: string;
  name: string;
  triggerStepVerb: string;
  steps: DemonstratedStep[];
  createdAt: number;
};

export type TypedDragPayload = {
  kind: "paper" | "csv-dataset" | "code-snapshot" | "formula" | "component-slot";
  sourceId: string;
  title: string;
  data: Record<string, unknown>;
};

export type LiveBusSignal = {
  wavesBySource: Record<string, Wave22>;
  csvBySource: Record<string, { title: string; csv: string }>;
  snapshots: ExperimentSnapshot[];
  highlightedAnchor: { componentId: string; sectionId: string; note: string } | null;
};

// The same fictional inputs feed the reader, charts and comparison tool.
const examplePhotos = 120;
const exampleSize = 4;
const sortingMethods = [
  { id: "paper-demo-a", title: "分组整理", prep: 5, rate: 6 },
  { id: "paper-demo-b", title: "逐张整理", prep: 0, rate: 4 }
];
const sortingTime = (n: number, rate: number, prep: number) => Number((n / rate + prep).toFixed(2));

export const SEED_PAPERS: PaperDocument[] = sortingMethods.map(({id,title,prep,rate}) => ({
  id, title: title + "照片",
  authors: "咚豆示例", venue: "虚构案例 · 不会读取本机照片",
  abstract: "假设要整理 " + examplePhotos + " 张照片。" + (prep ? "先分组，再按组处理。" : "不预先分组，逐张处理。"),
  sections: [
    {
      id: "sec-duration", heading: "1. 估算用时",
      paragraphs: [(prep ? "分组需要 " + prep + " 分钟。" : "无需准备。") + "假设之后每分钟可整理 " + rate + " 张。试着改变照片数量，看看总用时怎样变化。"],
      formula: {
        id: "duration", latexText: "T = count / rate + prep", plainExpr: "count / rate + prep",
        meaning: "总用时包括整理照片的时间和准备时间。",
        derivation: "照片数除以每分钟处理的张数，得到处理时间。再加上准备时间。",
        pythonCode: "count, rate, prep = " + [examplePhotos,rate,prep].join(", ") + "\nprint(count / rate + prep)",
        variables: [
          { symbol:"count", label:"照片数量", min:1, max:600, step:1, defaultValue:examplePhotos, unit:"张" },
          { symbol:"rate", label:"整理速度", min:1, max:20, step:1, defaultValue:rate, unit:"张/分钟" },
          { symbol:"prep", label:"准备时间", min:0, max:30, step:1, defaultValue:prep, unit:"分钟" }
        ],
        evaluate: v => sortingTime(v.count,v.rate,v.prep), unit: "分钟"
      }
    },
    {
      id: "sec-volume", heading: "2. 估算文件大小",
      paragraphs: ["比较两种整理方法时，假设照片的数量和平均大小保持不变。"],
      formula: {
        id:"volume", latexText:"S = count * size", plainExpr:"count * size",
        meaning: "估算全部照片占用的存储空间。",
        derivation: "将照片数量乘以单张照片的平均大小，忽略目录等额外开销。",
        pythonCode: "count, size = " + [examplePhotos,exampleSize].join(", ") + "\nprint(count * size)",
        variables: [
          { symbol:"count", label:"照片数量", min:1, max:600, step:1, defaultValue:examplePhotos, unit:"张" },
          { symbol:"size", label:"平均大小", min:0.5, max:20, step:0.5, defaultValue:exampleSize, unit:"MB" }
        ],
        evaluate: v => Number((v.count*v.size).toFixed(2)), unit:"MB"
      }
    }
  ],
  metricsSummary: {
    "照片数量": examplePhotos + " 张", "准备时间": prep + " 分钟", "整理速度": rate + " 张/分钟",
    "预计用时": sortingTime(examplePhotos,rate,prep) + " 分钟", "预计大小": examplePhotos * exampleSize + " MB"
  },
  citations: ["[1] 示例数据 · 照片清单", "[2] 示例步骤 · " + title]
}));

export const RTL_VARIANTS = [
  {
    id: "code-rtl-v1",
    title: "进阶示例 A · 基础运算",
    badge: "代码示例 A",
    clockMHz: 460,
    powerMw: 6.12,
    areaUm2: 980,
    params: "1",
    data: "rst,en,a,b,expect_sum\n1,0,0,0,0\n0,1,2,3,6\n0,1,5,3,21\n0,0,4,3,21\n0,1,6,7,63\n0,1,255,255,65088\n0,1,32,16,64\n1,1,2,3,0",
    code: [
      "// 实现 A：单周期直接乘累加基线（无操作数隔离）",
      "input rst:1",
      "input en:1",
      "input a:8",
      "input b:8",
      "reg acc:16 = 0",
      "wire product:16 = a * b",
      "next acc = rst ? 0 : en ? acc + product * param : acc",
      "out sum:16 = acc",
      "out active_bus:16 = product"
    ].join("\n")
  },
  {
    id: "code-rtl-v2",
    title: "进阶示例 B · 条件运算",
    badge: "代码示例 B",
    clockMHz: 780,
    powerMw: 4.45,
    areaUm2: 1160,
    params: "1",
    data: "rst,en,a,b,expect_sum\n1,0,0,0,0\n0,1,2,3,6\n0,1,5,3,21\n0,0,4,3,21\n0,1,6,7,63\n0,1,255,255,65088\n0,1,32,16,64\n1,1,2,3,0",
    code: [
      "// 实现 B：en=0 时锁定乘法操作数，消除空闲周期无效翻转",
      "input rst:1",
      "input en:1",
      "input a:8",
      "input b:8",
      "reg acc:16 = 0",
      "wire ga:8 = en ? a : 0",
      "wire gb:8 = en ? b : 0",
      "wire product:16 = ga * gb",
      "next acc = rst ? 0 : en ? acc + product * param : acc",
      "out sum:16 = acc",
      "out gated_prod:16 = product",
      "out low_power_idle:1 = en ? 0 : 1"
    ].join("\n")
  },
  {
    id: "code-rtl-v3",
    title: "进阶示例 C · 分步运算",
    badge: "代码示例 C",
    clockMHz: 1250,
    powerMw: 3.67,
    areaUm2: 1420,
    params: "1",
    data: "rst,en,a,b,expect_sum\n1,0,0,0,0\n0,1,2,3,6\n0,1,5,3,21\n0,0,4,3,21\n0,1,6,7,63\n0,1,255,255,65088\n0,1,32,16,64\n1,1,2,3,0",
    code: [
      "// 实现 C：四级重定时等效吞吐 + 饱和溢出指示 + 细粒度门控",
      "input rst:1",
      "input en:1",
      "input a:8",
      "input b:8",
      "reg acc:16 = 0",
      "wire ga:8 = (en & (rst ? 0 : 1)) ? a : 0",
      "wire gb:8 = (en & (rst ? 0 : 1)) ? b : 0",
      "wire product:16 = ga * gb",
      "wire next_val:16 = acc + product * param",
      "next acc = rst ? 0 : en ? next_val : acc",
      "out sum:16 = acc",
      "out pipe_valid:1 = en & (rst ? 0 : 1)",
      "out high_load:1 = product > 1024 ? 1 : 0"
    ].join("\n")
  }
];

export const SAMPLE_CSV_DATASETS: Array<{ id: string; title: string; csv: string }> = [
  {
    id: "csv-compare", title: "整理方式对比.csv",
    csv: ["整理方式,总时间（分钟）,准备时间（分钟）,速度（张/分钟）",
      ...sortingMethods.map(({title,rate,prep}) => [title,sortingTime(examplePhotos,rate,prep),prep,rate].join(","))
    ].join("\n")
  },
  {
    id: "csv-duration", title: "照片数量与用时.csv",
    csv: ["照片数量,分组整理（分钟）,逐张整理（分钟）",
      ...[30,60,90,120,150].map(n => [n,...sortingMethods.map(({rate,prep}) => sortingTime(n,rate,prep))].join(","))
    ].join("\n")
  }
];

export const DEFAULT_SPEEDUP_TOOL: Tool22 = {
  name: "用时对比计算器",
  description: "输入两种方案的用时，比较效率和节省的时间比例。",
  fields: [
    { label: "原用时（分钟）", kind: "number", value: "30" },
    { label: "现用时（分钟）", kind: "number", value: "25" }
  ],
  code: [
    "const base = Number(fields[0]);",
    "const curr = Number(fields[1]);",
    "if (!Number.isFinite(base) || !Number.isFinite(curr) || base <= 0 || curr <= 0) return '请输入大于 0 的有效数值';",
    "const ratio = (base / curr).toFixed(2);",
    "const saved = (((base - curr) / base) * 100).toFixed(1);",
    "return `提升倍数 ${ratio}x · 节省率 ${saved}%`;"
  ].join("\n"),
  tests: [
    { input: '["12","4"]', expected: "提升倍数 3.00x · 节省率 66.7%" },
    { input: '["20","15"]', expected: "提升倍数 1.33x · 节省率 25.0%" },
    { input: '["10","0"]', expected: "请输入大于 0 的有效数值" }
  ]
};

export function createMinimalEnvironment(tone: MaterialTone = "porcelain"): EnvironmentSpec {
  return {
    id: "env-minimal-start",
    name: "极简起点",
    description: "安静、无预设打扰的个人计算起点——搜索、打开文件、查阅资料，或直接创造所需环境。",
    revision: 1,
    tone,
    muscleMemoryLocked: false,
    layout: {
      type: "single",
      id: "layout-root-minimal",
      componentId: "comp-omni-start"
    },
    components: {
      "comp-omni-start": {
        id: "comp-omni-start",
        kind: "omni-start",
        title: "个人计算起点",
        config: {}
      }
    },
    bindings: [],
    updatedAt: Date.now()
  };
}

export function createChipResearchEnvironment(tone: MaterialTone = "paper"): EnvironmentSpec {
  const components: Record<string, ComponentInstance> = {
    "comp-paper-main": {
      id: "comp-paper-main",
      kind: "paper-reader",
      title: "示例资料 · 整理方案",
      subtitle: "选中公式验算，或拖动另一份资料对比",
      config: { paperId: "paper-demo-a" }
    }
  };

  for (const v of RTL_VARIANTS) {
    components[v.id] = {
      id: v.id,
      kind: "code-workbench",
      title: v.title,
      subtitle: v.badge,
      config: {
        variantId: v.id,
        code: v.code,
        params: v.params,
        data: v.data,
        clockMHz: v.clockMHz,
        powerMw: v.powerMw,
        areaUm2: v.areaUm2
      }
    };
  }

  components["comp-sim-waveform"] = {
    id: "comp-sim-waveform",
    kind: "waveform-chart",
    title: "仿真波形与性能曲线",
    subtitle: "随上方代码刷动实时重绘 · 支持拖入 CSV 更换数据源",
    config: {
      displayMode: "waveform",
      csvTitle: SAMPLE_CSV_DATASETS[0].title,
      csvText: SAMPLE_CSV_DATASETS[0].csv
    }
  };

  components["comp-exp-footer"] = {
    id: "comp-exp-footer",
    kind: "experiment-log",
    title: "实验参数 · 运行结果 · 数据对比 · 记录",
    subtitle: "可将代码或数据拖入此处保存版本快照",
    config: {}
  };

  return {
    id: "env-example-workspace",
    name: "资料与计算示例",
    description: "对照两份示例资料，试算公式。也可单独运行进阶代码，查看波形和记录。",
    revision: 1,
    tone,
    muscleMemoryLocked: true,
    layout: {
      type: "split",
      id: "split-root",
      direction: "vertical",
      ratio: 0.74,
      first: {
        type: "split",
        id: "split-upper",
        direction: "horizontal",
        ratio: 0.43,
        pinnedFirst: true,
        first: {
          type: "single",
          id: "slot-paper",
          componentId: "comp-paper-main"
        },
        second: {
          type: "split",
          id: "split-right",
          direction: "vertical",
          ratio: 0.54,
          first: {
            type: "swipe",
            id: "swipe-rtl-variants",
            axis: "horizontal",
            activeIndex: 2,
            itemIds: RTL_VARIANTS.map((v) => v.id),
            label: "不同 RTL 实现方案（刷动即时切换仿真）"
          },
          second: {
            type: "single",
            id: "slot-waveform",
            componentId: "comp-sim-waveform"
          }
        }
      },
      second: {
        type: "single",
        id: "slot-exp-log",
        componentId: "comp-exp-footer"
      }
    },
    components,
    bindings: [
      {
        id: "bind-rtl-wave",
        fromId: "swipe-rtl-variants",
        fromPort: "simWave",
        toId: "comp-sim-waveform",
        toPort: "waveSource"
      }
    ],
    updatedAt: Date.now()
  };
}

export function createFreeCreativeEnvironment(tone: MaterialTone = "porcelain"): EnvironmentSpec {
  return {
    id: "env-free-creative",
    name: "自由创造空间",
    description: "无固定网格束缚——灵感参考、绘画与三维草稿、实时程序与动态小工具自由组合排布。",
    revision: 1,
    tone,
    muscleMemoryLocked: false,
    layout: {
      type: "free",
      id: "free-canvas-root",
      cards: [
        { componentId: "free-studio-canvas", x: 36, y: 28, w: 520, h: 420, z: 2 },
        { componentId: "free-data-chart", x: 584, y: 28, w: 460, h: 250, z: 1 },
        { componentId: "free-applet-tool", x: 584, y: 298, w: 460, h: 240, z: 3 }
      ]
    },
    components: {
      "free-studio-canvas": {
        id: "free-studio-canvas",
        kind: "creative-canvas",
        title: "绘画画布与 3D 构图视口",
        subtitle: "支持多图层笔刷手绘、3D 模型拖拽旋转与音律矢量预览",
        config: { tab: "paint" }
      },
      "free-data-chart": {
        id: "free-data-chart",
        kind: "waveform-chart",
        title: "示例数据曲线",
        config: {
          displayMode: "chart",
          csvTitle: SAMPLE_CSV_DATASETS[1].title,
          csvText: SAMPLE_CSV_DATASETS[1].csv
        }
      },
      "free-applet-tool": {
        id: "free-applet-tool",
        kind: "dynamic-applet",
        title: DEFAULT_SPEEDUP_TOOL.name,
        subtitle: "隔离沙箱个人软件 · 可随时按需改造",
        config: { tool: DEFAULT_SPEEDUP_TOOL }
      }
    },
    bindings: [],
    updatedAt: Date.now()
  };
}

export function createEntertainmentEnvironment(tone: MaterialTone = "obsidian"): EnvironmentSpec {
  return {
    id: "env-entertainment",
    name: "专注娱乐与放松空间",
    description: "游戏与影音独占窗口，无关功能自然隐藏；咚豆可按你心意参与互动或安静陪伴。",
    revision: 1,
    tone,
    muscleMemoryLocked: false,
    layout: {
      type: "single",
      id: "single-entertainment",
      componentId: "comp-media-game",
      exclusive: true
    },
    components: {
      "comp-media-game": {
        id: "comp-media-game",
        kind: "media-game",
        title: "棋局与沉浸影音",
        config: { tab: "game" }
      }
    },
    bindings: [],
    updatedAt: Date.now()
  };
}

/**
 * 界面生成引擎：针对用户痛点生成 4 套结构各异的可刷动体验方案（方案 A / B / C / D）
 */
export function synthesizeEnvironmentProposals(promptText: string, tone: MaterialTone): EnvironmentSpec[] {
  const baseChip = createChipResearchEnvironment(tone);
  const label = promptText.trim().slice(0, 22) || "一体化个人工作区";

  // 方案 A：四象限均衡对照（左资料、右上代码流、左下数据表、右下仿真波形）
  const planA: EnvironmentSpec = {
    ...structuredClone(baseChip),
    id: "proposal-a-" + Date.now(),
    name: `方案 A · 四象限均衡台（${label}）`,
    description: "同屏阅读资料，查看代码、表格和图形。",
    muscleMemoryLocked: false,
    components: {
      ...structuredClone(baseChip.components),
      "comp-data-grid": {
        id: "comp-data-grid",
        kind: "data-table",
        title: "实验结果数据表",
        subtitle: "点击或筛选实时联动右侧图表",
        config: { csvText: SAMPLE_CSV_DATASETS[0].csv }
      }
    },
    layout: {
      type: "split",
      id: "pa-root",
      direction: "horizontal",
      ratio: 0.46,
      pinnedFirst: true,
      first: {
        type: "split",
        id: "pa-left",
        direction: "vertical",
        ratio: 0.62,
        first: { type: "single", id: "pa-paper", componentId: "comp-paper-main" },
        second: { type: "single", id: "pa-table", componentId: "comp-data-grid" }
      },
      second: {
        type: "split",
        id: "pa-right",
        direction: "vertical",
        ratio: 0.52,
        first: {
          type: "swipe",
          id: "swipe-rtl-variants",
          axis: "horizontal",
          activeIndex: 2,
          itemIds: RTL_VARIANTS.map((v) => v.id),
          label: "不同实现代码"
        },
        second: { type: "single", id: "pa-wave", componentId: "comp-sim-waveform" }
      }
    }
  };

  // 方案 B：代码主屏 + 底部波形与数据双栏
  const planB: EnvironmentSpec = {
    ...structuredClone(planA),
    id: "proposal-b-" + Date.now(),
    name: "方案 B · 编码核心主视图",
    description: "上方大视野专注代码编写与多版本刷动，下方并排实时核对仿真波形与实验数据。",
    layout: {
      type: "split",
      id: "pb-root",
      direction: "vertical",
      ratio: 0.56,
      first: {
        type: "swipe",
        id: "swipe-rtl-variants",
        axis: "horizontal",
        activeIndex: 2,
        itemIds: RTL_VARIANTS.map((v) => v.id),
        label: "主代码工作区（可左右刷动版本）"
      },
      second: {
        type: "split",
        id: "pb-bottom",
        direction: "horizontal",
        ratio: 0.55,
        first: { type: "single", id: "pb-wave", componentId: "comp-sim-waveform" },
        second: { type: "single", id: "pb-table", componentId: "comp-data-grid" }
      }
    }
  };

  // 方案 C：左侧项目资料与跨原生软件桥 + 右侧当前实验任务与动态工具
  const planC: EnvironmentSpec = {
    ...structuredClone(planA),
    id: "proposal-c-" + Date.now(),
    name: "方案 C · 跨软件协作与任务导向台",
    description: "左侧显示资料和授权的 Windows 窗口，右侧放置图表和计算工具。",
    components: {
      ...structuredClone(planA.components),
      "comp-native-collab": {
        id: "comp-native-collab",
        kind: "native-bridge",
        title: "本机与第三方原生软件协作",
        subtitle: "查看本机已有的窗口授权",
        config: {}
      },
      "comp-custom-runner": {
        id: "comp-custom-runner",
        kind: "dynamic-applet",
        title: DEFAULT_SPEEDUP_TOOL.name,
        config: { tool: DEFAULT_SPEEDUP_TOOL }
      }
    },
    layout: {
      type: "split",
      id: "pc-root",
      direction: "horizontal",
      ratio: 0.36,
      first: {
        type: "split",
        id: "pc-left",
        direction: "vertical",
        ratio: 0.55,
        first: { type: "single", id: "pc-paper", componentId: "comp-paper-main" },
        second: { type: "single", id: "pc-native", componentId: "comp-native-collab" }
      },
      second: {
        type: "split",
        id: "pc-right",
        direction: "vertical",
        ratio: 0.58,
        first: { type: "single", id: "pc-wave", componentId: "comp-sim-waveform" },
        second: { type: "single", id: "pc-tool", componentId: "comp-custom-runner" }
      }
    }
  };

  // 方案 D：无界自由组合画布
  const planD: EnvironmentSpec = {
    ...createFreeCreativeEnvironment(tone),
    id: "proposal-d-" + Date.now(),
    name: "方案 D · 自由空间工作区",
    description: "在画布上拖动和缩放绘图窗口、数据图表和个人工具。"
  };

  return [planA, planB, planC, planD];
}

/**
 * 在递归布局树中定位或替换某个槽位组件（实现“已经顺手的部分不动，只做局部槽位演进”）
 */
export function replaceSlotInLayout(
  node: LayoutNode,
  targetSlotPredicate: "bottom-right" | string,
  newComponentId: string
): LayoutNode {
  if (targetSlotPredicate === "bottom-right") {
    if (node.type === "split") {
      return {
        ...node,
        second: replaceSlotInLayout(node.second, "bottom-right", newComponentId)
      };
    }
    if (node.type === "single") {
      return { ...node, componentId: newComponentId };
    }
    if (node.type === "free" && node.cards.length > 0) {
      const idx = node.cards.length - 1;
      return {
        ...node,
        cards: node.cards.map((c, i) => (i === idx ? { ...c, componentId: newComponentId } : c))
      };
    }
    if (node.type === "swipe") {
      return { ...node, itemIds: node.itemIds.map((id, i) => i === node.activeIndex ? newComponentId : id) };
    }
    return node;
  }

  if (node.type === "single") {
    return node.componentId === targetSlotPredicate ? { ...node, componentId: newComponentId } : node;
  }
  if (node.type === "split") {
    return {
      ...node,
      first: replaceSlotInLayout(node.first, targetSlotPredicate, newComponentId),
      second: replaceSlotInLayout(node.second, targetSlotPredicate, newComponentId)
    };
  }
  if (node.type === "swipe") {
    return {
      ...node,
      itemIds: node.itemIds.map((id) => (id === targetSlotPredicate ? newComponentId : id))
    };
  }
  if (node.type === "free") {
    return {
      ...node,
      cards: node.cards.map((c) =>
        c.componentId === targetSlotPredicate ? { ...c, componentId: newComponentId } : c
      )
    };
  }
  return node;
}

export function listLayoutComponentIds(node: LayoutNode): string[] {
  if (node.type === "single") return [node.componentId];
  if (node.type === "split") {
    return [...listLayoutComponentIds(node.first), ...listLayoutComponentIds(node.second)];
  }
  if (node.type === "swipe") return [...node.itemIds];
  return node.cards.map((c) => c.componentId);
}
