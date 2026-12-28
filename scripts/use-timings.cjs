"use strict";
// Evaluate the two local definitions supplied with this release. No OS,
// persistence, desktop, network, model, profile or file-output capability.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
async function main(){
  const [, ,engine,folder,seconds]=process.argv;
  if(!engine||!folder||seconds===undefined||process.argv.length!==5||seconds.length>4000)
    throw Error('用法  node examples/use-timings.cjs . 工具目录 "0.093,0.101,0.088"');
  const {softwareV4}=require(path.resolve(engine,"core.cjs"));
  const app=(name,version)=>{
    const file=path.resolve(folder,name+".json");
    const info=fs.lstatSync(file);
    assert(info.isFile()&&info.size<=100000);
    const value=softwareV4.validate(JSON.parse(fs.readFileSync(file,"utf8")));
    assert(!value.stateful&&value.version===version);
    return value;
  };
  const conversion=app("实验耗时-v3",3),median=app("耗时中位数",1);
  for(const tool of [conversion,median])if(!(await softwareV4.check(tool)).pass)throw Error("本地验收失败，已停止。");
  const {text}=await softwareV4.run(conversion,seconds);
  if(text==="输入无效")throw Error(text);
  const result=await softwareV4.run(median,text);
  if(result.text==="输入无效")throw Error("无法计算中位数，请核对数值或减少到 256 项以内。");
  console.log(JSON.stringify({milliseconds:text,medianMilliseconds:result.text}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
