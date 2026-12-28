// A refusal to wait is a time preference only when it is a whole prefix.
// Keep the original text for scheduling and for any other service's parser.
// An empty result represents a refusal, a question or no current operation.
const prefix=/^(?:请你|请|麻烦|我)?(?:不用等待?|不要等待?|不需要等待?|无需等待|别等待?|别让我等|不想等|不能等|不等了|不(?:愿意|可以)多?等)(?=$|[，,。；;：:\s])/;
export function moduleSubject(text:string){
  const raw=text.trim(),match=prefix.exec(raw);
  if(!match)return text;
  const rest=raw.slice(match[0].length).replace(/^[，,。；;：:\s]+/,"");
  const q=rest.normalize("NFKC").replace(/\s+/g,"");
  if(!q||/[?？]|请问|怎么|如何|为什么|怎样|能否|是否|可否|能不能|可不可以|是什么|解释|(?:吗|呢|么)[。!]*$/.test(q)||
     /不要|不用|不愿|不想|不做|不需要|不再|不能|无需|禁止|拒绝|暂缓|暂停|停止|结束任务|取消|(?<![分组类级区识性特差])别/.test(q)||
     /^(?:请|麻烦|先|我|你|帮我)*(?:稍后|等会|以后|改天|明天|下次|不|请教|告诉我|想知道|确认|授权|批准)/.test(q))return "";
  return rest;
}
