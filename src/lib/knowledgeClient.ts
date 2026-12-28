export type KnowledgeChunk = {id:string;title:string;url:string;text:string;score:number};
export type KnowledgeQuestion = {id:string;title:string;url:string;question:string};
export type KnowledgeReport = {hits:number;total:number;recall:number|null};

async function send<T>(action: string, payload?:unknown):Promise<T|null> {
  const invoke = window.playmateDesktop?.knowledge;
  if (!invoke) return null;
  return await invoke(action,payload) as T|null;
}

export async function knowledgeAvailable() {
  return await send<boolean>("available") === true;
}

export function queryKnowledge(query:string) {
  return send<KnowledgeChunk[]>("query",query.trim());
}

export function monthlyQuestions() {
  return send<KnowledgeQuestion[]>("monthly");
}

export function confirmQuestion(id:string,question:string) {
  return send<KnowledgeReport>("confirm",{id,question:question.trim()});
}

export function knowledgeReport() {
  return send<KnowledgeReport>("report");
}
