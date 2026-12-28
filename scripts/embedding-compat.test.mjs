import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createServer} from "vite";
import {embedFeatures} from "../server/lib/localFeatures.mjs";

test("sharing features preserves the bytes of the frozen M12 vectors and isolates the cache",async()=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,ws:false,hmr:false},appType:"custom"});
  try {
    const client=await vite.ssrLoadModule("/src/lib/localSmallModel.ts");
    const samples=["","rust memory ownership","咚豆喜欢天文，火星探测器","three.js 3D设计算法 WebGL","语义".repeat(150),"www.example.org / a b c"];
    const expected=[
    "5f70bf18a086007016e948b04aed3b82103a36bea41755b6cddfaf10ace3c6ef",
    "2743aa25f27c88ded9166185050b11de262584368bba049cf18d51c6fc3f481a",
    "97da28142d5a77e318e3b7cb211a87679e9a53061804517e86d6735dce2da852",
    "0be2340a4c98329c6c1df4bd460b8a710ecb2ca465a9d9d590670cef7c7b2685",
    "d89491dbaaf9ade8dd984a31ee70d83e0a88032e69d49951ac17d7415123ba1a",
    "63b4833f4423e3b054b924e8b9e841d6014d2bf5e324bda76a7bb3ba69fe6fad"
];
    for (const [i,text] of samples.entries()) {
      const original=client.embedTextLocal(text);
      assert.equal(createHash("sha256").update(Buffer.from(original.buffer)).digest("hex"),expected[i]);
      const shared=embedFeatures(text);
      assert.deepEqual(original,shared);
      assert.notEqual(original.buffer,shared.buffer);
    }
  } finally { await vite.close(); }
});
