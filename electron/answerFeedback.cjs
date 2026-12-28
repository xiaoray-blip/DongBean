"use strict";
const path=require("node:path");
const {createHash}=require("node:crypto");
const {pathToFileURL}=require("node:url");
const {normalizeVaultHost}=require("./learningVault.cjs");

function reviewText(value,limit){
  if(typeof value!=="string" || value.length>limit)return "";
  const text=value.trim().normalize("NFKC");
  if(text.length<3 || text.length>limit || !/[\p{L}\p{N}]/u.test(text) ||
     /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>@]|https?:|www\.|\b[a-z0-9-]+\.[a-z]{2,}\b|[a-z0-9+/_=-]{24,}|(?:\d[ .+()-]*){7}|password|api[_ -]?key|user[_ -]?id|\b(?:secret|token|bearer|cookie)\b|住址|电话|密码|身份证|账号|病历|银行卡|验证码|邮箱|密钥/i.test(text))return "";
  return text;
}

// Only user edits, never inferred approval, passive history or model votes.
function createAnswerFeedback({lib,controller,denyHosts=[]}){
  let busy=false;
  return async (input,approve)=>{
    if(busy || !input || input.confirmed!==true)return false;
    const owner=controller.capture(input.ts);
    if(!owner || owner.aborted)return false;
    const ts=input.ts, host=normalizeVaultHost(input.host);
    const prompt=reviewText(input.prompt,300);
    const chosen=reviewText(input.chosen,800), rejected=reviewText(input.rejected,800);
    const key=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
    if(!host || !prompt || !chosen || !rejected || key(chosen)===key(rejected))return false;
    const id="answer15-"+createHash("sha256").update(JSON.stringify([host,key(prompt),key(rejected)])).digest("hex");
    busy=true;
    try{
      const valid=()=>!owner.aborted && controller.capture(ts)===owner;
      const {publicArticleUrl}=await import(pathToFileURL(path.join(lib,"anonCrawl.mjs")).href);
      if(!publicArticleUrl("https://"+host+"/",denyHosts) || !valid() ||
        controller.read(owner).some(row=>row.id===id))return false;
      if(await approve({host,prompt,chosen,rejected})!==true || !valid())return false;
      const rows=controller.read(owner);
      if(rows.some(row=>row.id===id) || rows.filter(row=>row.data.type==="answer15").length>=500)return false;
      controller.replace(owner,[...rows,{id,kind:"sample",hosts:[host],data:{
        type:"answer15",ts,confirmedAt:Date.now(),source:"user_edit",confirmed:true,prompt,chosen,rejected
      }}]);
      return true;
    }finally{busy=false;}
  };
}
module.exports={createAnswerFeedback};
