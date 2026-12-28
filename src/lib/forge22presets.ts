import type { Tool22, ToolField22 } from "./forge22";

function field(label: string, value: string, kind: ToolField22["kind"] = "lines"): ToolField22 {
  return { label, kind, value };
}

// These strings are programs for the isolated QuickJS guest. Never eval in the renderer.
export const presets22: Record<string, Tool22> = {
  list: {
    name: "文本整理",
    description: "按行清理空格和重复项。需要其他功能可点「改造」描述自己的需求。",
    fields: [field("一行一项","  A\nB\nA\nC")],
    code: String.raw`const lines = input.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
return [...new Set(lines)].join("\n");`,
    tests: [{input:" a\nb\na ",expected:"a\nb"}]
  },
  comparison: {
    name: "目标与实测对比",
    description: "每行填写指标、目标值、实测值，用逗号分隔。请先统一量纲，目标值为零时仅报告差额。",
    fields: [
      field("指标，目标值，实测值", "时长,50,49\n距离,120,129\n数量,100,102"),
      field("允许偏差 (%)", "5", "number")
    ],
    code: String.raw`const limit = Number(fields[1]);
if (limit < 0) throw Error("容差不能为负数");
const rows = input.trim().split(/\r?\n/).filter(s => s.trim());
if (/目标值|基准值|reference/i.test(rows[0])) rows.shift();
if (!rows.length) throw Error("请提供至少一组测量值");
return rows.map((line,i) => {
  const row = line.split(/[，,\t]/).map(x => x.trim());
  const [name,ref,meas] = row, a = Number(ref), b = Number(meas);
  if (row.length !== 3 || !name || !ref || !meas ||
      !Number.isFinite(a) || !Number.isFinite(b))
    throw Error("请检查第 " + (i+1) + " 条数据");
  if (!a) return name + " · 差额 " + b + "（基准为零）";
  const delta = (b-a) / Math.abs(a) * 100;
  if (!Number.isFinite(delta)) throw Error("数字超出可计算范围");
  const status = Math.abs(delta) <= limit + 1e-10 ? "通过" : "复查";
  return name + " · " + (delta > 0 ? "+" : "") + delta.toFixed(2) + "% · " + status;
}).join("\n");`,
    tests: [
      { input: "数量,200,200", expected: "数量 · 0.00% · 通过" },
      { input: "距离,0,1", expected: "距离 · 差额 1（基准为零）" }
    ]
  },
  csv: {
    name: "CSV 清洗",
    description: "清理单元格首尾空格、空行和重复行，保留带引号的逗号、换行及转义引号。",
    fields: [field("逗号分隔的表格", "项目, 参数\n样品 A, 21\n样品 A,21\n样品 B,18")],
    code: String.raw`const source = input.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
let cell = "", row = [], quoted = false, ended = false;
const output = new Set();
for (let i=0; i<=source.length; i++) {
  const c = source[i] ?? "\n";
  if (quoted) {
    if (c === '"' && source[i+1] === '"') { cell += '"'; i++; }
    else if (c === '"') { quoted = false; ended = true; }
    else cell += c;
    continue;
  }
  if (c === "," || c === "\n") {
    row.push(cell.trim()); cell = ""; ended = false;
    if (c === "\n") {
      if (row.some(Boolean)) output.add(row.map(s =>
        /[",\n]/.test(s) ? '"' + s.replaceAll('"','""') + '"' : s
      ).join(","));
      row = [];
    }
  } else if (ended && /\s/.test(c)) continue;
  else if (c === '"' && !cell.trim() && !ended) { cell = ""; quoted = true; }
  else if (ended || c === '"') throw Error("引号位置有误");
  else cell += c;
}
if (quoted) throw Error("引号没有闭合");
return [...output].join("\n");`,
    tests: [
      { input: " A, B\n A,B\n\n C,D", expected: "A,B\nC,D" },
      { input: '"x,y", 2\n "a""b", 3', expected: '"x,y",2\n"a""b",3' }
    ]
  },
  unit: {
    name: "单位换算",
    description: "支持时间、频率、电压、功率、能量、长度、质量和数据量。单位区分大小写。",
    fields: [field("数值", "2.4", "number"), field("从", "kg", "text"), field("到", "g", "text")],
    code: String.raw`const units = [
  {ps:1e-12,ns:1e-9,us:1e-6,ms:1e-3,s:1,min:60,h:3600},
  {Hz:1,kHz:1e3,MHz:1e6,GHz:1e9,THz:1e12},
  {uV:1e-6,mV:1e-3,V:1,kV:1e3},
  {nW:1e-9,uW:1e-6,mW:1e-3,W:1,kW:1e3},
  {fJ:1e-15,pJ:1e-12,nJ:1e-9,uJ:1e-6,mJ:1e-3,J:1,kJ:1e3,Wh:3600,kWh:3.6e6},
  {nm:1e-9,um:1e-6,mm:1e-3,cm:1e-2,m:1,km:1e3},
  {mg:.001,g:1,kg:1000,t:1e6},
  {bit:.125,B:1,KB:1000,MB:1e6,GB:1e9,KiB:1024,MiB:1048576,GiB:1073741824}
];
const [a,b] = fields.slice(1).map(x=>x.trim().replace(/[μµ]/g,"u"));
const unit = units.find(u => Object.hasOwn(u,a) && Object.hasOwn(u,b));
if (!unit) throw Error("检查单位、大小写和量纲，如 kg 到 g");
const v = Number(input) * (unit[a] / unit[b]);
if (!Number.isFinite(v)) throw Error("数值超出范围");
return Number(v.toPrecision(12)) + " " + fields[2].trim();`,
    tests: [{input:"1",expected:"1000 g"},{input:"0.125",expected:"125 g"}]
  },
  stats: {
    name: "数据速览",
    description: "用空格、逗号或换行分隔数字，计算总和、均值、中位数和极值。",
    fields: [field("测量值","10, 11, 12, 8, 13")],
    code: String.raw`const v=input.split(/[\s，,]+/).filter(Boolean).map(Number).sort((a,b)=>a-b);
if (!v.length || !v.every(Number.isFinite)) throw Error("请仅输入数字");
const n=v.length, sum=v.reduce((a,b)=>a+b,0);
if(!Number.isFinite(sum)) throw Error("数值超出范围");
const mid = v[Math.floor(n/2)] / 2 + v[Math.floor((n-1)/2)] / 2;
return ["个数 " + n, "总和 " + sum, "均值 " + sum/n, "中位 " + mid,
  "最小 " + v[0], "最大 " + v[n-1]].join("\n");`,
    tests:[{input:"4,6",expected:"个数 2\n总和 10\n均值 5\n中位 5\n最小 4\n最大 6"}]
  },
  budget: {
    name: "收支记账",
    description: "每行输入项目和金额，用空格分隔。支出填正数，退款或收入填负数。",
    fields: [field("细目和金额","车票 42\n早餐 10.5\n退款 -5"), field("预算","300","number")],
    code: String.raw`function cents(s) {
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw Error("金额最多保留两位小数");
  const n=Math.round(Number(s)*100);
  if (!Number.isSafeInteger(n)) throw Error("数字过大");
  return n;
}
const sum=input.split(/\r?\n/).filter(s=>s.trim()).map(line=>cents(line.trim().split(/\s+/).pop()))
  .reduce((a,b)=>a+b,0);
const left=cents(fields[1])-sum;
if (!Number.isSafeInteger(sum) || !Number.isSafeInteger(left)) throw Error("数字过大");
return "净支出 " + (sum/100).toFixed(2) + "\n余额 " + (left/100).toFixed(2);`,
    tests:[{input:"午餐 13.00\n退款 -2.5",expected:"净支出 10.50\n余额 289.50"}]
  }
};

export function choosePreset22(goal:string) {
  if (/单位|换算|换成|转换.*(?:米|秒|瓦|字节|赫兹)|\b(?:GHz|MHz|kHz|GiB|KiB|MiB)\b/i.test(goal)) return "unit";
  if (/偏差|误差|指标对比|目标.{0,8}实测|实测.{0,8}目标/.test(goal)) return "comparison";
  if (/清洗|CSV|表格去重/i.test(goal)) return "csv";
  if (/统计|中位|求和|平均|均值|数字汇总|数据分析/i.test(goal)) return "stats";
  if (/记账|预算|收支|花销|报销/.test(goal)) return "budget";
  return "list";
}
