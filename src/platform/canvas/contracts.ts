import { type Destination, type LinkState } from "../navigation";
import { type Wave22 } from "../../lib/rtl22";
import { type ExperimentSnapshot, type LiveBusSignal, type PaperFormula } from "../protocol";

export type PlatformActionCallbacks = {
  canvasSignal:()=>AbortSignal;
  openDesk:(dest:Destination)=>void;
  link:LinkState;
  liveBus: LiveBusSignal;
  onEmitWave: (sourceId: string, wave: Wave22) => void;
  onClearWave?: () => void;
  onIntent?: (s: string) => void;
  onEmitCsv: (targetId: string, title: string, csv: string) => void;
  onAppendSnapshot: (snap: ExperimentSnapshot) => void;
  onRecordDemoStep: (verb: string, targetId: string, targetTitle: string, detail: string, input?: { params?: string; values?: string[] }) => void;
  onSelectFormulaOrText: (payload: {
    rect: { x: number; y: number };
    formula?: PaperFormula;
    selectedText: string;
    sourceComponentId: string;
  }) => void;
  onQuickNavigate: (target: "home" | "chip" | "free" | "entertainment") => void;
  onTriggerGenerateProposals: (wishText: string) => void;
  onOpenNativeFilePicker: () => void;
  onNotice: (msg: string) => void;
  companionQuiet: boolean;
  isExclusive: boolean;
  onToggleExclusive: () => void;
  onUpdateComponentConfig: (componentId: string, patch: Record<string, unknown>) => void;
};
