// Deterministic, offline practice. The host keeps the checker in the active
// session. Only the prompt and optional hint belong in the learner's preview.
type Level="hint"|"solo"|"transfer";
type Skill="ratio"|"average"|"percent";
type Exercise={
  prompt:string;
  hint?:string;
  check:(answer:string)=>{correct:boolean;explanation:string};
};

export function makePractice(level:Level,skill:Skill,seed:number):Exercise{
  if(!["hint","solo","transfer"].includes(level)||!["ratio","average","percent"].includes(skill)||
    !Number.isSafeInteger(seed))throw Error("练习参数无效。");
  const first=level==="hint";
  // Draw small bounded values without a global random generator or clock.
  let cursor=Math.abs(seed);
  function draw(count:number){
    const i=cursor%count;
    cursor=Math.floor(cursor/count);
    return i;
  }
  function exercise(prompt:string,expected:number,explanation:string,hint?:string):Exercise{
    return {
      prompt:prompt+"只填数字。",
      ...(first&&hint?{hint}:{}),
      check(answer:string){
        if(typeof answer!=="string"||answer.length>14||!/^[+-]?\d{1,8}(?:\.\d{1,4})?$/.test(answer))
          throw Error("请填写十进制数字，整数部分至多八位，小数部分至多四位。");
        // All solutions are integers or half-integers. Compare ten-thousandths
        // as safe integers; never evaluate an expression or round a near miss.
        const [whole,fraction=""]=answer.replace(/^[+-]/,"").split(".");
        const scaled=(answer.startsWith("-")?-1:1)*Number(whole+fraction.padEnd(4,"0"));
        return {correct:scaled===expected*10000,explanation};
      }
    };
  }

  if(skill==="ratio"){
    if(level==="transfer"){
      const minutes=5+draw(6),fee=2+draw(4),rate=2+draw(5),next=minutes+4+draw(8);
      const paid=fee+minutes*rate,expected=fee+next*rate;
      return exercise("租一条船每次收固定费用 "+fee+" 元，另按分钟计费。上次租了 "+minutes+
        " 分钟，共付 "+paid+" 元。按同样的收费规则，这次租 "+next+" 分钟应付多少元？",expected,
        "只有计时费和时长成正比。每分钟收费 ("+paid+" − "+fee+") ÷ "+minutes+" = "+rate+
        " 元。加上本次固定费用，共 "+rate+" × "+next+" + "+fee+" = "+expected+" 元。");
    }
    const count=(first?2:6)+draw(4),price=2+draw(8),paid=count*price,next=count+2+draw(6);
    const expected=next*price;
    return exercise("买 "+count+" 本同款笔记本要 "+paid+" 元，单价不变。买 "+next+" 本要多少元？",expected,
      "每本 "+paid+" ÷ "+count+" = "+price+" 元。总价为 "+price+" × "+next+" = "+expected+" 元。",
      "先找出每本笔记本的单价。");
  }
  if(skill==="average"){
    if(level==="transfer"){
      const n=2+draw(5),left=n*2,right=n*3,x=10+draw(9),gap=1+draw(4),y=x+5*gap;
      const expected=x+3*gap;
      return exercise("甲组有 "+left+" 人，人均读了 "+x+" 页。乙组有 "+right+
        " 人，人均读了 "+y+" 页。两组合起来人均读了多少页？",expected,
        "人数不同，需要先算总页数。("+left+" × "+x+" + "+right+" × "+y+") ÷ ("+left+" + "+right+") = "+expected+" 页。");
    }
    const center=(first?9:23)+draw(12),delta=2+draw(5);
    const values=first?[center+delta,center-delta-1,center+1]:[center-delta,center+delta+2,center+1,center-1];
    const total=values.reduce((a,b)=>a+b,0),expected=total/values.length;
    return exercise("连续几天的阅读页数依次为 "+values.join("、")+"。平均每天读多少页？",expected,
      "把各天的页数相加，再除以天数。"+total+" ÷ "+values.length+" = "+expected+" 页。",
      "先把每天读过的页数加在一起。");
  }

  if(level==="transfer"){
    const offset=(draw(3)-1)*5,price=(5+draw(10))*20,rate=(2+draw(4))*5;
    const reduced=price-price*rate/100,threshold=reduced+offset,voucher=5+draw(6);
    const eligible=reduced>=threshold,expected=eligible?reduced-voucher:reduced;
    return exercise("书包原价 "+price+" 元，先优惠 "+rate+"%。折后金额满 "+threshold+
      " 元时可再减 "+voucher+" 元。享受全部适用优惠后，应付多少元？",expected,
      "先打折，再判断门槛。折后为 "+reduced+" 元，"+(eligible?"满足满减条件，再减 "+voucher+" 元":"未达到满减门槛")+
      "，最终支付 "+expected+" 元。");
  }
  const total=((first?2:8)+draw(5))*20,rate=(2+draw(12))*5,expected=total*rate/100;
  return exercise("书架上共有 "+total+" 本书，科普书占 "+rate+"%。科普书有多少本？",expected,
    "总数乘以科普书的比例，得到 "+total+" × "+rate+"% = "+expected+" 本。",
    "先想想百分比描述的是哪个总数中的一部分。");
}
