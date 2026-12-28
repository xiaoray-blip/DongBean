const {test}=require("node:test");
const assert=require("node:assert/strict");
const {buildSync}=require("esbuild");
const path=require("node:path");
const {outputFiles}=buildSync({entryPoints:[path.resolve(__dirname,"../src/lib/canvas22.ts")],platform:"node",bundle:true,write:false});
const mod={exports:{}};
new Function("module",outputFiles[0].text)(mod);
const {canvasModes22,initialCanvas22,parseCanvas22,cleanCanvas22,pruneCanvas22,contain22,changeRect22,zoomCamera22,fitCamera22}=mod.exports;

test("七种视图可恢复，默认网格和自然语言偏好",()=>{
  assert.equal(Object.keys(canvasModes22).length,7);
  for(const [kind,name] of Object.entries(canvasModes22)){
    const raw=initialCanvas22("给我一个"+name+"视图");
    assert.equal(parseCanvas22(cleanCanvas22(raw)).kind,kind);
  }
});
test("布局导入不能添加任意字段、异常坐标、原型键或无效尺寸",()=>{
  const s=parseCanvas22("");
  for(const invalid of [{kind:"script"},{version:2},{pages:{key:-1}},{pages:{constructor:1}},{camera:{x:0,y:0,zoom:0}},
    {open:["x","x"]},{stack:["bad id"]},{windows:{w:{x:1,y:1,w:-50,h:200}}}]){
    assert.throws(()=>cleanCanvas22(JSON.stringify({...s,...invalid})));
  }
  assert.doesNotMatch(cleanCanvas22(JSON.stringify({...s,style:"unsafe"})),/unsafe/);
});
test("仅保留现有面板的位置与层次",()=>{
  const old={...parseCanvas22(""),active:"old",max:"gone",stack:["old","now"],pages:{old:100,now:23}};
  const next=pruneCanvas22(old,["now"]);
  assert.equal(next.active,"now");assert.equal(next.max,"");
  assert.deepEqual(next.pages,{now:23});assert.deepEqual(next.stack,["now"]);
});
test("窗口拖动与缩放不会越过可见边界",()=>{
  const rect=contain22({x:-100,y:1000,w:960,h:720},320,480);
  assert.deepEqual(rect,{x:0,y:0,w:320,h:480});
  const small=changeRect22(rect,-999,-999,true);
  assert.deepEqual([small.w,small.h],[260,160]);
  assert.equal(changeRect22(rect,90,30,false).x,90);
});
test("画布缩放围绕指针，重置时所有面板可见",()=>{
  const c={x:20,y:40,zoom:.5},next=zoomCamera22(c,2,220,140);
  assert.equal((220-c.x)/c.zoom,(220-next.x)/next.zoom);
  assert.equal((140-c.y)/c.zoom,(140-next.y)/next.zoom);
  const fit=fitCamera22([{x:-400,y:-300,w:200,h:100},{x:2500,y:1900,w:500,h:700}],900,640);
  assert(fit.x-400*fit.zoom>=0&&fit.y-300*fit.zoom>=0&&fit.x+3000*fit.zoom<=900&&fit.y+2600*fit.zoom<=640);
});
