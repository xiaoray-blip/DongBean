"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const path=require("node:path");
const fs=require("node:fs");
const {createBackgroundBoundary}=require("../electron/learningIpc.cjs");

function simulated(name, mocks, logger=console) {
  const file=path.join(__dirname,"..","electron",name);
  const mod={exports:{}};
  const from=require("node:module").createRequire(file);
  new Function("module","require","console",fs.readFileSync(file,"utf8"))(mod,
    key=>Object.hasOwn(mocks,key)?mocks[key]:from(key), logger);
  return mod.exports;
}

test("no capture until explicitly started, stale results and workers die on revocation, quiet or privacy", async t=>{
  const handlers=new Map(), workers=[], sent=[];
  const window={webContents:{send:(...fields)=>sent.push(fields)}};
  const event={sender:window.webContents};
  const method=(name, arg)=>handlers.get("playmate:"+name)(event,arg);
  let runtime, enabled=false, reads=0;
  const background=createBackgroundBoundary(state=>runtime.boundary(state));
  const api=simulated("foregroundRuntime.cjs",{
    "node:fs":{existsSync:()=>true},
    child_process:{
      execFileSync(){reads++;return "{}"},
      spawn(){
        const proc=Object.assign(new EventEmitter(),{
          stdin:Object.assign(new EventEmitter(),{write(){},end(){}}), stdout:new EventEmitter(),
          kill(){this.killed=true}
        });
        workers.push(proc);return proc;
      }
    }
  });
  runtime=api.installForeground({register:(name,fn)=>handlers.set(name,fn),windowRef:()=>window,trusted:()=>window,
    BrowserWindow:{getAllWindows:()=>[]},dialog:{showMessageBox:async()=>({response:0})},
    canCapture:()=>enabled&&!background.blocked,canBrowse:()=>true,background,scriptPath:x=>x});
  t.after(runtime.stop);
  assert.equal(method("start-foreground-collect"),false);
  assert.equal(await method("get-windows-snapshot",{mode:"full"}),null);
  enabled=true;
  assert.equal(await method("burst-foreground-capture"),null);
  assert.equal(await method("get-windows-snapshot",{mode:"fast"}),null);
  assert.equal(method("report-embed-browse",{url:"https://example.org"}),false);
  assert.equal(reads+workers.length,0);
  assert.equal(method("start-foreground-collect"),true);
  const pending=method("get-windows-snapshot",{mode:"fast"});
  method("clear-assist-memory");
  assert.equal(await pending,null);
  assert.equal(workers[0].killed,true);
  workers[0].stdout.emit("data",'{"foregroundProcess":"example"}\n');
  assert.equal(sent.length,0);
  assert.equal(method("get-assist-snapshot-cache"),null);
  assert.equal(method("start-foreground-collect"),true);
  background.onBoundary({quiet:true,stopped:false});
  assert.equal(workers[1].killed,true);
  background.privacy(true);
  background.onBoundary({quiet:false,stopped:false});
  assert.equal(method("start-foreground-collect"),false);
  background.privacy(false);
  assert.equal(workers.length,2);
  assert.equal(await method("burst-foreground-capture"),null);
});

test("desktop child always overrides ambient crawl settings, hides raw diagnostics and cancels pending launch",async()=>{
  const launches=[], messages=[];
  const host=simulated("localServer.cjs",{
    net:{createServer:()=>({unref(){},on(){},listen(port,host,ready){ready()},address:()=>({port:7890}),close:fn=>fn()})},
    http:{get(opts,receive){receive({resume(){},statusCode:200});return new EventEmitter()}},
    child_process:{spawn(exe,args,{env}){
      const proc=Object.assign(new EventEmitter(),{stdout:new EventEmitter(),stderr:new EventEmitter(),
        send(){},connected:true,kill(){this.killed=true}});
      launches.push({env,proc});return proc;
    }}
  });
  const pending=host.startLocalServer();
  host.stopLocalServer();
  await pending;
  assert.equal(launches.length,0);
  const info=await host.startLocalServer({onLog:value=>messages.push(value)});
  assert.equal(info.ready,true);
  const {env,proc}=launches[0];
  for(const setting of ["CRAWL_ON_START","REALTIME_CRAWL","REALTIME_WARM","DAILY_CRAWL","ADMIN_DEPLOY"]) {
    assert.equal(env["BROWSE_"+setting],"0");
  }
  assert.equal(env.BROWSE_BIND_HOST,"127.0.0.1");
  proc.stderr.emit("data",env.BROWSE_API_KEY);
  proc.stdout.emit("data",env.BROWSE_API_KEY);
  assert.equal(messages.some(line=>line.includes(env.BROWSE_API_KEY)),false);
  host.stopLocalServer();
  assert.equal(proc.killed,true);
});

test("renderer and foreground errors log fixed events without user-controlled output", async t=>{
  const sentinel="synthetic-secret";
  const lines=[];
  const collect=(...parts)=>lines.push(parts);
  const logger={log:collect,warn:collect,error:collect};
  const app={commandLine:{hasSwitch:name=>name==="user-data-dir",appendSwitch(){}},
    enableSandbox(){},whenReady:()=>({then(){}}),on(){}};
  const mocks={
    electron:{app},path,fs:{}, "./companion.cjs":{}, "./learningIpc.cjs":{createBackgroundBoundary},
    "./homeSession.cjs":{createMainRegistrar:()=>()=>{}}, "./crawler.cjs":{}, "./localServer.cjs":{},
    "./crawlProxy.cjs":()=>{}
  };
  const host={module:{exports:{}},console:logger,process:{env:{}},require:key=>mocks[key]};
  require("node:vm").runInNewContext(fs.readFileSync(path.join(__dirname,"../electron/main.cjs"),"utf8")+
    "\nmodule.exports=attachLoadDiagnostics;",host);
  const webContents=Object.assign(new EventEmitter(),{getURL:()=>"https://example.org/"+sentinel});
  host.module.exports({webContents});
  webContents.emit("did-finish-load");
  webContents.emit("did-fail-load",{},-106,sentinel,webContents.getURL(),true);
  webContents.emit("render-process-gone",{},{exitCode:1,reason:sentinel});
  webContents.emit("console-message",{level:"warning",message:sentinel,sourceId:webContents.getURL(),lineNumber:1});
  const handlers=new Map();
  const failure=Object.assign(new Error(sentinel),{stderr:sentinel,cmd:sentinel});
  const proc=Object.assign(new EventEmitter(),{
    stdin:Object.assign(new EventEmitter(),{write(){},end(){}}),stdout:new EventEmitter(),kill(){}});
  let stdio;
  const api=simulated("foregroundRuntime.cjs",{
    "node:fs":{existsSync:()=>true},
    child_process:{spawn:()=>proc,execFileSync(_file,_args,options){stdio=options.stdio;throw failure}}
  },logger);
  const runtime=api.installForeground({register:(name,fn)=>handlers.set(name,fn),trusted:()=>({webContents}),
    canCapture:()=>true,canBrowse:()=>true,background:{blocked:false},scriptPath:()=>sentinel});
  t.after(runtime.stop);
  handlers.get("playmate:start-foreground-collect")();
  proc.emit("error",failure);
  runtime.stop();
  await Promise.resolve();
  assert.equal(stdio[2],"ignore");
  assert.ok(lines.length>=5);
  for(const [event,...args] of lines){
    assert.match(event,/^\[(electron|foreground)\] [a-z_]+$/);
    assert.ok(args.every(Number.isSafeInteger));
  }
  assert.equal(JSON.stringify(lines).includes(sentinel),false);
});
