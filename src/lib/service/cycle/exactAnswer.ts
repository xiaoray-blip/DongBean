// Closed, input-only capability. It has neither provider access nor a
// journal. Accept an entire arithmetic question or decline it unchanged.
// Preserve exact rational intermediates, even for non-terminating quotients.
type Fraction={n:bigint;d:bigint};
const digits="零一二三四五六七八九";
const places=["","十","百","千"];
function chinese(n:number){
  if(!n)return digits[0];
  let text="",gap=false;
  for(let i=3;i>=0;i--){
    const digit=Math.floor(n/10**i)%10;
    if(!digit){gap=!!text;continue}
    if(gap)text+=digits[0];
    if(i!==1||text||digit!==1)text+=digits[digit];
    text+=places[i];
    gap=false;
  }
  return text;
}
function number(token:string):Fraction{
  if(/^[0-9]+(?:\.[0-9]+)?$/.test(token)){
    const [a,b=""]=token.split(".");
    if(a.length>24||b.length>12)throw Error();
    return {n:BigInt(a+b),d:10n**BigInt(b.length)};
  }
  const normal=token.replaceAll("两","二");
  let n=0,v=0;
  for(const c of normal){
    const place=places.indexOf(c);
    if(place>0){n+=(v||1)*10**place;v=0}
    else v=digits.indexOf(c);
  }
  n+=v;
  // Refuse colloquial, ambiguous or malformed numbers (e.g. 一百二).
  if(n<0||n>9999||chinese(n)!==normal)throw Error();
  return {n:BigInt(n),d:1n};
}
function combine(a:Fraction,op:string,b:Fraction):Fraction{
  const n=op==="*"?a.n*b.n:op==="/"?a.n*b.d:a.n*b.d+(op==="+"?1n:-1n)*b.n*a.d;
  const d=a.d*(op==="/"?b.n:b.d);
  if(!d||n.toString().length>240||d.toString().length>240)throw Error();
  return d<0n?{n:-n,d:-d}:{n,d};
}
function decimal({n,d}:Fraction){
  // At most 18 places. Check the result against the original fraction.
  let scaled=n,scale=1n,places=0;
  while(scaled%d!==0n&&places<18){scaled*=10n;scale*=10n;places++}
  const result=scaled/d;
  if(result*d!==n*scale)return;
  const s=(result<0n?-result:result).toString().padStart(places+1,"0");
  if(s.length>48)return;
  const rendered=places?s.slice(0,-places)+"."+s.slice(-places):s;
  return (result<0n?"-":"")+rendered;
}
export function exactAnswer(question:string):string|undefined{
  if(typeof question!=="string"||question.length>256||/[\r\n\p{C}]/u.test(question))return;
  const input=question.trim().replace(/[（），：？＋－＝０-９]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0));
  if(/^(?:\d{4}[-/])?\d{1,2}[-/]\d{1,2}\??$/.test(input)||/^\d{4}[-/]\d{1,2}\??$/.test(input))return;
  const expr=input.replace(/^(?:请问|请)?\s*(?:(?:只(?:写|输出|回答)(?:一个)?(?:数字|结果|答案)|计算(?:一下)?|算一下|求值)\s*[:,]?)?\s*/u,"")
    .replace(/(?:等于(?:多少|几)|是多少|=)?\s*[。?]?\s*$/u,"")
    .replace(/乘以|乘|×/g,"*").replace(/除以|÷/g,"/").replace(/加上|加/g,"+").replace(/减去|减/g,"-");
  const tokens=expr.match(/[0-9]+(?:\.[0-9]+)?|[零一二三四五六七八九十百千两]+|[-+*/()]|\S/g);
  if(!tokens||tokens.length<3||tokens.length>96)return;
  let at=0,ops=0;
  function atom(depth:number):Fraction{
    if(depth>12)throw Error();
    const token=tokens![at++];
    if(token==="("){
      const value=parse(1,depth+1);
      if(tokens![at++]!==")")throw Error();
      return value;
    }
    if(token==="-"&&(at===1||tokens![at-2]==="(")){
      const {n,d}=atom(depth+1);
      return {n:-n,d};
    }
    if(!token||!/^[0-9零一二三四五六七八九十百千两]/.test(token))throw Error();
    return number(token);
  }
  function parse(min:number,depth:number):Fraction{
    let left=atom(depth);
    for(;;){
      const op=tokens![at];
      const prio=op==="*"||op==="/"?2:op==="+"||op==="-"?1:0;
      if(prio<min)return left;
      at++;ops++;
      left=combine(left,op,parse(prio+1,depth));
    }
  }
  try{
    const result=parse(1,0);
    if(at===tokens.length&&ops>0)return decimal(result);
  }catch{ /* The regular route handles anything outside the exact grammar. */ }
}
