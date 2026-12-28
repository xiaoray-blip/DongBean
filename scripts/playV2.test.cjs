"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {buildSync} = require("esbuild");
const mod = {exports:{}};
const result = buildSync({
  entryPoints:[path.resolve(__dirname, "../src/lib/playV2.ts")],
  platform:"node", bundle:true, format:"cjs", write:false
});
new Function("module", result.outputFiles[0].text)(mod);
const {playV2} = mod.exports;

test("双人轮流落子，从下向上堆叠。复盘保留棋谱与每手位置", () => {
  const moves = Object.freeze([3,3,7]);
  const game = playV2(moves,"review");
  assert.deepEqual(game.moves, moves);
  assert.equal(game.next, "O");
  assert.equal(game.status, "playing");
  assert.equal(game.suggestion, null);
  assert.deepEqual(game.history.map(t => [t.turn,t.player,t.column,t.row]), [[1,"X",3,1],[2,"O",3,2],[3,"X",7,1]]);
  assert.deepEqual(game.board.slice(-2), ["..O....","..X...X"]);
  assert.deepEqual(JSON.parse(JSON.stringify(game)), game);
  assert.equal(playV2([], "review").next, "X");
});

test("提示不会代下。伙伴堵住对手唯一的胜点，也能优先把握自己的胜点", () => {
  const moves = Object.freeze([1,2,1,2,1]);
  const hint = playV2(moves,"hint");
  assert.deepEqual(hint.moves,moves);
  assert.equal(hint.suggestion.column,1);
  assert.match(hint.suggestion.reason,/封住.*纵向/);
  const block = playV2(moves,"partner");
  assert.deepEqual(block.suggestion,hint.suggestion);
  assert.deepEqual(block.moves,[...moves,1]);
  assert.equal(block.next,"X");
  assert.match(block.history.at(-1).note,/挡住/);
  const win = playV2([1,2,1,2,1,2],"partner");
  assert.equal(win.suggestion.column,1);
  assert.equal(win.winner,"X");
  assert.equal(win.next,null);
  assert.equal(win.line.length,4);
});

test("横、竖、双斜线均算获胜。终局不提供下一手，复盘可返回上一回合", () => {
  for (const [moves,winner,kind] of [
    [[1,1,2,2,3,3,4],"X",/横向/],
    [[1,2,1,2,3,2,3,2],"O",/纵向/],
    [[1,2,2,3,4,3,3,4,5,4,4],"X",/斜向/],
    [[7,6,6,5,4,5,5,4,3,4,4],"X",/斜向/]
  ]) {
    const game = playV2(moves,"partner");
    assert.equal(game.status,"won");
    assert.equal(game.winner,winner);
    assert.equal(game.next,null);
    assert.equal(game.suggestion,null);
    assert.equal(game.line.length,4);
    for (const {column,row} of game.line) assert.equal(game.board[6-row][column-1],winner);
    assert.match(game.summary,kind);
    assert.deepEqual(game.moves,moves);
    assert.equal(playV2(moves.slice(0,-1),"review").next,winner);
    assert.throws(()=>playV2([...moves,7],"review"),/已结束/);
  }
});

test("平局与最后一个合法落点", () => {
  const moves = [3,4,1,4,6,3,7,5,3,5,4,2,5,4,4,7,3,7,4,1,6,5,3,6,2,1,5,2,2,2,2,5,1,3,7,6,1,1,7,6,6,7];
  const game = playV2(moves.slice(0,-1),"partner");
  assert.deepEqual(game.moves,moves);
  assert.equal(game.status,"draw");
  assert.equal(game.winner,null);
  assert.equal(game.next,null);
  assert.equal(playV2(moves,"hint").suggestion,null);
});

test("双方反复调用伙伴也只追加一手，结果确定且可由原棋谱重播", () => {
  let game = playV2([], "review");
  while (game.next && game.moves.length < 42) {
    const last = game;
    game = playV2(last.moves,"partner");
    assert.equal(game.suggestion.player,last.next);
    assert.deepEqual(game.moves,[...last.moves,game.suggestion.column]);
    assert.deepEqual(playV2(game.moves,"review").history,game.history);
  }
  assert.equal(game.next,null);
});

test("拒绝越界列、非整数、空槽、满列、过长棋谱及无效操作", () => {
  for (const bad of [null,"123",{},[0],[8],[-1],[1.2],["1"],[NaN],[false],new Array(1),Array(43).fill(1)]) {
    assert.throws(()=>playV2(bad,"partner"),/棋谱|列号/);
  }
  assert.throws(()=>playV2(Array(7).fill(7),"hint"),/已满/);
  assert.throws(()=>playV2([], "auto"),/操作/);
});
