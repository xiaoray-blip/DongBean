// Standalone rules and four-ply evaluator from LabPlay. No DOM or model required.
type Player = 1 | 2;
const width = 7;
const height = 6;
const order = [3, 2, 4, 1, 5, 0, 6];
const other = (side: Player): Player => side === 1 ? 2 : 1;
const lines: number[][] = [];
for (let row = 0; row < height; row++) {
  for (let col = 0; col < width; col++) {
    for (const [dr, dc] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      if (row + 3 * dr >= height || col + 3 * dc >= width || col + 3 * dc < 0) continue;
      lines.push([0, 1, 2, 3].map(i => (row + i * dr) * width + col + i * dc));
    }
  }
}
const through = Array.from({ length: width * height }, (_, cell) =>
  lines.filter(line => line.includes(cell)));

// Rows run from top to bottom. A drop always takes the lowest unoccupied cell.
function landing(board: Uint8Array, col: number) {
  for (let cell = (height - 1) * width + col; cell >= 0; cell -= width) {
    if (!board[cell]) return cell;
  }
  return -1;
}

function winAt(board: Uint8Array, cell: number, side: Player) {
  return through[cell].find(line => line.every(i => i === cell || board[i] === side));
}

function evaluate(board: Uint8Array, side: Player) {
  const weights = [0, 1, 7, 42, 10000];
  let score = 0;
  for (const line of lines) {
    let a = 0, b = 0;
    for (const i of line) {
      if (board[i] === side) a++;
      else if (board[i]) b++;
    }
    if (!b) score += weights[a];
    else if (!a) score -= weights[b];
  }
  return score;
}

// Four-ply negamax with alpha-beta pruning. The model explains, never plays.
function search(board: Uint8Array, side: Player, depth: number, alpha: number, beta: number) {
  let score = -Infinity, col = -1;
  for (const c of order) {
    const cell = landing(board, c);
    if (cell < 0) continue;
    if (winAt(board, cell, side)) return { score: 10000 + depth, col: c };
    board[cell] = side;
    const value: number = depth === 1 ? evaluate(board, side)
      : -search(board, other(side), depth - 1, -beta, -alpha).score;
    board[cell] = 0;
    if (value > score) { score = value; col = c; }
    alpha = Math.max(alpha, value);
    if (alpha >= beta) break;
  }
  return { score: col === -1 ? 0 : score, col };
}


export type PlayAction = "review" | "hint" | "partner";
const mark = (side: Player) => side === 1 ? "X" as const : "O" as const;
type Mark = ReturnType<typeof mark>;
type Turn = {turn: number; player: Mark; column: number; row: number; note: string};
type Suggestion = {player: Mark; column: number; reason: string};
const square = (cell: number) => ({column: cell % width + 1, row: height - Math.floor(cell / width)});
const direction = (line: number[]) => {
  const step = line[1] - line[0];
  return step === 1 ? "横向" : step === width ? "纵向" : "斜向";
};

function threats(board: Uint8Array, side: Player) {
  return order.filter(col => {
    const cell = landing(board, col);
    return cell !== -1 && winAt(board, cell, side);
  }).map(col => col + 1);
}

function suggest(board: Uint8Array, side: Player): Suggestion {
  const {col, score} = search(board, side, 4, -Infinity, Infinity);
  const cell = landing(board, col);
  const win = winAt(board, cell, side);
  const block = winAt(board, cell, other(side));
  const reason = win ? "这一手就能" + direction(win) + "连成四子。"
    : block ? "封住对方的" + direction(block) + "四连。" + (score <= -10000 ? "对方还有其他赢法。" : "")
    : score >= 10000 ? "四步推演中，无论对方怎么应对，下一手都有机会获胜。"
    : score <= -10000 ? "四步推演中，对方已有制胜路线，试着回到上一回合。"
    : col === 3 ? "四步推演后优先占据中列，保留向两侧连线的机会。"
    : "比较了接下来四步的攻防，这一列更有利于争取连线机会。";
  return {player: mark(side), column: col + 1, reason};
}

/** X plays first. Moves use columns 1–7. For replay, pass any prefix of the returned moves.
 * Board rows are printed top first. Coordinate row 1 is the bottom row. */
export function playV2(moves: number[], action: PlayAction) {
  if (!Array.isArray(moves) || moves.length > width * height) throw Error("棋谱须为最多 42 手的列号数组。");
  if (action !== "review" && action !== "hint" && action !== "partner") throw Error("未知的棋局操作。");
  const board = new Uint8Array(width * height);
  const history: Turn[] = [];
  let side: Player = 1;
  let line: number[] | undefined;

  function drop(column: number) {
    const turn = history.length + 1;
    if (line) throw Error("本局已结束，第 " + turn + " 手不能继续落子。");
    if (!Number.isInteger(column) || column < 1 || column > width) throw Error("第 " + turn + " 手请用 1 到 7 的整数列号。");
    const cell = landing(board, column - 1);
    if (cell < 0) throw Error("第 " + turn + " 手无效，第 " + column + " 列已满。");
    const wins = threats(board, side);
    const blocked = winAt(board, cell, other(side));
    board[cell] = side;
    line = winAt(board, cell, side);
    const replies = line ? [] : threats(board, other(side));
    const note = line ? direction(line) + "连成四子。"
      : wins.length ? "本可以在第 " + wins[0] + " 列直接获胜。"
      : replies.length ? "对手下一手可在第 " + replies.join("、") + " 列获胜。"
      : blocked ? "挡住了对手的" + direction(blocked) + "四连。"
      : threats(board, side).length > 1 ? "形成两处可取胜的落点。" : "";
    history.push({turn, player: mark(side), ...square(cell), note});
    if (!line) side = other(side);
  }

  for (let i = 0; i < moves.length; i++) drop(moves[i]);
  const suggestion = action === "review" || line || moves.length === board.length ? null : suggest(board, side);
  if (action === "partner" && suggestion) drop(suggestion.column);

  const winner = line ? mark(side) : null;
  const status: "won" | "draw" | "playing" = winner ? "won" : history.length === board.length ? "draw" : "playing";
  const next = status === "playing" ? mark(side) : null;
  const grid = Array.from({length: height}, (_, row) =>
    Array.from(board.subarray(row * width, (row + 1) * width), v => ".XO"[v]).join(""));
  const summary = [
    "四子连珠 · 共 " + history.length + " 手。" +
      (winner ? winner + " 方获胜。" : next ? "轮到 " + next + " 方。" : "棋盘已满，平局。"),
    "1 2 3 4 5 6 7", ...grid.map(row => row.split("").join(" ")),
    ...history.filter(t => t.note).slice(-3).map(t => "第 " + t.turn + " 手，" + t.player + " 下在第 " + t.column + " 列。" + t.note),
    suggestion ? (action === "partner" ? "伙伴已替 " : "建议 ") + suggestion.player + " 方落在第 " +
      suggestion.column + " 列。" + suggestion.reason : ""
  ].filter(Boolean).join("\n");
  return {summary, moves: history.map(t => t.column), status, winner, next, board: grid,
    line: line?.map(square) ?? [], history, suggestion};
}
