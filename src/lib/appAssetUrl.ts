/** 解析 public/ 下静态资源 URL（兼容 Vite base=`./` 的 Electron file://） */
export function appPublicAssetUrl(path: string): string {
  const rel = path.replace(/^\//, "");
  const base = import.meta.env.BASE_URL || "/";
  if (base === "/" || base === "") return `/${rel}`;
  const prefix = base.endsWith("/") ? base : `${base}/`;
  return `${prefix}${rel}`;
}
