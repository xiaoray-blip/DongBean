const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { buildSync } = require("esbuild");

function imported(relativePath) {
  const { outputFiles } = buildSync({
    entryPoints: [path.resolve(__dirname, relativePath)], bundle: true,
    platform: "node", format: "cjs", write: false
  });
  const mod = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(require, mod, mod.exports);
  return mod.exports;
}

const { chooseStyle, report } = imported("../src/lib/labCoach.ts");
const { analysePosition } = imported("../src/lib/labPlay.ts");
const vote = (style, good, at = 0, area = "learn") => ({ area, style, good, at });

test("area defaults are stable and never claim a vote", () => {
  for (const [area, style] of Object.entries({ learn: "hint", work: "direct", life: "hint", talk: "direct" })) {
    assert.equal(chooseStyle(area, []), style);
    assert.match(report(area, []), /还没有评价/);
  }
});

test("explicit positive and negative votes influence only the relevant area and are reversible", () => {
  const rows = [vote("hint", false), vote("probe", true, 1)];
  assert.equal(chooseStyle("learn", rows), "probe");
  assert.match(report("learn", rows), /反方质疑 1\/1 次有用/);
  assert.equal(chooseStyle("life", rows), "hint");
  const withoutPositive = rows.slice(0, 1);
  assert.equal(chooseStyle("learn", withoutPositive), "direct");
  assert.equal(chooseStyle("learn", []), "hint");
  assert.equal(chooseStyle("learn", JSON.parse(JSON.stringify(rows))), "probe");
});

test("the most recent 12 valid votes in the same area win, independent of input order", () => {
  const rows = Array.from({ length: 12 }, (_, i) => vote("hint", true, i));
  rows.push(vote("probe", true, 12), vote("hint", false, 13));
  for (let i = 14; i < 24; i++) rows.push(vote("hint", false, i));
  rows.push(vote("probe", false, 28, "work"), vote("hint", "true", 27),
    vote("unknown", true, 29), null, vote("probe", false, NaN));
  rows.reverse();
  Object.freeze(rows);
  assert.equal(chooseStyle("learn", rows), "probe");
  assert.match(report("learn", rows), /先提示 0\/11 次有用/);
  assert.match(report("learn", rows), /最近 12 次/);
});

test("local opponent takes a win and blocks an immediate loss", () => {
  const win = analysePosition([0, 1, 0, 1, 0, 1], 1);
  assert.equal(win.choice, 0);
  assert.match(win.context, /可以立即连成四子/);
  const block = analysePosition([0, 5, 1, 5, 2], 1);
  assert.equal(block.side, 2);
  assert.equal(block.choice, 3);
  assert.match(block.context, /挡住/);
  assert.equal([...block.board].filter(Boolean).length, 5);
});

test("vertical, horizontal, and diagonal fours stop play for either first mover", () => {
  for (const game of [[0,1,0,1,0,1,0], [0,5,1,5,2,5,3], [0,1,1,2,4,2,2,3,4,3,5,3,3]]) {
    for (const first of [1, 2]) {
      for (const moves of [game, game.map(col => 6 - col)]) {
        const result = analysePosition(moves, first);
        assert.equal(result.won.length, 4);
        assert.equal(result.side, first);
        assert.equal(result.choice, -1);
        assert.ok(result.end);
      }
    }
  }
});

test("recommendations skip full columns and reach a legal end state without changing history", () => {
  const moves = [3,3,3,3,3,3];
  let position = analysePosition(moves, 2);
  while (!position.end) {
    const { choice, board } = position;
    assert.ok(choice >= 0 && choice < 7);
    assert.equal(board[choice], 0);
    moves.push(choice);
    position = analysePosition(moves, 2);
    assert.equal([...position.board].filter(Boolean).length, moves.length);
  }
  assert.ok(position.won || moves.length === 42);
});
