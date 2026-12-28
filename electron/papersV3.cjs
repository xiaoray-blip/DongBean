"use strict";
// The host must explicitly approve the exact hand-entered query before calling.
// No URL, page context, model answer, credentials or follow-up target is accepted.
const https = require("node:https");
const byteLimit = 256 * 1024;
const abortError = () => new DOMException("已停止论文元数据检索。", "AbortError");

function checkQuery(value) {
  if (typeof value !== "string" || value.length < 2 || value.length > 96 ||
      !/^[\p{L}\p{M}\p{N} ,，、+()（）\-]+$/u.test(value) || !/\p{L}/u.test(value) ||
      value.trim() !== value || value.split(/[ ,，、]+/u).length > 14 ||
      /密码|密钥|私钥|身份[证證]|电话|住址|验证码|口令|隐私|助记词|邮箱|\b(?:secret|bearer|password|token|passwd|api[ -]?key)\b|sk-[a-z0-9-]{8,}|\d{8,}|[a-z0-9]{32,}/i.test(value))
    throw Error("只允许 2 至 96 字的公开论文检索词，不含网址、个人信息或凭据。");
  return value;
}

function plain(value, limit) {
  if (typeof value !== "string") return "";
  // Flatten JATS tags to text only. The host treats every character as untrusted data.
  const result = value.slice(0, 18000)
    .replace(/&(?:lt|gt|amp|quot|apos|nbsp);/gi, token =>
      ({"&lt;":"<","&gt;":">","&amp;":"&","&quot;":'"',"&apos;":"'","&nbsp;":" "})[token.toLowerCase()])
    .replace(/<[^<>]{0,512}>/g," ").replace(/[<>]/g," ")
    .replace(/[\x00-\x1f\x7f-\x9f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g," ")
    .replace(/\s+/g," ").trim();
  return result.slice(0,limit).replace(/[\ud800-\udbff]$/,"");
}
function papers(bytes) {
  const json = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  const items = json?.message?.items;
  if (json?.status !== "ok" || !Array.isArray(items)) throw Error();
  const result = [], seen = new Set();
  for (const row of items.slice(0,4)) {
    const doi = row?.DOI;
    if (typeof doi !== "string" || !/^10\.[0-9]{4,9}\/[-._;()/:a-z0-9]{1,160}$/i.test(doi) ||
        doi.includes("//") || seen.has(doi.toLowerCase())) continue;
    const title = Array.isArray(row.title) ? plain(row.title[0],240) : "";
    if (!title) continue;
    const year = [row.issued,row.published,row["published-print"],row["published-online"]]
      .map(date => date?.["date-parts"]?.[0]?.[0]).find(n => Number.isInteger(n) && n>=1000 && n<=2999);
    const abstract = plain(row.abstract,1800);
    seen.add(doi.toLowerCase());
    result.push({
      name:plain(title,110),
      text:["标题  "+title,"年份  "+(year||"未提供"),"DOI  "+doi,
        "来源  Crossref 公开元数据","摘要  "+(abstract||"未提供")].join("\n")
    });
  }
  return result;
}

async function literature(query, signal) {
  if (signal?.aborted) throw abortError();
  const params = new URLSearchParams({"query.bibliographic":checkQuery(query),rows:"4",select:"DOI,title,issued,abstract"});
  const options = {
    protocol:"https:",hostname:"api.crossref.org",port:443,method:"GET",path:"/works?"+params.toString(),
    agent:false,rejectUnauthorized:true,maxHeaderSize:16384,
    headers:{"Accept":"application/json","Accept-Encoding":"identity","User-Agent":"DongBean-LocalResearch/1.0"}
  };
  return new Promise((resolve,reject) => {
    let req,res,done=false;
    const cleanup=()=>{
      done=true;
      clearTimeout(timer);
      signal?.removeEventListener("abort",cancel);
    };
    function fail(error) {
      if (done) return;
      cleanup();
      res?.destroy();
      req?.destroy();
      reject(error);
    }
    const cancel=()=>fail(abortError());
    const unavailable=()=>fail(Error("Crossref 请求失败或响应中断。"));
    const timer=setTimeout(()=>fail(Error("Crossref 检索超时，已停止。")),12000);
    signal?.addEventListener("abort",cancel,{once:true});
    try {
      req=https.request(options);
      req.once("error",unavailable);
      req.once("upgrade",(_,socket)=>{socket.destroy();unavailable()});
      req.once("response",response=>{
        res=response;
        res.once("error",unavailable);
        if (done) {res.destroy();return}
        res.once("aborted",unavailable);
        const headers=res.headers;
        if (res.statusCode!==200 || headers.location ||
            !/^application\/(?:[a-z0-9.-]+\+)?json(?:\s*;[^,\r\n]*)?$/i.test(headers["content-type"]||"") ||
            (headers["content-encoding"]||"identity").toLowerCase()!=="identity")
          return fail(Error("只接收 Crossref 直接返回的 JSON 元数据，未跟随重定向。"));
        const length=headers["content-length"];
        if (length!==undefined && (!/^\d{1,8}$/.test(length) || Number(length)>byteLimit))
          return fail(Error("论文元数据超过 256 KiB 或长度无效。"));
        const chunks=[];
        let total=0;
        res.on("data",chunk=>{
          if (done) return;
          total+=chunk.length;
          if (total>byteLimit) return fail(Error("论文元数据超过 256 KiB。"));
          chunks.push(chunk);
        });
        res.once("end",()=>{
          if (done) return;
          if (!res.complete || length!==undefined && Number(length)!==total) return unavailable();
          try {
            const result=papers(Buffer.concat(chunks,total));
            cleanup();
            resolve(result);
          } catch {fail(Error("无法识别 Crossref 返回的元数据。"))}
        });
      });
      if (signal?.aborted) cancel();
      else req.end();
    } catch {unavailable()}
  });
}
module.exports={literature,checkQuery};
