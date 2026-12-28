"use strict";
// Transport is deliberately unidirectional. Data go to a fixed converter on stdin.
// No command line, user filename, URL, or destination ever crosses this boundary.
const fs = require("node:fs/promises");
const path = require("node:path");
const {spawn} = require("node:child_process");

const formats = new Set(["xlsx", "docx", "pdf", "csv", "json"]);
const maxBytes = 8 * 1024 * 1024;
const local = p => typeof p === "string" && path.isAbsolute(p) && !/^[/\\]{2}/.test(p) &&
  (process.platform !== "win32" || /^[a-z]:[/\\][^:]*$/i.test(p));
const abortError = () => new DOMException("已停止生成文件。", "AbortError");

function checked(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 4 ||
      !["format", "title", "text", "rows"].every(k => Object.hasOwn(input, k)))
    throw Error("只接受格式、标题、正文和表格。");
  const {format, title, text, rows} = input;
  if (!formats.has(format)) throw Error("文件格式不受支持。");
  const valid = (s, n) => typeof s === "string" && s.length <= n &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069\ud800-\udfff\ufffe\uffff]/u.test(s);
  if (!valid(title,120) || !title.trim() || /[\r\n\t]/.test(title) || !valid(text,60000))
    throw Error("标题或正文含无效字符或过长。");
  if (!Array.isArray(rows) || rows.length > 1000) throw Error("表格最多 1000 行。");
  const width = rows.length ? rows[0]?.length : 0;
  if (rows.length && (!Array.isArray(rows[0]) || !width || width > 64 || width * rows.length > 10000))
    throw Error("表格最多 64 列、10000 个单元格。");
  let length = text.length + title.length, content = !!text.trim();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== width) throw Error("请提交列数一致的表格。");
    for (const cell of row) {
      if (!valid(cell,8000)) throw Error("表格字段应为不含控制字符的短文本。");
      length += cell.length;
      if (length > 60000) throw Error("全部材料合计最多 6 万字。");
      if (cell.trim()) content = true;
    }
  }
  if (!content || length > 60000) throw Error("请提供内容，标题、正文、表格合计最多 6 万字。");
  const bytes = Buffer.from(JSON.stringify({format, title, text, rows}));
  if (bytes.length > 384 * 1024) throw Error("材料编码后过长，请拆分。");
  // Always prefix the display stem to avoid Windows reserved names. Never use it as a path.
  const stem = Array.from(title.normalize("NFKC").replace(/[^\p{Letter}\p{Number}\p{Mark} _-]+/gu," ").trim()).slice(0,50).join("");
  return {bytes, name:"咚豆"+(stem ? "-"+stem : "")+"."+format};
}

async function exchange({root,py},input,signal) {
  if (signal?.aborted) throw abortError();
  const {name,bytes} = checked(input);
  if (!local(root) || !local(py)) throw Error("请使用本机转换环境。");
  const script = path.join(root,"exchange_v3.py");
  try {
    for (const file of [script,py]) {
      if (!(await fs.lstat(file)).isFile() || !local(await fs.realpath(file))) throw Error();
    }
  } catch { throw Error("未找到本机转换环境。"); }
  if (signal?.aborted) throw abortError();
  const env = {};
  for (const key of ["SystemRoot","WINDIR","SYSTEMDRIVE"]) if (process.env[key]) env[key] = process.env[key];
  return new Promise((resolve,reject) => {
    const proc = spawn(py, ["-I","-B",script], {cwd:root,env,shell:false,windowsHide:true,stdio:["pipe","pipe","ignore"]});
    let failure, size = 0;
    const chunks = [];
    function stop(error) {
      failure ??= error;
      if (proc.exitCode === null && !proc.killed) proc.kill("SIGKILL");
    }
    const cancel = () => stop(abortError());
    const timer = setTimeout(() => stop(Error("文件生成超过 30 秒，已停止。")),30000);
    signal?.addEventListener("abort",cancel,{once:true});
    proc.once("error", () => { failure ??= Error("无法启动本机转换器。"); });
    proc.stdin.on("error", () => stop(Error("文件生成请求中断。")));
    proc.stdout.on("error", () => stop(Error("文件生成结果中断。")));
    proc.stdout.on("data", chunk => {
      if (failure) return;
      size += chunk.length;
      if (size > maxBytes) stop(Error("文件超过 8 MiB，请拆分。"));
      else chunks.push(chunk);
    });
    proc.once("close", code => {
      clearTimeout(timer);
      signal?.removeEventListener("abort",cancel);
      if (failure) return reject(failure);
      if (code === 2) return reject(Error("本机缺少转换所需的 Python 组件。"));
      if (code === 3) return reject(Error("文档超过格式限制，请拆分后重试。"));
      if (code !== 0 || !size) return reject(Error("本机文件生成失败。"));
      resolve({name,base64:Buffer.concat(chunks,size).toString("base64")});
    });
    proc.stdin.end(bytes);
    if (signal?.aborted) cancel();
  });
}
module.exports = {exchange};
