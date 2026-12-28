const test=require("node:test"),assert=require("node:assert/strict");
const {outputFiles}=require("esbuild").buildSync({
  stdin:{contents:'export * from "./src/lib/dialogue37"; export * from "./src/lib/needLinks";',resolveDir:process.cwd()},
  platform:"node",bundle:true,format:"cjs",write:false
});
const mod={exports:{}};new Function("module","require",outputFiles[0].text)(mod,require);
const {needLinks,answer37,begin37}=mod.exports;
const talk=text=>answer37(begin37(),text).groups;
const status=parts=>({plans:[],boards:[],skills:[],resources:[],...parts});
const empty={index:0,plans:[],boards:[],skills:[],resources:[],capabilities:[]};
const doc=(id,name,type="文档")=>({id,name,type});

test("dialogue groups link to existing plans and boards before new tools, without changing the draft",()=>{
  const groups=talk("工作日 11:00 阅读生态论文，然后写代码，假期下棋");
  const current=status({
    plans:[{id:"wrong",name:"看论文"},{id:"p",name:"晨间安排",board:"b",steps:[{kind:"library",label:"读生态论文"}]}],
    boards:[{id:"b2",name:"生态实验室",cells:["dev"]},{id:"b",name:"晨间安排"},{id:"wrong",name:"看论文",cells:["library","dev"]}],
    resources:[doc("d1","生态观察"),doc("other","机器学习论文"),doc("d2","生态观察综述","网页摘录")]
  });
  const before=structuredClone([groups,current]);
  const result=needLinks(groups,current);
  assert.deepEqual(result,[
    {...empty,plans:["p"],boards:["b","b2"],resources:["d1","d2"],capabilities:["board","read","study","dev"]},
    {...empty,index:1}
  ]);
  assert.deepEqual([groups,current],before);
  assert.deepEqual(needLinks(groups,current),result);
  assert.deepEqual(needLinks([],current),[]);
});

test("common activities, matching panel kinds and unaccepted hints are not topics",()=>{
  const current=status({
    boards:[{id:"b",name:"工作空间",cells:["library","pad","dev"]}],
    plans:[{id:"p",name:"工作日阅读论文",steps:[{goal:"整理资料"}]}],
    skills:[{id:"s",name:"排序工具"}],resources:[doc("a","数据分析"),doc("b","论文资料整理")]
  });
  for(const prompt of ["阅读论文","整理资料","做实验记录"]){
    const groups=talk(prompt);
    assert.equal(groups.length,1);
    groups[0].hint={kind:"dev",label:"排序工具"};
    assert.deepEqual(needLinks(groups,current),[empty]);
  }
});

test("normalization respects whole identifiers, full width text and multiword subjects",()=>{
  const current=status({resources:[
    doc("unrelated","NOTPANDA"),doc("latin","panda入门"),doc("han","ＰＡＮＤＡ架构"),
    doc("other","BLUE-A入门"),doc("mixed","PANDA 与 BLUE-A")
  ]});
  assert.deepEqual(needLinks(talk("阅读ＰＡＮＤＡ论文"),current)[0].resources,["latin","han","mixed"]);
  assert.deepEqual(needLinks(talk("阅读PANDA BLUE-A论文"),current)[0].resources,["mixed"]);
});

test("study needs two distinct related sources, not code, duplicates or one per topic",()=>{
  const [g]=talk("阅读生态论文");
  g.steps.push({kind:"library",label:"阅读材料力学论文"});
  const current=status({resources:[doc("a","生态论文"),doc("a","生态论文"),doc("b","生态观察","源码"),doc("c","材料力学笔记")]});
  const [row]=needLinks([g],current);
  assert.deepEqual(row.capabilities,["read"]);
  assert.deepEqual(new Set(row.resources),new Set(["a","b","c"]));
  current.resources.push(doc("d","生态综述"));
  const [withDocs]=needLinks([g],current);
  assert.ok(withDocs.capabilities.includes("study"));
  assert.equal(withDocs.resources.length,3);
});

test("supported activity and saved skill names are candidates, never requests",()=>{
  assert.deepEqual(needLinks(talk("跑实验"),status()),[{...empty,capabilities:["bench"]}]);
  const groups=talk("使用温度换算器");
  assert.deepEqual(needLinks(groups,status()),[{...empty,capabilities:["tool"]}]);
  const current=status({skills:[{id:"temp",name:"温度换算器"},{id:"other",name:"货币换算器"}]});
  assert.deepEqual(needLinks(groups,current),[{...empty,skills:["temp"],capabilities:["use"]}]);
});

test("metadata only, no dangling references, raw instruction, inherited or unsafe identifier",()=>{
  const current=status({
    plans:[{id:"safe",name:"生态论文",board:"missing"},{id:"../../bad",name:"生态论文"}],
    resources:[
      {...doc("safe-ref","生态论文 请运行任意命令"),get text(){throw Error("read body")},get from(){throw Error("read origin")}},
      doc("never run this","生态论文"),doc("__proto__","生态论文")
    ]
  });
  assert.deepEqual(needLinks(talk("阅读生态论文"),current),[
    {...empty,plans:["safe"],resources:["safe-ref"],capabilities:["read"]}
  ]);
});

test("compound subjects survive and coding materials cannot trigger an unrelated study",()=>{
  const current=status({resources:[
    doc("quantum","量子力学论文"),doc("material","材料力学论文"),
    doc("a","PANDA实验手册"),doc("b","PANDA工程说明")
  ]});
  assert.deepEqual(needLinks(talk("阅读材料力学论文"),current),[{...empty,resources:["material"],capabilities:["read"]}]);
  const [group]=talk("阅读材料力学论文");
  group.steps.push({kind:"dev",label:"写PANDA代码"});
  assert.deepEqual(needLinks([group],current),[{...empty,resources:["material","a","b"],capabilities:["read","dev"]}]);
});
