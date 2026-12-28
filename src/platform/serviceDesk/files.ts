import {routeFiles} from "../../lib/serviceIntent";
import type {DeskMode} from "../../lib/serviceDesk";
import {hasLocalDesktopEngine, invokeBackendEngine} from "../engineGateway";

export function accepts(mode:DeskMode,items:File[]){
  return !items.length||routeFiles(items)?.kind===mode;
}

export async function plainText(file:File,limit:number){
  if(!file.size||file.size>limit)throw Error("文件为空或超过 "+limit/1024+" KB。");
  const data=await file.arrayBuffer();
  try{return new TextDecoder("utf-8",{fatal:true}).decode(data)}
  catch{throw Error("请使用 UTF-8 编码的文本文件。")}
}

// Only the local document reader receives these bytes. Its format hint contains
// no original filename. The document operation creates no library resource.
export async function passageText(file:File){
  const binary=/\.(pdf|docx|pptx)$/i.exec(file.name);
  if(!binary)return {text:await plainText(file,1024*1024),truncated:false};
  if(!hasLocalDesktopEngine())throw Error("PDF 和 Office 资料需在桌面端读取，这里可打开 TXT 或 Markdown。");
  if(!file.size||file.size>8*1024*1024)throw Error("文档为空或超过 8 MiB。");
  const bytes=new Uint8Array(await file.arrayBuffer());
  let encoded="";
  const stride=3*8192;
  for(let i=0;i<bytes.length;i+=stride)encoded+=btoa(String.fromCharCode(...bytes.subarray(i,i+stride)));
  const doc=await invokeBackendEngine<{text:string;truncated:boolean}>("document",{name:"reading."+binary[1].toLowerCase(),base64:encoded});
  if(!doc?.text)throw Error("本机未能读取正文。请检查文档或改用可复制的文本。");
  return doc;
}
