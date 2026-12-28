import type {StudyContext} from "../lab/lessons";

export type ReviewKind="gain"|"regression";
export type ReadReview=()=>ReviewKind|undefined;

// A grant is bound to one just-qualified study. Neither its context nor its
// public report contains an adapter identifier or a reusable authorization.
const reviews=new WeakMap<StudyContext,ReviewKind>();
const consumed=new WeakSet<ReadReview>();

export function submitReview(context:StudyContext,read:ReadReview|undefined,confirm:()=>void){
  if(typeof read!=="function"||consumed.has(read)||reviews.has(context)||
    context.goalVersion!==context.version||context.execution!=="verified"||
    context.expectedViews<1||context.deliveredViews!==context.expectedViews)return;
  consumed.add(read);
  confirm();
  let category:unknown;
  try{category=read()}catch{/* Model no longer available. Use ordinary research. */}
  confirm();
  if(category==="gain"||category==="regression")reviews.set(context,category);
}

export function takeReview(context:StudyContext){
  const category=reviews.get(context);
  reviews.delete(context);
  return category;
}
