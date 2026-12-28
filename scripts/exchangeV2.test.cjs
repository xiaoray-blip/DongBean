const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {buildSync}=require("esbuild");
const lib={exports:{}};
new Function("module","crypto",buildSync({stdin:{
  contents:'export * from "./exchangeV2";export * from "./living";export * from "./canvas22";export {readWorld} from "./environment22";',
  resolveDir:path.resolve(__dirname,"../src/lib")
},platform:"node",format:"cjs",write:false,bundle:true,external:["*?worker&inline"]}).outputFiles[0].text)(lib,require("node:crypto"));
const {blankWorld,boardFrom,newCell,parseCanvas22,templateTextV2,readTemplateV2,templateBoardV2,warningsV2,canvasModes22,readWorld}=lib.exports;

function sample(mode="float"){
  const cells=["web","dev","data","record","forge","pad","talk"].map(kind=>newCell(kind,"private-name","https://example.test/?ticket=secret"));
  const canvas={...parseCanvas22(""),kind:mode,active:cells[0].id,stack:[cells[0].id],pages:{[cells[0].id]:100}};
  const b=boardFrom({title:"private-title",goal:"private-goal",at:12345,style:"clay",label:"private-label",cells,canvas:JSON.stringify(canvas),
    steps:["dev","data","record","forge","pad","summarize","publish"],automation:"private-rule"});
  b.logs.push({at:4,source:"secret",steps:"unrelated",output:"private-output"});
  b.source="private-resource";b.values[cells[1].id]="private-code";
  return b;
}

test("空白模板不携带自定义名称、链接、参考数据、输入、身份或历史，默认不导出动作",()=>{
  const original=sample(),before=structuredClone(original);
  const text=templateTextV2(original);
  assert.deepEqual(original,before);
  assert.doesNotMatch(text,/private|https|secret|url|code|12345/);
  for(const id of [original.id,...original.design.cells.map(c=>c.id)])assert(!text.includes(id));
  const template=readTemplateV2(text);
  assert.deepEqual(template.steps,[]);
  assert.deepEqual(Object.keys(template),["format","mode","style","cells","steps"]);
  for(const c of template.cells)assert.deepEqual(Object.keys(c),["kind","size","height"]);
});
test("七种视图可往返，每次试用生成独立的新标识，不自动携带权限、自动化参数或外部地址",()=>{
  for(const mode of Object.keys(canvasModes22)){
    const original=sample(mode),text=templateTextV2(original,true),first=templateBoardV2(text,true),second=templateBoardV2(text,false);
    assert.notEqual(first.id,original.id);assert.notEqual(first.id,second.id);
    assert.notEqual(first.design.cells[0].id,second.design.cells[0].id);
    assert.deepEqual(first.design.steps,original.design.steps);
    assert.deepEqual(second.design.steps,[]);
    assert.equal(first.design.automation,undefined);assert.equal(first.design.goal,"");
    assert.equal(first.design.cells[0].url,undefined);assert.deepEqual(first.values,{});
    assert.deepEqual(first.logs,[]);assert.equal(first.source,"");
    assert.equal(first.design.style,"clay");
    const canvas=parseCanvas22(first.design.canvas);
    assert.equal(canvas.kind,mode);assert.deepEqual(canvas.pages,{});
    assert.equal(readWorld({...blankWorld(),boards:[first]}).boards[0].id,first.id);
    assert.equal(templateTextV2(first,true),text);
  }
});
test("步骤风险预览包含本机模型、写入与脱敏说明",()=>{
  const text=templateTextV2(sample(),true);
  const list=warningsV2(readTemplateV2(text)).join(" ");
  assert.match(list,/网页地址已移除/);assert.match(list,/模型处理/);assert.match(list,/写入/);
  assert.match(list,/不会自动运行/);assert.match(list,/全部重置/);
});
test("拒绝陌生组件、畸形参数、越界尺寸、未知步骤及自动化脚本",()=>{
  const text=templateTextV2(sample(),true);
  for(const mutate of [
    x=>x.cells[0].url="https://example.org",x=>x.cells[1].kind="constructor",x=>x.cells[0].kind="native",
    x=>x.cells[0].size="8",x=>x.cells[0].height=4,x=>x.cells[0].height=400.5,
    x=>x.cells[0].size=16,x=>x.cells=[],x=>x.cells=Array(161).fill(x.cells[0]),
    x=>x.mode="__proto__",x=>x.mode="script",x=>x.style="custom",x=>x.automation="timer",
    x=>x.steps.push("nativeV2"),x=>x.steps=["toString"],x=>x.steps=Array(17).fill("trim"),
    x=>x.steps=Array(9).fill("summarize"),x=>x.cells=x.cells.filter(c=>c.kind!=="dev"),
    x=>x.cells[0].code="data",x=>x.permissions=true,x=>x.goal="secret",x=>x.format="other"
  ]){
    const data=JSON.parse(text);mutate(data);
    assert.throws(()=>templateBoardV2(JSON.stringify(data)));
  }
  assert.throws(()=>readTemplateV2(text.replace("{",'{"format":"other",')));
  assert.throws(()=>readTemplateV2(text.replace("{",'{"__proto__":{},')));
  assert.throws(()=>readTemplateV2(" ".repeat(32000)+text));
  assert.throws(()=>readTemplateV2("{"));
});
test("删除动作依赖面板后可继续只分享布局，无法静默带出无效步骤",()=>{
  const b=sample();b.design.cells=b.design.cells.slice(0,1);
  assert.throws(()=>templateTextV2(b,true),/缺少/);
  assert.deepEqual(readTemplateV2(templateTextV2(b)).steps,[]);
});
