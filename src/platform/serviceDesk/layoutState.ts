import type {Choices} from "../../lib/serviceDetails";

export type Field=keyof Choices;
const fields=(value:Choices)=>Object.keys(value) as Field[];
const differs=(a:Choices,b:Choices,key:Field)=>a[key]!==b[key];
const only=(data:Choices,field:Field):Choices=>({[field]:data[field]});

// The original value of a touched field is what the person actually saw.
// Late preferences can still populate any untouched fields independently.
export function selection<T extends Choices>(initial:T){
  let baseline=initial,current=initial,submitted:Choices={};
  const touched=new Set<Field>();
  let previous:Choices|undefined,changed:Choices|undefined;
  const history=new Map<Field,Choices[]>();
  // Match the journal: returning to the baseline drops the whole stack.
  // Returning to the immediately preceding option drops only the last step.
  function record(field:Field,from:Choices,to:Choices){
    const stack=history.get(field)??[];
    if(!differs(to,baseline,field))stack.length=0;
    else if(stack.length&&!differs(to,stack.at(-1)!,field))stack.pop();
    else stack.push(only(from,field));
    history.set(field,stack);
    return stack.at(-1);
  }
  function start(next:T){
    const manual=fields(current).filter(key=>touched.has(key));
    const fill=(old:T)=>manual.reduce((out,key)=>({...out,...only(old,key)}),next);
    baseline=fill(baseline);
    current=fill(current);
    return current;
  }
  function adjust(delta:Choices,undo=false){
    const field=fields(delta)[0];
    if(!field||!differs(current,delta,field))return current;
    touched.add(field);
    const next={...current,...delta};
    const prior=record(field,current,next);
    previous=undo?undefined:prior;
    changed=previous?only(next,field):undefined;
    current=next;
    return current;
  }
  function submit(){
    submitted=current;
    history.clear();
    for(const key of touched)record(key,baseline,current);
    if(changed)previous=history.get(fields(changed)[0])?.at(-1);
    return {baselineChoices:baseline,choices:current};
  }
  function takePending(){
    const pending=fields(current).filter(key=>touched.has(key)&&differs(current,submitted,key));
    for(const key of pending){
      history.delete(key);
      record(key,baseline,submitted);
      const prior=record(key,submitted,current);
      if(changed&&key in changed)previous=prior;
    }
    submitted=current;
    return pending.length?Object.fromEntries(pending.map(key=>[key,current[key]])) as Choices:undefined;
  }
  return {start,adjust,submit,takePending,touched,sent(){submitted=current},
    get previous(){return previous},get changed(){return changed},get value(){return current}};
}

// Interpret only layout words in an already accepted task. No document,
// selected text, or part of a user's phrase is copied into an event.
export function requestedLayout(kind:"study"|"compare",goal?:string):Choices{
  const text=goal?.normalize("NFKC").replace(/\s/g,"");
  if(!text||text.length>650||/不要|无需|不想|不用|先别|取消|[?？]/.test(text))return {};
  const choices:Choices={};
  if(kind==="compare"){
    const all=/显示(?:全部|所有|相同项)|保留相同项|不隐藏相同项/.test(text);
    const changes=/(?:只看|仅看|只显示|仅显示)(?:变化|差异|不同)|(?<!不)隐藏相同项/.test(text);
    if(all!==changes)choices.view=all?"all":"changes";
    const order=[/按(?:原表|原来)顺序|保持原序/,/变化优先|差异优先/,/按(?:项目名(?:称)?|名称)排序/].map(rule=>rule.test(text));
    if(order.filter(Boolean).length===1)choices.order=order[0]?"original":order[1]?"difference":"name";
  }else{
    const widths=[/标准(?:栏|宽度)/,/窄栏|窄版|阅读区较窄/,/宽栏|宽版|阅读区较宽/].map(rule=>rule.test(text));
    if(widths.filter(Boolean).length===1)choices.width=widths[0]?"standard":widths[1]?"narrow":"wide";
    const show=/(?:展开|显示)(?:提示|笔记栏|侧栏)/.test(text);
    const hide=/(?:隐藏|收起)(?:提示|笔记栏|侧栏)/.test(text);
    if(show!==hide)choices.hints=show?"shown":"hidden";
  }
  return choices;
}
