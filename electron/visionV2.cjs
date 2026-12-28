"use strict";
const path=require("node:path");
const {spawn}=require("node:child_process");
function header(bytes){
  if(bytes.length<20||bytes[0]!==255||bytes[1]!==216)return false;
  let p=2;
  while(p+9<bytes.length&&bytes[p]===255){
    const mark=bytes[p+1],len=bytes.readUInt16BE(p+2);
    if(len<2||p+2+len>bytes.length)return false;
    if(mark===192||mark===194){
      const h=bytes.readUInt16BE(p+5),w=bytes.readUInt16BE(p+7);
      return len>=8&&w>0&&w<=1024&&h>0&&h<=1024;
    }
    p+=2+len;
  }
  return false;
}
function prepare(input,nativeImage){
  const {image,question}=input||{};
  if(typeof question!=="string"||question.length>600||typeof image!=="string"||image.length>2800000||
      !image.startsWith("data:image/jpeg;base64,"))throw Error("请重新选择一张预览图。");
  const raw=Buffer.from(image.slice(23),"base64");
  if(!header(raw))throw Error("请将图片长边缩到 1024 像素以内。");
  const picture=nativeImage.createFromBuffer(raw);
  const {width:w,height:h}=picture.getSize();
  if(w<1||w>1024||h<1||h>1024)throw Error("无法读取这张预览图。");
  const round=n=>Math.max(32,Math.round(n/32)*32);
  const width=round(w),height=round(h);
  return Buffer.concat([Buffer.from(JSON.stringify({width,height,question})+"\n"),picture.resize({width,height,quality:"best"}).toBitmap()]);
}
function createVision({root,py,env}){
  let active;
  function stop(){active?.()}
  function run(input){
    if(active)throw Error("正在读图，请稍候。");
    const data=prepare(input,require("electron").nativeImage);
    return new Promise((resolve,reject)=>{
      const p=spawn(py,["-B","-u",path.join(root,"vision_v2.py")],{cwd:root,env,windowsHide:true,stdio:["pipe","pipe","ignore"]});
      let output="";
      function end(msg,value){
        if(active!==cancel)return;
        clearTimeout(timer);active=null;
        if(p.exitCode==null)p.kill();
        if(msg)reject(Error(msg));else resolve(value);
      }
      function cancel(){end("已停止读图。")}
      active=cancel;
      const timer=setTimeout(()=>end("读图超时，试试缩小选区。"),210000);
      p.stdout.setEncoding("utf8");
      p.stdout.on("data",s=>{output+=s;if(output.length>40000)end("输出过长。")});
      p.once("error",()=>end("未找到本地推理环境。"));
      p.stdin.on("error",()=>end("本机读图进程已结束。"));
      p.on("close",code=>{
        let value;
        try{value=JSON.parse(output)}catch{}
        if(!code&&typeof value==="string"&&value.trim())end("",value);
        else end("读图未完成，请检查本地视觉权重与可用内存。");
      });
      p.stdin.end(data);
    });
  }
  return {stop,run,busy:()=>!!active};
}
module.exports={createVision,header};
