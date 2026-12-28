/**
 * A small synchronous, unsigned register-transfer language. The grammar is
 * intentionally closed. No evaluation of guest source as JavaScript.
 */
type Bank = Map<string, number>;
type Expr = (values: Bank) => number;
type Signal = { name: string; width: number };
type Assignment = Signal & { expr: Expr };
const precedence = new Map([
  ["||", 1], ["&&", 2], ["|", 3], ["^", 4], ["&", 5],
  ["==", 6], ["!=", 6], ["<", 7], [">", 7], ["<=", 7], [">=", 7],
  ["<<", 8], [">>", 8], ["+", 9], ["-", 9], ["*", 10], ["/", 10], ["%", 10]
]);

function op(a: number, symbol: string, b: number) {
  switch (symbol) {
    case "+": return (a + b) >>> 0;
    case "-": return (a - b) >>> 0;
    case "*": return Math.imul(a, b) >>> 0;
    case "%":
    case "/":
      if (!b) throw Error("除数为零。");
      return symbol === "%" ? a % b : Math.floor(a / b);
    case "<<": return b < 32 ? (a << b) >>> 0 : 0;
    case ">>": return b < 32 ? a >>> b : 0;
    case "|": return (a | b) >>> 0;
    case "&": return (a & b) >>> 0;
    case "^": return (a ^ b) >>> 0;
    case "==": return +(a === b);
    case "!=": return +(a !== b);
    case "<": return +(a < b);
    case ">": return +(a > b);
    case "<=": return +(a <= b);
    case ">=": return +(a >= b);
    default: throw Error("无法识别运算符。");
  }
}

function exprOf(code: string, names: Set<string>): Expr {
  const tokens: string[] = [];
  const token = /\s*(0[xX][0-9a-fA-F]+|0[bB][01]+|[0-9]+|[a-zA-Z_]\w*|[&|=<>!]=|<<|>>|&&|\|\||[-+\/*%<>&|^!~?:()])/y;
  while (token.lastIndex < code.length) {
    const match = token.exec(code);
    if (!match) throw Error("表达式有不支持的字符。");
    if (tokens.push(match[1]) > 128) throw Error("请拆分过长的表达式。");
  }
  let i = 0;
  const take = (symbol: string) => {
    if (tokens[i++] !== symbol) throw Error("缺少 " + symbol);
  };
  function parse(min = 0, depth = 0): Expr {
    if (depth > 24) throw Error("表达式嵌套过深。");
    const t = tokens[i++];
    let left: Expr;
    if (t === "(") {
      left = parse(0, depth + 1); take(")");
    } else if (t === "!" || t === "~" || t === "-") {
      const rhs = parse(11, depth + 1);
      left = t === "!" ? v => +!rhs(v) : t === "~" ? v => (~rhs(v)) >>> 0 : v => (-rhs(v)) >>> 0;
    } else if (/^\d/.test(t)) {
      const n = Number(t);
      if (!Number.isInteger(n) || n > 0xffffffff) throw Error("常量应为 32 位无符号整数。");
      left = () => n;
    } else if (names.has(t)) {
      left = v => v.get(t)!;
    } else throw Error(t ? "信号未定义或次序有误 · " + t : "表达式不完整。");
    while ((precedence.get(tokens[i]) ?? -1) >= min) {
      const operator = tokens[i++], lhs = left;
      const rhs = parse(precedence.get(operator)! + 1, depth + 1);
      left = operator === "&&" ? v => +(!!lhs(v) && !!rhs(v)) :
        operator === "||" ? v => +(!!lhs(v) || !!rhs(v)) : v => op(lhs(v), operator, rhs(v));
    }
    if (!min && tokens[i] === "?") {
      i++;
      const cond = left, yes = parse(0, depth + 1);
      take(":");
      const no = parse(0, depth + 1);
      left = v => cond(v) ? yes(v) : no(v);
    }
    return left;
  }
  const parsed = parse();
  if (i !== tokens.length) throw Error("意外的符号 · " + tokens[i]);
  return parsed;
}

function compile(source: string) {
  if (source.length > 18000) throw Error("RTL 方程最多 18000 字。");
  const inputs: Signal[] = [], registers = new Map<string, {width: number; initial: number}>();
  const wires: Assignment[] = [], outputs: Assignment[] = [], next: Assignment[] = [];
  const names = new Set(["param", "cycle"]);
  source.split("\n").forEach((raw, index) => {
    const line = raw.split("//", 1)[0].trim().replace(/;$/, "").trim();
    if (!line) return;
    try {
      const match = /^(input|reg|wire|next|out)\s+([A-Za-z_]\w{0,31})(?:\s*:(\d{1,2}))?(?:\s*=\s*(.+))?$/.exec(line);
      if (!match) throw Error("请按示例声明 input、reg、wire、next 或 out。");
      const [, kind, name, bits, value] = match;
      if (kind === "next") {
        const reg = registers.get(name);
        if (bits || !reg || !value || next.some(n => n.name === name)) throw Error("每个寄存器只能有一条 next 方程。");
        next.push({name, width: reg.width, expr: exprOf(value, names)});
        return;
      }
      if (names.has(name) || outputs.some(o => o.name === name) || name.startsWith("expect_"))
        throw Error("重名或保留字段 · " + name);
      const width = Number(bits);
      if (!Number.isInteger(width) || width < 1 || width > 32) throw Error("信号位宽须为 1 到 32。");
      if (kind === "input") {
        if (value) throw Error("输入值请填入激励表。");
        inputs.push({name, width});
      } else if (kind === "reg") {
        const initial = Number(value || 0);
        if (!Number.isInteger(initial) || initial < 0 || initial >= 2 ** width) throw Error("寄存器初值超出位宽。");
        registers.set(name, {width, initial});
      } else {
        if (!value) throw Error("需要一个表达式。");
        (kind === "wire" ? wires : outputs).push({name, width, expr: exprOf(value, names)});
      }
      if (kind !== "out") names.add(name);
      if (names.size + outputs.length > 66) throw Error("信号总数上限 64。");
    } catch (e) {
      throw Error("第 " + (index + 1) + " 行 · " + (e as Error).message);
    }
  });
  if (!inputs.length || !outputs.length) throw Error("至少需要一项输入和一项输出。");
  if (inputs.length + outputs.length > 20) throw Error("输入与输出合计最多 20 列。");
  return {inputs, registers, outputs, wires, next};
}

export type Wave22 = {names: string[]; widths: number[]; rows: number[][]; failures: string[]; checks: number};
const clip = (x: number, bits: number) => x % 2 ** bits;

/** One line of stimulus is one rising edge. All registers update simultaneously.
 * Outputs are sampled after that edge. Columns expect_NAME are optional assertions. */
export function simulate22(source: string, csv: string, params: number[]): Wave22 {
  const {inputs, registers, outputs, wires, next} = compile(source);
  const fields = [...inputs, ...outputs];
  const lines = csv.trim().split(/\r?\n/).filter(s => s.trim());
  const columns = lines.shift()?.split(",").map(x => x.trim()) ?? [];
  const allowed = new Set([...inputs.map(s => s.name), ...outputs.map(o => "expect_" + o.name)]);
  if (new Set(columns).size !== columns.length || inputs.some(s => !columns.includes(s.name)) || columns.some(c => !allowed.has(c)))
    throw Error("激励表首行应列出 " + inputs.map(x => x.name).join(",") + "，可追加 expect_输出名。");
  if (!lines.length || lines.length * params.length > 256 || lines.length * params.length * fields.length > 3000)
    throw Error("激励与扫描合计需 1 至 256 个周期，信号值总数上限 3000。");
  const vectors = lines.map((line, i) => {
    const values = line.split(",").map(v => v.trim());
    if (values.length !== columns.length) throw Error("激励第 " + (i + 2) + " 行列数不符。");
    return new Map(columns.map((col, k) => {
      const expected = col.startsWith("expect_");
      const n = Number(values[k]);
      if (expected && !values[k]) return [col, undefined];
      const def = fields.find(s => s.name === (expected ? col.slice(7) : col))!;
      if (!values[k] || !Number.isInteger(n) || n < 0 || n >= 2 ** def.width)
        throw Error("激励第 " + (i + 2) + " 行 · " + col + " 需填写 " + def.width + " 位无符号整数。");
      return [col, n];
    }));
  });
  const result: Wave22 = {
    names: fields.map(s => s.name), widths: fields.map(s => s.width), rows: [], failures: [], checks: 0
  };
  for (const param of params) {
    if (!Number.isInteger(param) || param < 0 || param > 0xffffffff) throw Error("RTL 扫描参数需为 32 位无符号整数。");
    const bank: Bank = new Map([["param", param]]);
    for (const [name, r] of registers) bank.set(name, r.initial);
    const settle = () => {
      for (const w of wires) bank.set(w.name, clip(w.expr(bank), w.width));
    };
    vectors.forEach((vector, i) => {
      bank.set("cycle", i + 1);
      for (const port of inputs) bank.set(port.name, vector.get(port.name)!);
      try {
        settle();
        const after = next.map(s => clip(s.expr(bank), s.width));
        next.forEach((s, k) => bank.set(s.name, after[k]));
        settle();
        for (const port of outputs) {
          const actual = clip(port.expr(bank), port.width);
          bank.set(port.name, actual);
          const expected = vector.get("expect_" + port.name);
          if (expected !== undefined) {
            result.checks++;
            if (expected !== actual) result.failures.push("参数 " + param + " · 周期 " + (i + 1) + " · " + port.name +
              " 应为 " + expected + "，实际 " + actual);
          }
        }
        result.rows.push([param, i + 1, ...fields.map(f => bank.get(f.name)!)]);
      } catch (e) {
        throw Error("参数 " + param + " · 周期 " + (i + 1) + " · " + (e as Error).message);
      }
    });
  }
  return result;
}
