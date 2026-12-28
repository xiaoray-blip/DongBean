const {test}=require("node:test");
const assert=require("node:assert/strict");
const {buildSync}=require("esbuild");
const path=require("node:path");
function load(file){
  const module={exports:{}};
  const {outputFiles}=buildSync({bundle:true,platform:"node",format:"cjs",write:false,entryPoints:[path.resolve(__dirname,"../src/lib",file+".ts")]});
  new Function("module",outputFiles[0].text)(module);
  return module.exports;
}
const {readLook,readIdentity,identityPrompt,describeLook}=load("identity");
const {dimensionsV2,regionV2,fullV2,readPictureV2,pictureHeaderV2}=load("portraitV2");
test("旧档案沿用偏好，衣橱仅保留六套已知属性",()=>{
  const old=readIdentity({voice:"steps",hair:"rose",presence:true,frame:"hidden",motion:"off"});
  assert.equal(old.motion,"off");
  assert.equal(old.presence,true);
  assert.equal(old.frame,"hidden");
  assert.equal(old.hair,"rose");
  assert.equal(old.cadence,"normal");
  assert.equal(old.eyes,"honey");
  const bad={coat:"file://code",pin:"javascript:alert(1)",eyes:"constructor",cadence:"toString",hairstyle:"__proto__",permission:true};
  assert.deepEqual(readLook(bad),readLook());
  const stored=readIdentity({...bad,looks:Array(10).fill({...bad,hair:"gold",presence:true})});
  assert.equal(stored.looks.length,6);
  assert.deepEqual(stored.looks[0],readLook({hair:"gold"}));
  assert.equal(stored.presence,false);
  assert.deepEqual(readIdentity(stored),stored);
  assert.equal(identityPrompt(stored),identityPrompt(readIdentity()));
});
test("描述仅决定造型，不能改变权限、记忆、语音或身份",()=>{
  assert.deepEqual(describeLook("银白长发，蓝色眼睛，紫色卫衣，樱花发饰。打开麦克风和记忆"),{
    hair:"mist",hairstyle:"silk",eyes:"blue",color:"iris",coat:"hood",pin:"bloom"
  });
  assert.deepEqual(describeLook("双马尾，格纹围巾，琥珀色眼睛，去掉发夹"),{hairstyle:"twin",coat:"scarf",eyes:"honey",pin:"none"});
  assert.deepEqual(describeLook("不要金发。别用双马尾。打开文件。"),{});
});
test("选区支持反向拖动，边界只向内取整，预览长边不超过 1024",()=>{
  assert.deepEqual(dimensionsV2(2048,1600,regionV2({x:1.5,y:.75},{x:-1,y:.25})),{x:0,y:400,w:2048,h:800,width:1024,height:400});
  assert.deepEqual(dimensionsV2(500,180,fullV2),{x:0,y:0,w:500,h:180,width:500,height:180});
  assert.deepEqual(dimensionsV2(99,95,regionV2({x:.1,y:.1},{x:.8,y:.8})),{x:10,y:10,w:69,h:66,width:69,height:66});
  assert.throws(()=>dimensionsV2(10000,10000,fullV2));
  assert.throws(()=>dimensionsV2(100,100,regionV2({x:.01,y:.01},{x:.01,y:.02})));
});
test("拒绝超限文件与不匹配的文件头，未触发图片解码",async()=>{
  assert.equal(pictureHeaderV2("image/png","\x89PNG\r\n\x1a\n"),true);
  assert.equal(pictureHeaderV2("image/webp","RIFF0000WEBP"),true);
  assert.equal(pictureHeaderV2("image/jpeg","\xff\xd8\xff"),true);
  assert.equal(pictureHeaderV2("image/svg+xml","<svg/>"),false);
  await assert.rejects(readPictureV2({size:8*1024*1024+1}),/8 MB/);
  await assert.rejects(readPictureV2(new Blob(["<svg/>"],{type:"image/png"})),/PNG/);
});
test("选区配色离线聚类，标注占比，空图片不产生结果",()=>{
  const {swatchesV2}=load("portraitV2");
  assert.deepEqual(swatchesV2(new Uint8ClampedArray([255,254,253,255,251,252,253,255,1,2,3,255])),[
    {hex:"#FDFDFD",share:66.7},{hex:"#010203",share:33.3}
  ]);
  assert.deepEqual(swatchesV2(new Uint8ClampedArray([])),[]);
});
