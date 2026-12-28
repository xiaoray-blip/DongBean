import {playV2} from "./playV2";

type Player = 1 | 2;
const width = 7, height = 6;
const other = (side: Player): Player => side === 1 ? 2 : 1;

// Identify the tactical reason for the legacy advice without matching translated text.
function winAt(board: Uint8Array, cell: number, side: Player) {
  const row = Math.floor(cell / width), col = cell % width;
  for (const [dr, dc] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    let count = 1;
    for (const sign of [-1, 1]) {
      for (let n = 1; n <= 3; n++) {
        const r = row + sign * n * dr, c = col + sign * n * dc;
        if (r < 0 || r >= height || c < 0 || c >= width || board[r * width + c] !== side) break;
        count++;
      }
    }
    if (count >= 4) return true;
  }
  return false;
}

/** Replay older zero-based moves with either player opening. New games use playV2 directly. */
export function analysePosition(moves: readonly number[], first: Player) {
  if (!Array.isArray(moves) || moves.length > 42 || moves.some(c => !Number.isInteger(c)) || (first !== 1 && first !== 2))
    throw Error("请检查旧版棋谱和先手。");
  const game = playV2(moves.map(col => col + 1), "hint");
  const index = ({row, column}: {row: number; column: number}) => (height - row) * width + column - 1;
  const player = (mark: "X" | "O") => mark === "X" ? first : other(first);
  const board = new Uint8Array(width * height);
  for (const turn of game.history) board[index(turn)] = player(turn.player);
  const won = game.winner ? game.line.map(index) : undefined;
  const side = player(game.winner ?? game.next ?? "X");
  const last = game.history.length ? index(game.history[game.history.length - 1]) : -1;
  const end = game.status !== "playing";
  const status = won ? side === 1 ? "你赢了" : "对手赢了"
    : end ? "平局" : side === 1 ? "轮到你落子" : "对手正在思考";
  const choice = game.suggestion ? game.suggestion.column - 1 : -1;
  let advice = "";
  if (!end) {
    let cell = (height - 1) * width + choice;
    while (cell >= 0 && board[cell]) cell -= width;
    const reason = winAt(board, cell, side) ? "可以立即连成四子"
      : winAt(board, cell, other(side)) ? "可挡住对方在这一列的四连"
      : "按四步搜索，这步有利于争取连线机会";
    advice = `第 ${choice + 1} 列，${reason}。`;
  }
  const grid = Array.from({ length: height }, (_, r) =>
    Array.from(board.slice(r * width, (r + 1) * width), v => ".XO"[v]).join(" ")).join("\n");
  const context = [
    "四子连珠。用户执绿子 X，本地算法执橙子 O，. 是空位。落子从底部堆叠，横竖斜四连获胜。",
    "从上往下的棋盘，列号从左往右", "1 2 3 4 5 6 7", grid,
    `当前第 ${moves.length} 手已下。上一手${last < 0 ? "尚无" : "第 " + (last % width + 1) + " 列"}。${status}。`,
    end ? "本局已结束，请复盘。" : `轮到 ${side === 1 ? "用户 X" : "算法 O"}，本地算法给当前行棋方的建议为${advice}请解释理由，不代替用户落子。`
  ].join("\n");
  return { board, side, won, end, status, choice, advice, last, context };
}
