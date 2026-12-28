// SPDX-License-Identifier: GPL-2.0-only
"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const fs=require("node:fs"), path=require("node:path");
const root=path.join(__dirname,"..");
const {openEngine}=require("../release/engine/engine.cjs");
test("a new session starts with no profile, examples, learned methods or history", async t=>{
 const session=openEngine({clock:()=>1700000000000});
 t.after(()=>session.close());
 const state=session.initialVaultState();
 assert.equal(state.world.boards.length,0);
 assert.equal(state.world.resources.length,0);
 assert.equal(state.shelf.workspace.habits.events.length,0);
 assert.equal(state.archive.samples.length,0);
 assert.equal(state.memory.entries.length,0);
 assert.equal(state.methods39,undefined);
 assert.equal(state.experience38,undefined);
 const status=await session.dispatch({op:"status"});
 assert.equal(status.learn,false);
 assert.equal(status.memory,false);
 assert.equal(status.needs.enabled,false);
 assert.equal((await session.dispatch({op:"growth"})).enabled,false);
 assert.equal((await session.dispatch({op:"needStart"})).question.id,"begin");
});
test("speech and empty-memory prompts do not assume a profession",()=>{
 const read=f=>fs.readFileSync(path.join(root,f),"utf8");
 assert.match(read("tools/companion/voice22.py"),/initial_prompt="以下内容是中文语音输入。请按原话转写。"/);
 assert.match(read("src/lib/memory22.ts"),/记住，请用简短的句子回答/);
 const prefs=read("src/lib/store.ts").match(/const defaultPrefs\s*=[^\n]*?=>\s*\(\{([^}]+)/);
 assert.ok(prefs);
 const values=[...prefs[1].matchAll(/:\s*([\d.]+)/g)].map(m=>Number(m[1]));
 assert.equal(values.length,9);
 assert.ok(values.every(v=>v===0.5));
});


test("onboarding has a general example and no prior project name",()=>{
 const src=fs.readFileSync(path.join(root,"src/platform/NeedStudio.tsx"),"utf8");
 assert.match(src,/比如，打开一份资料，再新建笔记整理想法/);
 assert.match(fs.readFileSync(path.join(root,"src/platform/protocol.ts"),"utf8"),/name: "资料与计算示例"/);
});
