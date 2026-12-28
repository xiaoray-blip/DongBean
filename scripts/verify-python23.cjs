"use strict";
// Exercise the installed Python, not the build machine's interpreter or venv.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const assert=require("node:assert/strict"),{spawnSync}=require("node:child_process");
const {createHash}=require("node:crypto");
const check=String.raw`
import importlib.metadata as md, json, pathlib, sys
root=pathlib.Path(sys.executable).resolve().parent
def inside(p):
    return pathlib.Path(p).resolve().is_relative_to(root)
assert sys.flags.isolated and sys.flags.no_site and sys.flags.utf8_mode
assert sys.flags.dont_write_bytecode and "sitecustomize" not in sys.modules
assert all(inside(p) for p in sys.path)
assert pathlib.Path(sys.base_prefix).resolve()==root
import psutil, torch, transformers, peft, accelerate, numpy, safetensors
from transformers import AutoTokenizer,AutoModelForCausalLM,Qwen3_5ForConditionalGeneration
from peft import LoraConfig,get_peft_model
import defusedxml,pymupdf,docx,openpyxl,xlsxwriter,PIL,pptx
from PIL import Image
import io, sqlite3
assert torch.tensor([2,3],device="cpu").sum().item()==5
assert psutil.Process().memory_info().rss>0 and psutil.virtual_memory().total>0
assert len(docx.Document().paragraphs)==0
assert len(pptx.Presentation().slides)==0
book=openpyxl.Workbook()
book.active["A1"]=7
b=io.BytesIO()
book.save(b)
assert openpyxl.load_workbook(b).active["A1"].value==7
pdf=pymupdf.open()
pdf.new_page()
assert pdf.tobytes().startswith(b"%PDF")
assert Image.new("RGB",(1,1)).size==(1,1)
for key,module in list(sys.modules.items()):
    p=getattr(module,"__file__",None)
    if p and not str(p).startswith("<"):
        if not pathlib.Path(p).is_absolute() and key in ("torch.ops","torch.classes"):
            continue
        assert inside(p),(key,p)
manifest=json.loads((root/"python23-lock.json").read_bytes())
for name,item in manifest.items():
    if name not in ("cpython","vc143-crt"):
        assert md.version(name)==item["version"],name
print(json.dumps(dict(version=sys.version.split()[0],torch=torch.__version__,transformers=transformers.__version__,
    peft=peft.__version__,pinnedPackages=len(manifest)-2,isolated=True,docs=True,archives=True,cpu=True)))
`;
const manifestSha256="e7b217b6c091cae3003c2ed6dc44054ffb211726f3a651570d88991131554875";
function verify(root){
  root=path.resolve(root);
  assert.equal(path.relative(root,fs.realpathSync.native(root)),"");
  const list=path.join(root,"python23-files.json"),info=fs.lstatSync(list);
  assert(info.isFile()&&info.nlink===1&&info.size<2*1024*1024,"Invalid Python manifest");
  const bytes=fs.readFileSync(list);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),manifestSha256,"Python manifest changed");
  const manifest=JSON.parse(bytes);
  const paths=Object.keys(manifest);
  const installed=[];
  function visit(dir){
    for(const name of fs.readdirSync(dir)){
      const file=path.join(dir,name),st=fs.lstatSync(file);
      assert(!st.isSymbolicLink(),"Unexpected link in Python runtime");
      if(st.isDirectory()){visit(file);continue}
      assert(st.isFile()&&st.nlink===1,"Unexpected file in Python runtime");
      installed.push(path.relative(root,file).replaceAll("\\","/"));
    }
  }
  visit(root);
  assert.equal(installed.length,paths.length+1,"Unexpected number of Python files");
  assert(installed.every(p=>p==="python23-files.json"||Object.hasOwn(manifest,p)),"Unexpected Python file");
  const chunk=Buffer.allocUnsafe(1024*1024);
  for(const p of paths){
    assert(!/(?:^|\/)(?:__pycache__|\.git|\.env|pyvenv\.cfg|[^/]*\.(?:pyc|pth|bat|cmd|ps1|key))$/i.test(p));
    const fd=fs.openSync(path.join(root,p),"r"),hash=createHash("sha256");
    try{
      let n;
      while((n=fs.readSync(fd,chunk,0,chunk.length,null))>0)hash.update(chunk.subarray(0,n));
    }finally{fs.closeSync(fd)}
    assert.equal(hash.digest("hex"),manifest[p],"Changed Python file "+p);
  }
  return {sha256:manifestSha256,files:installed.length};
}
function run(root,profileBase=os.tmpdir()){
  root=path.resolve(root);
  verify(root);
  const exe=path.join(root,"python.exe");
  const base=fs.realpathSync.native(profileBase),dir=fs.mkdtempSync(path.join(base,"咚豆 离线23-"));
  try{
    // A user-installed Python or a startup hook in the working directory must not be used.
    fs.writeFileSync(path.join(dir,"sitecustomize.py"),'raise RuntimeError("outside sitecustomize")');
    fs.writeFileSync(path.join(dir,"psutil.py"),'raise RuntimeError("outside psutil")');
    const env={SystemRoot:process.env.SystemRoot,WINDIR:process.env.SystemRoot,
      PATH:path.join(process.env.SystemRoot,"System32"),TEMP:dir,TMP:dir,USERPROFILE:dir,HOME:dir,
      LOCALAPPDATA:dir,APPDATA:dir,PYTHONPATH:dir,PYTHONHOME:dir,PYTHONUSERBASE:dir,
      CUDA_VISIBLE_DEVICES:"",HF_HUB_OFFLINE:"1",HF_HUB_DISABLE_TELEMETRY:"1",TRANSFORMERS_OFFLINE:"1"};
    const result=spawnSync(exe,["-I","-B","-X","utf8","-c",check],
      {env,cwd:dir,encoding:"utf8",shell:false,windowsHide:true,timeout:160000});
    if(result.error)throw result.error;
    assert.equal(result.status,0,result.stderr);
    return JSON.parse(result.stdout);
  }finally{
    assert.equal(path.dirname(dir),base);
    assert.equal(fs.realpathSync.native(dir),dir);
    assert.match(path.basename(dir),/^咚豆 离线23-[a-zA-Z0-9_-]{6}$/);
    fs.rmSync(dir,{recursive:true,maxRetries:3});
  }
}
if(require.main===module)console.log(JSON.stringify(run(path.resolve(process.argv[2]))));
module.exports={run,verify,manifestSha256};
