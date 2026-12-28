"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {resolve}=require("node:path");
const {build}=require("./engine-build.cjs");

test("D3 短建议只约束明确数量的单个问题，不覆盖用户指定的篇幅、语种与解释",async()=>{
  const source=await build(resolve(__dirname,"../src/lib/service/cycle/answerStyle.ts"));
  const mod={exports:{}};
  Function("module","exports",source)(mod,mod.exports);
  const {adviceStyle}=mod.exports;
  for(const [q,n] of [
    ["用两条建议说明怎样安排休息。",2],["给出2条实用建议，如何整理相册？",2],
    ["请给三条提高阅读速度的建议。",3],["请提出3条建议让讨论更高效。",3],
    ["请列出二条具体的建议，让文件更好找。",2]
  ])assert.ok(adviceStyle(q)?.includes("列举"+n+"条"),q);
  const q="给我两条整理课桌的建议";
  for(const text of ["用英文"+q,"给三条英文建议",q+"。以及理由。",q+"，并详细解释。",q+"，每条六十字。",
    q+"，分两段。",q+"，加上标题。",q+"，请不要用编号。",q+"，只返回 JSON 格式。",q+"，给我例子",
    q+"，写在表格中。",q+"，顺便推荐本书。",q+"，分析原因。",q+"，展开讲讲。",q+"，用日语。",
    "告诉我你会如何改写「"+q+"」","给出2到3条建议","给两条建议和一条反例","给两条建议，写一篇反思。",
    "给两条建议，越多越好。","给两条建议，先别编号。","请给两条建议，说明上文的两项要求。"])
    assert.equal(adviceStyle(text),undefined,text);
});
