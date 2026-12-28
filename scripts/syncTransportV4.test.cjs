"use strict";
const {createTransport}=require("../electron/syncTransportV4.cjs");
const {randomUUID}=require("node:crypto");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const http=require("node:http");
const {fork}=require("node:child_process");
const {once,getEventListeners}=require("node:events");
const assert=require("node:assert/strict");

if(process.argv[2]==="--device"){
  // Credentials travel on the private parent pipe, never the command line.
  process.once("message",async({config,data,version})=>{
    let result;
    try{
      const peer=createTransport(config);
      const written=await peer.write(data,version,new AbortController().signal);
      result={written,read:await peer.read(),pid:process.pid};
    }catch(e){result={code:e.code||"unexpected",pid:process.pid}}
    process.send(result,()=>process.disconnect());
  });
}else{
  const {test}=require("node:test");
  const password=randomUUID(),bearer=randomUUID();
  const sample={name:"本机协作记录",notes:[randomUUID(),"实验记录和个人习惯"]};
  const empty={data:null,version:""};
  const conflict={code:"SYNC_CONFLICT"};
  function local(t){
    const parent=fs.realpathSync.native(os.tmpdir());
    const directory=fs.mkdtempSync(path.join(parent,"dongbean-sync-"));
    function verify(){
      const real=fs.realpathSync.native(directory);
      assert.equal(path.dirname(real),parent);
      assert.equal(real,directory);
      assert.match(path.basename(real),/^dongbean-sync-[a-zA-Z0-9_-]{6}$/);
      assert(!fs.lstatSync(real).isSymbolicLink());
      return real;
    }
    verify();
    t.after(()=>fs.rmSync(verify(),{recursive:true,maxRetries:4,retryDelay:120}));
    return {directory,password};
  }
  function device(t,config,data,version){
    const child=fork(__filename,["--device"],{windowsHide:true,stdio:["ignore","ignore","pipe","ipc"]});
    const timeout=setTimeout(()=>child.kill(),20000);
    t.after(()=>{if(child.exitCode===null&&!child.killed)child.kill()});
    return new Promise((resolve,reject)=>{
      child.once("error",reject);
      let result;
      child.once("message",msg=>{result=msg});
      child.once("exit",code=>{
        clearTimeout(timeout);
        if(code!==0||!result)reject(Error("独立进程未按时完成。"));else resolve(result);
      });
      child.send({config,data,version});
    });
  }
  async function race(t,config,version){
    const outcomes=await Promise.all(["A","B"].map(deviceId=>device(t,config,{...sample,deviceId},version)));
    assert.equal(new Set(outcomes.map(x=>x.pid)).size,2);
    assert.equal(outcomes.filter(x=>x.code===conflict.code).length,1,JSON.stringify(outcomes));
    const winner=outcomes.find(x=>x.written);
    assert(winner);
    assert.equal(winner.written.version,winner.read.version);
    assert.deepEqual(winner.read,await createTransport(config).read());
    assert.notEqual(winner.read.version,version);
    return winner.read;
  }
  function confidential(bytes){
    for(const text of [password,bearer,sample.name,...sample.notes])assert.equal(bytes.includes(Buffer.from(text)),false);
  }
  async function dav(t){
    const state={calls:[],bytes:null,tag:'"0"',rev:0,mode:"",waiting:[]};
    const server=http.createServer((req,res)=>{
      const {headers,method,url}=req;
      state.calls.push({method,url,headers});
      const send=(status,fields={},body="")=>res.writeHead(status,fields).end(body);
      if(url!=="/dav/snapshot.bin"||headers.authorization!=="Bearer "+bearer)return send(401,{},bearer);
      if(state.mode==="redirect")return send(307,{Location:"/elsewhere?secret="+bearer});
      if(method==="GET"){
        if(state.mode==="stall")return;
        if(state.mode==="huge")return send(200,{ETag:state.tag,"Content-Length":37*1024**2});
        if(!state.bytes)return send(404);
        if(state.mode==="no-tag")return send(200,{},state.bytes);
        const etag=state.mode==="weak"?"W/"+state.tag:state.tag;
        return send(200,{ETag:etag},state.bytes);
      }
      if(method!=="PUT")return send(405);
      const chunks=[];
      req.on("data",part=>chunks.push(part));
      req.on("end",()=>{
        function commit(){
          if(state.bytes?headers["if-match"]!==state.tag:headers["if-none-match"]!=="*")return send(412);
          const status=state.bytes?204:201;
          state.tag='"'+(++state.rev)+'"';
          state.bytes=Buffer.concat(chunks);
          if(state.mode==="tamper")state.bytes[state.bytes.length-1]^=1;
          send(status,state.mode==="omit-put-tag"?{}:{ETag:state.tag});
        }
        if(state.mode!=="race")return commit();
        // Hold both PUTs until both independent processes saw the same GET.
        state.waiting.push(commit);
        if(state.waiting.length===2)for(const finish of state.waiting.splice(0))finish();
      });
    });
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    t.after(()=>{server.closeAllConnections();server.close()});
    const config={url:"http://127.0.0.1:"+server.address().port+"/dav/snapshot.bin",password,bearer};
    return {server,state,config};
  }
  test("独立进程竞争本地新建及更新，拒绝旧版本和错误口令，目录不保存明文",async t=>{
    const config=local(t),transport=createTransport(config);
    const file=path.join(config.directory,"dongbean-sync-v4.bin");
    assert.deepEqual(await transport.read(new AbortController().signal),empty);
    assert.deepEqual(fs.readdirSync(config.directory),[]);
    const first=await race(t,config,"");
    await assert.rejects(transport.write(sample,""),conflict);
    const second=await race(t,config,first.version);
    await assert.rejects(transport.write(sample,first.version),conflict);
    const bytes=fs.readFileSync(file);
    confidential(bytes);
    const other=createTransport({...config,password:randomUUID()});
    await assert.rejects(other.read(),{code:"SYNC_DATA"});
    await assert.rejects(other.write(sample,second.version),{code:"SYNC_DATA"});
    assert.deepEqual(fs.readFileSync(file),bytes);
    assert.deepEqual(fs.readdirSync(config.directory),[path.basename(file)]);
    bytes[bytes.length-1]^=1;fs.writeFileSync(file,bytes);
    await assert.rejects(transport.read(),{code:"SYNC_DATA"});
    assert.deepEqual(fs.readFileSync(file),bytes);
  });
  test("目录绑定禁止硬链接、外部锁、非法版本和停止后写入",async t=>{
    const config=local(t),client=createTransport(config);
    const target=path.join(config.directory,"dongbean-sync-v4.bin");
    const lock=path.join(config.directory,".dongbean-sync-v4.lock");
    fs.writeFileSync(lock,"another writer");
    await assert.rejects(client.write(sample,""),conflict);
    assert.equal(fs.readFileSync(lock,"utf8"),"another writer");
    assert(!fs.existsSync(target));
    fs.unlinkSync(lock);
    await assert.rejects(client.write(sample,"*"),conflict);
    const pending=new AbortController();
    const created=client.write(sample,"",pending.signal);
    pending.abort();
    await assert.rejects(created,{name:"AbortError"});
    assert.deepEqual(fs.readdirSync(config.directory),[]);
    const {version}=await client.write(sample,"");
    fs.linkSync(target,path.join(config.directory,"copy.bin"));
    await assert.rejects(client.read(),{code:"SYNC_IO"});
    await assert.rejects(client.write(sample,version),{code:"SYNC_IO"});
  });
  test("回环 WebDAV 两进程条件新建和更新，支持 PUT 省略 ETag 后校验 GET",async t=>{
    const {config,state}=await dav(t);
    const client=createTransport(config);
    assert.equal(state.calls.length,0);
    assert.deepEqual(await client.read(),empty);
    state.mode="race";
    const a=await race(t,config,"");
    assert.equal(state.rev,1);
    const b=await race(t,config,a.version);
    assert.equal(state.rev,2);
    const headers=state.calls.filter(x=>x.method==="PUT").map(x=>x.headers);
    assert.deepEqual(headers.map(h=>h["if-none-match"]||h["if-match"]),["*","*",'"1"','"1"']);
    assert(state.calls.every(x=>x.url==="/dav/snapshot.bin"));
    confidential(state.bytes);
    state.mode="omit-put-tag";
    const c=await client.write(sample,b.version);
    assert.deepEqual(await client.read(),{data:sample,...c});
    await assert.rejects(client.write(sample,a.version),conflict);
    assert.equal(state.rev,3);
    state.mode="tamper";
    await assert.rejects(client.write(sample,c.version),conflict);
    await assert.rejects(client.read(),{code:"SYNC_DATA"});
  });
  test("不跟随重定向，不回显认证凭据，拒绝弱标签、缺失标签及过大响应",async t=>{
    const {config,state}=await dav(t);
    const client=createTransport(config);
    assert(!JSON.stringify(client).includes(config.url));
    function safe(e){
      assert(![password,bearer,config.url].some(s=>String(e.stack).includes(s)));
      return true;
    }
    state.mode="redirect";
    await assert.rejects(client.read(),safe);
    assert.equal(state.calls.length,1);
    state.mode="";
    await assert.rejects(createTransport({...config,bearer:"wrong"}).read(),safe);
    const {version}=await client.write(sample,"");
    for(const mode of ["weak","no-tag","huge"]){
      state.mode=mode;
      await assert.rejects(client.write(sample,version),{code:mode==="huge"?"SYNC_DATA":"SYNC_ETAG"});
      assert.equal(state.rev,1);
    }
  });
  test("网络中止释放连接与监听器，未启动时不发出请求",async t=>{
    const {config,state,server}=await dav(t);
    const client=createTransport(config),controller=new AbortController();
    state.mode="stall";
    const connected=once(server,"request");
    const done=assert.rejects(client.read(controller.signal),{name:"AbortError"});
    await connected;
    controller.abort();
    await done;
    assert.equal(getEventListeners(controller.signal,"abort").length,0);
    await assert.rejects(client.write(sample,"",controller.signal),{name:"AbortError"});
    assert.equal(state.calls.length,1);
  });
  test("配置只允许单个固定 HTTPS 文件或字面回环地址，拒绝混合授权",t=>{
    const config=local(t);
    const url="https://sync.example.invalid/private/app.bin";
    assert.match(createTransport({url,password}).key,/^[0-9a-f]{64}$/);
    for(const invalid of [null,{}, {...config,url},{...config,password:"short"},{...config,bearer},
      {url,password,bearer:"bad\nname"},{url,password,headers:{}},
      ...["http://localhost/a","http://127.1/a","http://127.0.0.1.evil.invalid/a","http://10.0.0.1/a",
        "http://[::1]/a","http://example.invalid/file","ftp://localhost/a","https://name:secret"+"@example.invalid/a",
        url+"?token=x",url+"#x",url+"/"].map(url=>({url,password}))]){
      assert.throws(()=>createTransport(invalid),{code:"SYNC_CONFIG"});
    }
  });
}
