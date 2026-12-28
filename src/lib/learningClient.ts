export type LearningStatus = {
  available: boolean;
  granted: boolean;
  active: boolean;
  since: number | null;
  counts: Record<string, number>;
  bytes: number;
};

export type LearningAction = "status" | "grant" | "revoke" | "backup" | "restore" | "removeHost" | "clear";

export async function manageLearning(action:LearningAction, host?:string):Promise<LearningStatus | null> {
  const send = window.playmateDesktop?.learning;
  if (!send) throw new Error("Local learning storage is unavailable");
  return send(action,host);
}

export function setLearningPrivacy(value:boolean) {
  void window.playmateDesktop?.setLearningPrivacy?.(value).catch(() => {});
}

export async function resetLearningData() {
  const reset = window.playmateDesktop?.resetLearning;
  if (reset && !await reset()) throw new Error("Local learning data could not be cleared");
}

export type ArticleCandidate = {
  url:string;
  ts:number;
  label:"pos" | "strong_pos";
  theme:string;
  quality:"S" | "A";
  textLen:number;
};

export function offerArticle(page: Omit<ArticleCandidate,"label"> | undefined, label:string) {
  if (!page || (label !== "pos" && label !== "strong_pos") ||
      !page.url.startsWith("https://") || /[?#]/.test(page.url) || page.textLen < 300) return;
  void window.playmateDesktop?.offerArticle?.({...page,label}).catch(() => {});
}
