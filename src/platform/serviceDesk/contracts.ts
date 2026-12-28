import type {ReactNode} from "react";
import type {DeskSnapshot} from "../../lib/deskContinuity";
import type {DeskAction, DeskMethod, DeskMode} from "../../lib/serviceDesk";
import type {MarkName} from "../Valley";

export type ResourcesSlot = (leave:(change:()=>void)=>void,pause?:(busy:boolean)=>void,blocked?:boolean)=>ReactNode;
export type DeskProps = {
  resources?:ResourcesSlot;
  mode: DeskMode;
  files: File[];
  preferred?: string;
  suspended?: boolean;
  guided?: boolean;
  quiet?: boolean;
  lesson?: boolean;
  goal?: string;
  embedded?: boolean;
  exitRef?: {current: (() => void) | undefined};
  resume?: boolean;
  onClose: () => void;
  onNavigate: (to: "needs" | "home" | "tools" | "journey" | "programs" | "partner" | "projects") => void;
  onOutcome: (action: DeskAction | "open", method?: string, session?: string) => void;
};

export type Capture = {current: (() => Promise<DeskSnapshot>) | undefined};
export type FillTable = {current: ((file: File) => boolean) | undefined};
export type DraftField = "左表" | "右表" | "工具输入" | "工具设置" | "练习卡";
export type Drafts = {
  edit(field: DraftField, dirty?: boolean): void;
  savedVersion(): () => void;
  replace(fields: DraftField[], change: () => void): void;
  editNote(value: string): void;
  recordClip(value: Blob): void;
  savedNote(value: string): void;
  savedClip(value: Blob): void;
  replaceClip(change: () => void): void;
};

export type Task = Pick<DeskProps, "files" | "lesson" | "goal" | "suspended" | "quiet"> & {
  checkpoint: Capture;
  fillTable: FillTable;
  snapshot?: DeskSnapshot;
  preferred?: DeskMethod;
  report: DeskProps["onOutcome"];
  drafts: Drafts;
  setRecording: (on: boolean) => void;
};

type Definition = {
  title: string;
  icon: MarkName;
  button: string;
  target: Parameters<DeskProps["onNavigate"]>[0];
  more: string;
  hint: string;
  invalid: string;
  disclosure: string;
};

// Keep the file picker, file validation and checkpoint prompt in agreement.
export const modes: Record<DeskMode, Definition> = {
  compare: {
    title: "对照两份表格", icon: "layers", button: "选择表格",
    target: "journey", more: "更多核对方法", hint: "CSV 或 TSV · 每份 256 KB 以内",
    invalid: "请放入一到两份 CSV 或 TSV，每份最多 256 KB。",
    disclosure: "保存两份表格的输入、显示顺序和筛选设置。下次打开时会重新核对已有结果。"
  },
  study: {
    title: "阅读与练习", icon: "book", button: "打开资料",
    target: "journey", more: "学习旅程", hint: "TXT、Markdown · 桌面端也可读 PDF、DOCX 和 PPTX",
    invalid: "请放入一份不超过 1 MB 的文本或 8 MB 的 PDF、DOCX、PPTX。",
    disclosure: "保存本次提取的正文、选中段落、笔记、练习卡和阅读布局。"
  },
  media: {
    title: "影音空间", icon: "monitor", button: "打开影音",
    target: "programs", more: "本机应用", hint: "视频或音频 · 格式取决于本机解码支持",
    invalid: "请放入一份可播放的本机音频或视频。",
    disclosure: "只保留播放进度、选段、批注和用于匹配原片的摘要。再次打开时请重新选择原片。录出的片段需单独导出。"
  },
  create: {
    title: "制作小工具", icon: "workflow", button: "打开工具",
    target: "tools", more: "更多工具", hint: "把 .dbtool.json 文件拖到这里可复用工具",
    invalid: "请放入一份不超过 16 KB 的 .dbtool.json 工具定义。",
    disclosure: "保存工具配置、输入和最近的结果。再次打开时不会自动运行工具。"
  }
};

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "这次没能完成，请换一份资料试试。";
}
