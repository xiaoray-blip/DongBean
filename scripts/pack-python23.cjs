"use strict";
// Build-machine utility only. The desktop application never installs packages.
const {spawnSync}=require("node:child_process"),fs=require("node:fs"),path=require("node:path");
function pack(out) {
  if (process.platform!=="win32"||process.arch!=="x64") throw Error("Requires a Windows x64 builder.");
  if (!out || fs.existsSync(out)) throw Error("Specify a new output directory.");
  const exe=process.env.DONGBEAN_BUILD_PYTHON||path.join(process.env.LOCALAPPDATA||"","Programs","Python","Python311","python.exe");
  if (!path.isAbsolute(exe)||!fs.existsSync(exe)) throw Error("Set DONGBEAN_BUILD_PYTHON to CPython 3.11.9 x64 python.exe.");
  const site=process.env.DONGBEAN_BUILD_SITE||path.resolve(__dirname,"../.venv/Lib/site-packages");
  const crt=process.env.DONGBEAN_BUILD_CRT||
    path.join(process.env["ProgramFiles(x86)"]||"C:/Program Files (x86)","Microsoft Visual Studio","2022","BuildTools","VC","Redist","MSVC","14.44.35112","x64","Microsoft.VC143.CRT");
  const child=spawnSync(exe,["-I","-B","-S","-X","utf8",path.join(__dirname,"pack-python23.py"),path.resolve(out),site,crt],
    {stdio:"inherit",windowsHide:true,shell:false});
  if(child.error)throw child.error;
  if(child.status!==0)throw Error("Portable Python build failed.");
  return require("./verify-python23.cjs").verify(out);
}
if(require.main===module){
  if(process.argv.length!==3) throw Error("node scripts/pack-python23.cjs <new directory>");
  pack(process.argv[2]);
}
module.exports={pack};
