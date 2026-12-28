import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { englishRegionPlugin } from "./vite.englishRegion.plugin";

/** 子路径部署：设置 `VITE_BASE=/子路径/`（用于 GitHub Pages 等非根路径托管） */
function appBase(): string {
  const raw = process.env.VITE_BASE?.trim();
  if (!raw || raw === "/") return "/";
  const withSlash = raw.startsWith("/") ? raw : `/${raw}`;
  return withSlash.endsWith("/") ? withSlash : `${withSlash}/`;
}

const desktop = process.env.VITE_DESKTOP === "1";
const englishBuild = process.env.VITE_APP_LOCALE === "en-US";
const base = desktop ? "./" : appBase();

const plugins = [react(), englishRegionPlugin(englishBuild)];
if (desktop) {
  plugins.push({
    name: "dongbean-local-app",
    apply: "build" as const,
    transformIndexHtml(html: string) {
      return html.replace("<head>",`<head>
    <meta http-equiv="Content-Security-Policy" content="script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'">`);
    }
  });
}
if (!desktop) {
  plugins.push(
    VitePWA({
      registerType: "autoUpdate",
      manifest: {
        name: "DongBean",
        short_name: englishBuild ? "DongBean" : "咚豆",
        description: englishBuild
          ? "Create a workspace for reading, comparing files, and building tools."
          : "按需创建工作区，阅读资料、对比文件和制作工具。",
        theme_color: "#f5f5f4",
        background_color: "#f5f5f4",
        display: "standalone",
        lang: englishBuild ? "en" : "zh-CN",
        start_url: base === "/" ? "/" : base,
        icons: [
          {
            src: "favicon.svg",
            sizes: "512x512",
            type: "image/svg+xml",
            purpose: "any maskable"
          }
        ]
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"]
      }
    })
  );
}

export default defineConfig({
  worker: { rollupOptions: { output: { inlineDynamicImports: true } } },
  base,
  plugins,
  server: {
    host: desktop ? "127.0.0.1" : true,
    port: 5173,
    /** 桌面 dev 必须固定 5173，否则 Electron 仍连旧端口会整窗白屏 */
    strictPort: desktop
  }
});
