/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_BASE?: string;
  readonly VITE_BROWSE_POOL_API?: string;
  readonly VITE_APP_LOCALE?: string;
  readonly VITE_BROWSE_POOL_API_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

import type { AssistSnapshotPatch, GuestHttpErrorPayload, GuestShortcutPayload } from "./lib/hostBridge";
import type { WindowsSnapshot } from "./lib/store";

declare global {
  interface Window {
    playmateDesktop?: {
      isDesktop: true;
      getWindowsSnapshot: (mode?: "fast" | "full") => Promise<WindowsSnapshot | null>;
      showMainWindow?: () => Promise<void>;
      getActiveSurface?: () => Promise<"main">;
      forwardWebviewClick?: (payload: {
        webContentsId: number;
        x: number;
        y: number;
        button?: "left" | "right" | "middle";
      }) => Promise<boolean>;
      readGuestRender?: (id: number, kind: "health" | "paint" | "observe" | "unobserve", key?: string) => Promise<unknown>;
      learning?: (action:import("./lib/learningClient").LearningAction, host?:string) =>
        Promise<import("./lib/learningClient").LearningStatus | null>;
      setLearningPrivacy?: (enabled:boolean) => Promise<boolean>;
      saveAnswerEdit?: (input:{host:string;ts:number;prompt:string;chosen:string;rejected:string;confirmed:true}) => Promise<boolean>;
      ranking?: (action:"status"|"train"|"discard") => Promise<import("./lib/rankingClient").RankSummary|null>;
      rankPermit?: (ts:number) => Promise<boolean>;
      offerRanking?: (input:import("./lib/rankingClient").RankSubmission) => Promise<boolean>;
      knowledge?: (action:string,payload?:unknown) => Promise<unknown>;
      deferLearning?: () => Promise<boolean>;
      offerArticle?: (input:import("./lib/learningClient").ArticleCandidate) => Promise<boolean>;
      resetLearning?: () => Promise<boolean>;
      setRenderSession?: (enabled: boolean) => Promise<string | null>;
      getPreloadCapacity?: () => Promise<1 | 2 | 3 | 4 | 5 | 6>;
      setWebviewPriority?: (payload: {
        unthrottledIds: number[];
        backgroundIds: number[];
      }) => Promise<boolean>;
      quitApp?: () => Promise<void>;
      onAssistSnapshot?: (callback: (patch: AssistSnapshotPatch) => void) => () => void;
      onFocusHome?: (callback: () => void) => () => void;
      onGuestShortcut?: (callback: (payload: GuestShortcutPayload) => void) => () => void;
      onGuestHttpError?: (callback: (payload: GuestHttpErrorPayload) => void) => () => void;
      clearAssistSnapshotMemory?: () => Promise<void>;
      reportEmbedBrowse?: (payload: { url: string; title?: string }) => Promise<boolean>;
      preconnectUrls?: (urls: string[]) => Promise<{ ok: boolean; count: number }>;
      prewarmUrls?: (urls: string[]) => Promise<{
        ok: boolean;
        results: Record<string, { ok: boolean; status: number; ms: number; cached?: boolean }>;
      }>;
      setWebProxy?: (payload: {
        enabled: boolean;
        proxyRules: string;
        bypassRules?: string;
      }) => Promise<{ ok: boolean; mode?: string; error?: string }>;
      burstForegroundCapture?: () => Promise<WindowsSnapshot | null>;
      getAssistSnapshotCache?: () => Promise<AssistSnapshotPatch | null>;
      crawlSearch?: (query: string, limit?: number) => Promise<
        Array<{
          url: string;
          title: string;
          snippet: string;
          host: string;
          score: number;
          fetchedAt: number;
        }>
      >;
      crawlStart?: (
        seeds: string[],
        limits?: {
          maxPages?: number;
          maxDepth?: number;
          maxHosts?: number;
          crossHost?: boolean;
        }
      ) => Promise<{ ok: boolean; error?: string }>;
      crawlStop?: () => Promise<{ ok: boolean }>;
      crawlStatus?: () => Promise<Record<string, unknown>>;
      startForegroundCollect?: () => Promise<boolean>;
      openExternal?: (url: string) => Promise<boolean>;
    };
  }
}

declare global {
  namespace JSX {
    interface IntrinsicElements {
      webview: React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement> & {
          src?: string;
          allowpopups?: boolean;
          partition?: string;
        },
        HTMLElement
      >;
    }
  }
}

export {};
