import { isEnglishLocale } from "./appLocale";
import type { SceneHint, WindowsSnapshot } from "./store";

/** 给本机快照、设置里用的白话标签 */
export function sceneHintInChinese(s: SceneHint): string {
  if (isEnglishLocale()) {
    const m: Record<SceneHint, string> = {
      none: "Normal (no strong signal)",
      win_work: "Looks like work / writing",
      win_relax: "Looks like break time — music or video"
    };
    return m[s];
  }
  const m: Record<SceneHint, string> = {
    none: "平常（没特别认出来）",
    win_work: "像在办公、写东西",
    win_relax: "像在休息、听歌看视频"
  };
  return m[s];
}

/** 本机开机时长（秒）→ 可读文案 */
export function formatSessionUptime(sec: number | undefined): string {
  if (sec == null || typeof sec !== "number" || !Number.isFinite(sec) || sec < 0) {
    return isEnglishLocale() ? "(not collected this session)" : "（本次未采集到）";
  }
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (isEnglishLocale()) {
    if (d > 0) return `~${d}d ${h}h`;
    if (h > 0) return `~${h}h ${m}m`;
    if (m > 0) return `~${m}m`;
    return "Just booted";
  }
  if (d > 0) return `约 ${d} 天 ${h} 小时`;
  if (h > 0) return `约 ${h} 小时 ${m} 分钟`;
  if (m > 0) return `约 ${m} 分钟`;
  return "刚开机不久";
}

export function powerLineStatusInChinese(s: WindowsSnapshot["powerLineStatus"]): string {
  if (isEnglishLocale()) {
    if (s === "Online") return "plugged in";
    if (s === "Offline") return "on battery";
    if (s === "Unknown") return "power unknown";
    return "(unavailable)";
  }
  if (s === "Online") return "插电";
  if (s === "Offline") return "用电池";
  if (s === "Unknown") return "电源状态未知";
  return "（未读到）";
}

/** 侧栏「本机采集」多行文本（仅展示，不上传） */
export function formatWindowsSnapshotForDisplay(w: WindowsSnapshot): string {
  if (isEnglishLocale()) {
    const lines = [
      `OS: ${w.osCaption} (build ${w.osBuild})`,
      `CPU: ${w.cpuModel}`,
      `Cores / logical CPUs: ${w.logicalProcessors} · RAM ~${w.totalMemoryMb} MB`,
      `Locale: ${w.locale}`,
      `Uptime: ${formatSessionUptime(w.sessionUptimeSeconds)}`
    ];
    if (w.videoAdapterName) lines.push(`GPU: ${w.videoAdapterName}`);
    if (typeof w.batteryPercent === "number") {
      lines.push(`Battery: ~${w.batteryPercent}% (${powerLineStatusInChinese(w.powerLineStatus)})`);
    } else if (w.powerLineStatus) {
      lines.push(`Power: ${powerLineStatusInChinese(w.powerLineStatus)}`);
    }
    lines.push(`Foreground app: ${w.foregroundProcess ?? "(unavailable)"}`);
    if (w.foregroundWindowTitle) lines.push(`Window title: ${w.foregroundWindowTitle}`);
    if (w.foregroundProductName) lines.push(`Product name: ${w.foregroundProductName}`);
    if (w.foregroundExePath) lines.push(`Path: ${w.foregroundExePath}`);
    lines.push(`Likely scene: ${sceneHintInChinese(w.inferredScene)}`);
    lines.push(`Read at: ${new Date(w.at).toLocaleString()}`);
    return lines.join("\n");
  }
  const lines = [
    `系统: ${w.osCaption} (版本号 ${w.osBuild})`,
    `处理器: ${w.cpuModel}`,
    `几核/逻辑处理器: ${w.logicalProcessors} · 内存大约 ${w.totalMemoryMb} MB`,
    `语言区域: ${w.locale}`,
    `自开机约: ${formatSessionUptime(w.sessionUptimeSeconds)}`
  ];
  if (w.videoAdapterName) lines.push(`显示适配器: ${w.videoAdapterName}`);
  if (typeof w.batteryPercent === "number") {
    lines.push(`电量约: ${w.batteryPercent}%（${powerLineStatusInChinese(w.powerLineStatus)}）`);
  } else if (w.powerLineStatus) {
    lines.push(`电源: ${powerLineStatusInChinese(w.powerLineStatus)}`);
  }
  lines.push(`当前最前面的软件: ${w.foregroundProcess ?? "（读不到）"}`);
  if (w.foregroundWindowTitle) lines.push(`窗口标题: ${w.foregroundWindowTitle}`);
  if (w.foregroundProductName) lines.push(`其产品名: ${w.foregroundProductName}`);
  if (w.foregroundExePath) lines.push(`其路径: ${w.foregroundExePath}`);
  lines.push(`猜你在: ${sceneHintInChinese(w.inferredScene)}`);
  lines.push(`读取时间: ${new Date(w.at).toLocaleString()}`);
  return lines.join("\n");
}