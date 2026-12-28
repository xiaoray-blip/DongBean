import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { RootErrorBoundary } from "./components/RootErrorBoundary";
import { isPlaymateDesktop } from "./lib/hostBridge";
import { initServerConfig } from "./lib/serverConfig";
import "./index.css";
import "./perf-motion.css";

const Root = lazy(() => import("./platform/PlatformRoot").then(m => ({ default: m.PlatformRoot })));

const tree = (
  <RootErrorBoundary>
    <Suspense fallback={<div role="status">正在打开…</div>}>
      <Root />
    </Suspense>
  </RootErrorBoundary>
);

function renderApp() {
  createRoot(document.getElementById("root")!).render(
    isPlaymateDesktop() ? tree : <StrictMode>{tree}</StrictMode>
  );
}

// 先载入运行时服务配置（桌面 safeStorage / Web localStorage），再渲染，避免首帧用错地址。
if (import.meta.env.VITE_APP_LOCALE === "en-US" && typeof document !== "undefined") {
  document.documentElement.lang = "en";
}

void initServerConfig().finally(renderApp);
