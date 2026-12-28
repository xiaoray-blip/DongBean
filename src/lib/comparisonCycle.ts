// This pure comparison receives two already-authorized text excerpts. No IO,
// expression evaluation, spreadsheet export, model calls, or preference writes.
type Level="read"|"align"|"units";
type SourceRow={line:number;raw:string;key:string;value:string;unit:string};
type Side={header:{line:number;raw:string;columns:string[]};rows:SourceRow[]};
type Pair={key:string;left:SourceRow[];right:SourceRow[]};
type ResultRow=Pair&{
  status:"read"|"matched"|"missing"|"duplicate"|"review"|"equal"|"different";
  reason?:"missing-key"|"duplicate-key"|"missing-unit"|"unsupported-unit"|"different-dimensions"|"invalid-number";
  normalized?:{unit:string;left:string;right:string;delta:string};
};
const check=(condition:unknown,message="资料格式不符合要求。")=>{if(!condition)throw Error(message)};
const numberPattern=/^([+-]?)(\d{1,32})(?:\.(\d{1,32}))?(?:[eE]([+-]?\d{1,2}))?$/;

// Small two- or three-column files only. A quoted field may contain a comma
// and doubled quotes, but no control characters or multi-line record.
function fields(raw:string,delimiter:string){
  const items:string[]=[];
  let i=0;
  while(i<=raw.length){
    check(items.length<3);
    let value="";
    if(raw[i]==='"'){
      i++;
      let closed=false;
      while(i<raw.length){
        const char=raw[i++];
        if(char!=='"')value+=char;
        else if(raw[i]==='"'){value+='"';i++}
        else{closed=true;break}
      }
      check(closed&&(i===raw.length||raw[i]===delimiter),"请检查引号或分隔符。");
    }else{
      while(i<raw.length&&raw[i]!==delimiter){
        check(raw[i]!=='"');
        value+=raw[i++];
      }
    }
    check(value.length<=128&&!/[\p{C}\p{Zl}\p{Zp}<>]/u.test(value),"字段过长或包含不可用的字符。");
    const trimmed=value.trim(),canonical=trimmed.normalize("NFKC").trim();
    check(!/^[=+@-]/.test(canonical)||(items.length===1&&numberPattern.test(trimmed)),
      "请提供原始数值，移除公式或外部指令。");
    items.push(trimmed);
    i++;
  }
  return items;
}
function parse(input:string):Side{
  check(typeof input==="string"&&input.length<=65536,"请提供不超过 65536 字符的表格文本。");
  const lines=input.replace(/^\uFEFF/,"").split(/\r\n|\n|\r/);
  check(lines.length<=512,"资料行数过多。");
  let delimiter="",header:Side["header"]|undefined;
  const rows:SourceRow[]=[];
  for(const [index,raw] of lines.entries()){
    check(raw.length<=512,"单行内容过长。");
    if(!raw.length)continue;
    const line=index+1;
    if(!header){
      delimiter=raw.includes("\t")?"\t":",";
      const columns=fields(raw,delimiter);
      check(columns.length>=2&&columns.every(Boolean)&&new Set(columns).size===columns.length,
        "请提供项目、值和可选单位列，列名不能为空或重复。");
      header={line,raw,columns};
    }else{
      check(rows.length<256,"每份资料最多核对 256 条记录。");
      const data=fields(raw,delimiter);
      check(data.length===header.columns.length&&data[0],"请检查列数和项目标识。");
      const [key,value,unit=""]=data;
      rows.push({line,raw,key,value,unit});
    }
  }
  if(!header||!rows.length)throw Error("资料需要表头和至少一条记录。");
  return {header,rows};
}

// Every supported scale is an exact power of ten relative to its base unit.
// Unit symbols are case sensitive. No inference from column or project names.
const scales=new Map<string,{base:string;exponent:number}>();
for(const base of ["s","Hz","m","V","A","W","J","F","g","Ω","Pa"]){
  for(const [prefix,exponent] of Object.entries({p:-12,n:-9,u:-6,"µ":-6,"μ":-6,m:-3,"":0,k:3,M:6,G:9,T:12})){
    scales.set(prefix+base,{base,exponent});
  }
}
scales.set("cm",{base:"m",exponent:-2});
type Decimal={coefficient:bigint;exponent:number};
function decimal(value:string,scale:number):Decimal|undefined{
  const match=numberPattern.exec(value);
  if(!match)return;
  const [,sign,whole,fraction="",power="0"]=match;
  if(Math.abs(Number(power))>24)return;
  return {coefficient:BigInt((sign==="-"?"-":"")+whole+fraction),exponent:scale+Number(power)-fraction.length};
}
function format(n:bigint,power:number){
  if(!n)return "0";
  if(power>=0)return String(n)+"0".repeat(power);
  const digits=String(n<0n?-n:n).padStart(1-power,"0");
  return (n<0n?"-":"")+digits.slice(0,power)+("."+digits.slice(power)).replace(/0+$/,"").replace(/\.$/,"");
}
function measure(pair:Pair):ResultRow{
  const l=pair.left[0],r=pair.right[0];
  if(!l.unit||!r.unit)return {...pair,status:"review",reason:"missing-unit"};
  const lu=scales.get(l.unit),ru=scales.get(r.unit);
  if(!lu||!ru)return {...pair,status:"review",reason:"unsupported-unit"};
  if(lu.base!==ru.base)return {...pair,status:"review",reason:"different-dimensions"};
  const a=decimal(l.value,lu.exponent),b=decimal(r.value,ru.exponent);
  if(!a||!b)return {...pair,status:"review",reason:"invalid-number"};
  const exp=Math.min(a.exponent,b.exponent);
  const left=a.coefficient*10n**BigInt(a.exponent-exp);
  const right=b.coefficient*10n**BigInt(b.exponent-exp);
  return {...pair,status:left===right?"equal":"different",
    normalized:{unit:lu.base,left:format(left,exp),right:format(right,exp),delta:format(right-left,exp)}};
}
export function compareForCycle(left:string,right:string,level:Level){
  check(level==="read"||level==="align"||level==="units","请选择已支持的核对方式。");
  const a=parse(left),b=parse(right);
  const rows:ResultRow[]=[];
  const stats={leftRows:a.rows.length,rightRows:b.rows.length,matched:0,duplicates:0,missing:0,
    review:0,equal:0,different:0,converted:0};
  if(level==="read"){
    for(let i=0;i<Math.max(a.rows.length,b.rows.length);i++){
      rows.push({status:"read",key:"",left:a.rows.slice(i,i+1),right:b.rows.slice(i,i+1)});
    }
  }else{
    const grouped=new Map<string,Pair>();
    for(const [side,input] of [["left",a],["right",b]] as const){
      for(const entry of input.rows){
        const {key}=entry;
        let pair=grouped.get(key);
        if(!pair){pair={key,left:[],right:[]};grouped.set(key,pair)}
        pair[side].push(entry);
      }
    }
    for(const pair of grouped.values()){
      if(pair.left.length>1||pair.right.length>1){
        rows.push({...pair,status:"duplicate",reason:"duplicate-key"});
        stats.duplicates++;stats.review++;continue;
      }
      if(!pair.left.length||!pair.right.length){
        rows.push({...pair,status:"missing",reason:"missing-key"});
        stats.missing++;stats.review++;continue;
      }
      stats.matched++;
      if(level==="align"){rows.push({...pair,status:"matched"});continue}
      const row=measure(pair);
      rows.push(row);
      if(row.status==="review")stats.review++;
      if(row.status==="equal"||row.status==="different"){
        stats[row.status]++;
        if(pair.left[0].unit!==pair.right[0].unit)stats.converted++;
      }
    }
  }
  return {level,headers:{left:a.header,right:b.header},rows,stats};
}
