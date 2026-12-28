// Only choose a compact style for a single, quantified request for tips.
// Neither the user's question nor the model's answer is rewritten or cut.
export function adviceStyle(question:string):string|undefined{
  if(question.length>90)return;
  const request=/^(?:请)?(?:用|给(?:我|出)?|提出|列出)([两二三23])条([\p{Script=Han}]{0,24})建议(?:[，,]?((?:让|使|说明|帮助|帮我|怎样|怎么|如何|避免|提高|改进|减少|防止|整理|方便|改善)[\p{Script=Han}]{1,42}))?[。？?！!]?$/u.exec(question);
  if(!request)return;
  const [,number,topic,more]=request;
  if(/详细|原因|解释|分析|展开|标题|编号|序号|示例|例子|反例|每条|理由|不少于|格式|表格|字数|字以|上文|前文|翻译|回答|语|英文|模型|并且|另外|以及|具体步骤|(?:[一二三四五六七八九十两]|每)[项条段个句字]/.test(topic+(more??"")))return;
  const count=/[三3]/.test(number)?3:2;
  return "请用中文精确简洁地回答，紧扣需求。只列举"+count+"条有效做法，每条不超过十八字，序号后直接写做法，不加标题，不展开解释。";
}
