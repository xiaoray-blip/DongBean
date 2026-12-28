export const fieldTypes22 = {text:"文本", tag:"分类", number:"数值", money:"金额", date:"日期", memo:"长文本"} as const;
export type FieldType22 = keyof typeof fieldTypes22;
export type Field22 = {name:string; type:FieldType22};
export type Schema22 = {name:string; fields:Field22[]};
export type RecordsData22 = Schema22 & {version:1; rows:string[][]};
const MAX = 199000;
const check = (valid:unknown,reason:string) => {if(!valid)throw Error(reason)};
const title = (input:unknown) => {
  check(typeof input==="string"&&input.trim()&&input.trim().length<=42&&!/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(input),
    "表名和字段名需为 1 到 42 个可见字符。");
  return (input as string).trim();
};
function fieldType(name:string):FieldType22 {
  if(/金额|价[格钱]|支出|收入|单价|预算|费用|余额|花费|应收|应付|成本|售价|实收|盈亏|总价|单笔/.test(name))return "money";
  if(/日期|时间|截止日|出版日|计划日|生日|到期/.test(name))return "date";
  if(/数量|次数|总数|阅读量|时长|分数|得分|评分|重量|体重|温度|库存|消耗|进度|页数|里程|销量|参数|误差|速率|频率/.test(name))return "number";
  if(/类别|分类|类型|标签|状态|项目|分组|优先级|负责人|来源|渠道|科目/.test(name))return "tag";
  if(/备注|笔记|说明|摘要|心得|结论/.test(name))return "memo";
  return "text";
}
const samples:[RegExp,string,string][]=[
  [/记账|账本|收入|支出|开销|开支|消费|账单|报销|财务|收支|预算|花销/,"收支账本","日期 分类 事项 收入 支出 备注"],
  [/库存|仓库|存货|进销存|商品|货架|物资|零件|元件/,"库存清单","品名 编号 分类 数量 单价 位置 备注"],
  [/论文|文献|科研|期刊|引文|研究/,"论文库","题目 作者 期刊 年份 状态 DOI 核心结论"],
  [/书籍|书库|藏书|阅读|图书|读书/,"书架","书名 作者 分类 阅读状态 页数 评分 笔记"],
  [/客户|联系人|订单|销售/,"客户跟进","名称 联系方式 负责人 状态 金额 跟进日期 备注"],
  [/运动|跑步|健身|训练|锻炼/,"训练日志","日期 项目 时长 里程 组数 备注"],
  [/电影|观影|追剧|影片/,"片单","片名 分类 状态 评分 观影日期 心得"],
  [/项目|进度|待办|排期|工作|任务/,"项目进度","事项 项目 负责人 状态 优先级 截止日期 进度 备注"]
];

export function schema22(raw:Schema22):Schema22 {
  const name=title(raw?.name);
  check(Array.isArray(raw.fields)&&raw.fields.length>0&&raw.fields.length<=24,"每张表支持 1 到 24 个字段。");
  const fields=raw.fields.map(f=>{
    const name=title(f?.name);
    check(typeof f.type==="string"&&Object.hasOwn(fieldTypes22,f.type),"存在不支持的字段类型。");
    return {name,type:f.type};
  });
  check(new Set(fields.map(f=>f.name)).size===fields.length,"字段名不能重复。");
  return {name,fields};
}
export function modelSchema22(answer:string):Schema22 {
  const from=answer.indexOf("{"), to=answer.lastIndexOf("}");
  check(from>=0&&to>from&&to-from<8000,"本机模型没有返回可用字段，可重试或手动调整。");
  const raw=JSON.parse(answer.slice(from,to+1));
  return schema22(raw);
}
export function seedRecords22(goal:string):string {
  const [,name,labels]=samples.find(([r])=>r.test(goal))||[null,"我的记录","名称 分类 日期 备注"];
  const explicit=/(?:字段(?:包括|为|有)?|列名|字段设置)\s*[：:]?\s*([^。；;\n]{1,280})/.exec(goal)?.[1]
    .split(/[,，、|/\s]+/).map(v=>v.trim()).filter(Boolean);
  const choices=explicit&&explicit.length>=2&&explicit.length<=24?explicit:labels.split(" ");
  try {
    return serializeRecords22({version:1,name,fields:choices.map(n=>({name:n,type:fieldType(n)})),rows:[]});
  }catch{
    return serializeRecords22({version:1,name,fields:labels.split(" ").map(n=>({name:n,type:fieldType(n)})),rows:[]});
  }
}
export function cell22(field:Field22,value:string) {
  check(typeof value==="string"&&value.length<=(field.type==="memo"?8000:1500)&&!value.includes("\0"),
    field.name+" 内容超长或格式异常。");
  if(!value.trim())return "";
  if (field.type==="money"||field.type==="number") {
    const s=value.trim();
    check(field.type==="money" ? /^[+-]?\d{1,14}(?:\.\d{1,2})?$/.test(s) :
      /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)&&Math.abs(Number(s))<=1e100,
      field.name+(field.type==="money"?" 需为金额，小数不超过两位。":" 需为有效数值。"));
    return s;
  }
  if(field.type==="date"){
    const d=new Date(value+"T00:00:00Z");
    check(/^\d{4}-\d\d-\d\d$/.test(value)&&Number.isFinite(+d)&&d.toISOString().slice(0,10)===value,
      field.name+" 需为有效日期，如 2026-05-01。");
  }
  return value;
}
export function parseRecords22(value:string):RecordsData22 {
  check(typeof value==="string"&&value.length<=200000,"记录超过 20 万字，请拆分。");
  const raw:RecordsData22=JSON.parse(value||seedRecords22(""));
  const schema=schema22(raw);
  check(raw.version===1&&Array.isArray(raw.rows)&&raw.rows.length<=2500,"版本异常或记录超过 2500 条。");
  const rows=raw.rows.map((r,k)=>{
    check(Array.isArray(r)&&r.length===schema.fields.length,"第 "+(k+1)+" 条字段数不正确。");
    try{return r.map((v,i)=>cell22(schema.fields[i],v))}
    catch(e){throw Error("第 "+(k+1)+" 条 · "+(e as Error).message)}
  });
  return {version:1,...schema,rows};
}
export function cleanRecords22(value:string):string {
  const result=JSON.stringify(parseRecords22(value));
  check(result.length<=MAX,"请拆分表格，每张表最多约 20 万字。");
  return result;
}
export function serializeRecords22(table:RecordsData22):string {
  return cleanRecords22(JSON.stringify(table));
}
export function migrateRecords22(table:RecordsData22,schema:Schema22,source:number[]):RecordsData22 {
  const next=schema22(schema);
  check(source.length===next.fields.length&&source.every(n=>Number.isInteger(n)&&n>=-1&&n<table.fields.length),"字段映射有误。");
  const rows=table.rows.map(row=>source.map(i=>i<0?"":row[i]));
  return parseRecords22(JSON.stringify({version:1,...next,rows}));
}

// Publish only data. Neutralize formula cells for external spreadsheet viewers,
// including Unicode full-width prefixes and leading control characters.
function csvCell(value:string) {
  const raw=value.trim();
  const numeric=/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw);
  const unsafe=/^[=+\-@＝＋－＠]/.test(raw)||/^[\t\r\n]/.test(value);
  const guarded=unsafe&&!numeric?"'"+value:value;
  return /[",\n\r]/.test(guarded)?'"'+guarded.replace(/"/g,'""')+'"':guarded;
}
export function recordsCsv22(table:RecordsData22,rows=table.rows) {
  return [table.fields.map(f=>f.name),...rows].map(row=>row.map(csvCell).join(",")).join("\r\n");
}

/** Parse quoted commas, multiline strings and doubled quotes. Does not run formulas. */
export function importCsv22(input:string):string[][] {
  check(typeof input==="string"&&input.length>0&&input.length<=200000,"CSV 需为 1 到 20 万字。");
  const text=input.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
  const head=text.split("\n",1)[0];
  const sep=head.includes("\t")&&!head.includes(",")?"\t":",";
  const all:string[][]=[];
  let row:string[]=[], cell="", quoted=false, closed=false;
  for(let i=0;i<=text.length;i++){
    const c=text[i]??"\n";
    if(quoted){
      if(c!=='"')cell+=c;
      else if(text[i+1]==='"'){cell+='"';i++}
      else{quoted=false;closed=true}
      continue;
    }
    if(c===sep||c==="\n"){
      row.push(cell);check(row.length<=24,"CSV 最多 24 列。");
      cell="";closed=false;
      if(c==="\n"){
        if(row.some(s=>s.trim()))all.push(row);
        check(all.length<=2501,"最多导入 2500 行。");
        row=[];
      }
    }else if(c==='"'&&!cell&&!closed)quoted=true;
    else{check(!closed&&c!=='"',"CSV 引号位置不正确。");cell+=c}
  }
  check(!quoted&&all.length>=2,"请提供字段名和至少一条数据，并检查引号。");
  const names=all[0].map(title);
  check(new Set(names).size===names.length&&all.every(r=>r.length===names.length),"请检查重复列名或不一致的列数。");
  return [names,...all.slice(1)];
}
export function csvCandidate22(table:RecordsData22,input:string,replace:boolean):RecordsData22 {
  const [names,...rows]=importCsv22(input);
  if(replace){
    const fields=names.map((name,i)=>{
      const suggested:Field22={name,type:fieldType(name)};
      const present=rows.map(r=>r[i]).filter(v=>v.trim());
      if(suggested.type==="text"&&present.length&&present.every(v=>/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v))&&
         !/编号|电话|编码|证号|手机|序号|ISBN|ID/i.test(name))suggested.type="number";
      try{for(const v of present)cell22(suggested,v)}catch{suggested.type="text"}
      return suggested;
    });
    return parseRecords22(JSON.stringify({version:1,name:table.name,fields,rows}));
  }
  const index=table.fields.map(f=>names.indexOf(f.name));
  check(names.every(n=>table.fields.some(f=>f.name===n)),"含当前表以外的字段。请调整表头，或选择按 CSV 重建。");
  return parseRecords22(JSON.stringify({...table,rows:[...table.rows,...rows.map(r=>index.map(i=>i<0?"":r[i]))]}));
}
function cents(s:string):bigint {
  const [whole,part=""]=s.replace(/^[-+]/,"").split(".");
  return (s.startsWith("-")?-1n:1n)*(BigInt(whole)*100n+BigInt(part.padEnd(2,"0")));
}
function formatCents(n:bigint):string {
  const abs=n<0n?-n:n;
  return (n<0n?"-":"")+String(abs/100n)+"."+String(abs%100n).padStart(2,"0");
}
export function groupRecords22(table:RecordsData22,rows:string[][],by=-1) {
  const groups=new Map<string,string[][]>();
  if(by<0)groups.set("合计",rows);
  else for(const row of rows){
    const key=row[by]||"";
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(row);
  }
  return [...groups].map(([name,entries])=>{
    const totals:{name:string;value:string}[]=[];
    const money=new Map<string,bigint>();
    table.fields.forEach((f,i)=>{
      if(f.type==="money"){
        const n=entries.reduce((sum,r)=>sum+(r[i]?cents(r[i]):0n),0n);
        money.set(f.name,n);
        totals.push({name:f.name,value:formatCents(n)});
      }else if(f.type==="number"){
        const sum=entries.reduce((v,r)=>v+Number(r[i]),0);
        totals.push({name:f.name,value:String(Number(sum.toPrecision(12)))});
      }
    });
    if(money.has("收入")&&money.has("支出"))totals.push({name:"结余",value:formatCents(money.get("收入")!-money.get("支出")!)});
    return {name:name||"未填写",count:entries.length,totals};
  });
}
