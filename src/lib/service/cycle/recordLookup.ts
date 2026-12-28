// Literal lookup is a closed operation over the current message only.
// Keep every column and role distinct. A missing or ambiguous cell disqualifies
// the entire lookup; callers can still use ordinary conversation.
type Pair={key:string;value:string};
const literal=/^[\p{Script=Han}a-zA-Z0-9_-]{1,40}$/u;
const numbered=/^(?:[A-Za-z0-9_-]{1,12}|[甲乙丙丁戊己庚辛壬癸]|[一二三四五六七八九十]{1,3})(?:号)?$/;
const direction=/^(?:东|西|南|北|左|右|上|下|前|后|东北|东南|西北|西南)(?:侧|面|边)?$/;
const color=/^(?:浅|深|淡)?(?:红|黄|白|绿|蓝|青|紫|黑|褐|橙|金|银|灰|棕|粉|米)色?$/;
function lookup(rows:Pair[],target:string){
  if(rows.length<2||new Set(rows.map(r=>r.key)).size!==rows.length)return;
  const found=rows.filter(r=>r.key===target);
  if(found.length===1&&literal.test(found[0].value))return found[0].value;
}

function table(question:string){
  const lines=question.split(/\r?\n/);
  if(lines.length<4||lines.length>130)return;
  const query=/^查询[：:]([^=]+)=([^，,]+)[，,]只写(.+?)[。.]?$/.exec(lines.pop()!);
  if(!query||!query.slice(1).every(s=>literal.test(s)))return;
  const header=lines.shift()!.split("\t");
  if(header.length>16||new Set(header).size!==header.length||!header.every(s=>literal.test(s)))return;
  const key=header.indexOf(query[1]),output=header.indexOf(query[3]);
  if(key===output||key<0||output<0)return;
  const rows:Pair[]=[];
  for(const line of lines){
    const fields=line.split("\t");
    if(fields.length!==header.length||!fields.every(s=>literal.test(s)))return;
    rows.push({key:fields[key],value:fields[output]});
  }
  return lookup(rows,query[2]);
}

function projects(tag:string,value:string){
  switch(tag){
    case "颜色":return color.test(value);
    case "编号":return numbered.test(value);
    case "方位":return direction.test(value);
    case "原文":case "原词":case "姓名":case "名字":case "名称":case "答案":return true;
    default:return false;
  }
}

// Align repeated S 的 F 是 V records. Never guess referents, implied rows,
// negatives, comparative statements, extra instructions or a synonym.
export function recordLookup(question:string):string|undefined{
  if(question.length>4000)return;
  if(question.includes("\t"))return table(question);
  if(question.length>1200||!question.includes("的"))return;
  const parts=question.replace(/。$/u,"").split(/[，,。；;\n]/u);
  // Only one labelled query is permitted after two or more complete rows.
  const end=parts.pop();
  if(!end)return;
  const tail=/^([^?？]{2,90})[?？](?:只写|只答|只给|仅写)([\p{Script=Han}]{2})$/u.exec(end);
  if(!tail||parts.length<2||parts.length>32)return;
  const [,query,tag]=tail;
  const rows:Pair[]=[];
  let field="";
  for(const part of parts){
    const match=/^([^的是为]{1,28})的([^的是为]{1,20})[是为]([^是为]{1,30})$/u.exec(part);
    if(!match||!match.slice(1).every(s=>literal.test(s))||
       /没有|不|否|并非|可能|应该|据说|除外|除了|其中|其余|或者|(?:^|的)[该某此那这]|它的|他的|她的|另一个|分别|相同|不同|根据|如果|假如|请|使用|模型/.test(part))return;
    if(field&&field!==match[2])return;
    field=match[2];
    const value=match[3];
    if(/的./u.test(value)||value==="的")return;
    rows.push({key:match[1],value});
  }
  if(new Set(rows.map(r=>r.key)).size!==rows.length)return;
  const direct=rows.find(r=>["是什么","是谁","是多少","为何值"].some(s=>query===r.key+"的"+field+s));
  if(direct){
    const found=lookup(rows,direct.key);
    if(found&&projects(tag,found))return found;
    return;
  }
  // For reverse lookups the category is shared by every row. Team code,
  // location and other requested attributes must be present verbatim.
  const person=/^谁的/.test(query);
  const which=/^哪[个只张辆件条座台本份支间组种枚把套位列名块排]?([^的有]{1,20})(?:的|有)/u.exec(query);
  if(!person&&!which)return;
  const category=which?.[1]??"";
  const byValue:Pair[]=[];
  if(!person&&!["颜色","编号","方位"].includes(tag))return;
  if(person&&!["姓名","名字","原文","原词"].includes(tag))return;
  const predicate=person?"谁":which![0].slice(0,-1);
  let target:string|undefined;
  for(const r of rows){
    if(!r.key.endsWith(category)||r.key.length<=category.length)return;
    const prefix=r.key.slice(0,r.key.length-category.length);
    if(!person&&!projects(tag,prefix))return;
    const plain=r.value.endsWith("的")?r.value.slice(0,-1):r.value;
    const valid=query===predicate+"的"+field+"是"+r.value||query===predicate+"的"+field+"为"+r.value||
      !person&&/[里中内上下]$/.test(category)&&query===predicate+"有"+plain+field;
    byValue.push({key:plain,value:prefix});
    if(valid)target=plain;
  }
  return target?lookup(byValue,target):undefined;
}
