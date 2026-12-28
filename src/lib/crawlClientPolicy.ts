/**
 * 客户端实时爬虫开关（与 UserState.realtimeCrawlerPrefs.enabled 同步）。
 * 所有会触发服务端爬取/主题爬取的路径须先检查此处，避免「用户已关闭仍偷偷爬」。
 */

let session: AbortController | null = null;

export function realtimeCrawlSignal(): AbortSignal | undefined {
  return session?.signal;
}

export function setRealtimeCrawlerClientEnabled(enabled: boolean): void {
  if (enabled) session ??= new AbortController();
  else {
    // Abort listeners must observe the disabled state even during synchronous cleanup.
    const previous = session;
    session = null;
    previous?.abort();
  }
}

export function isRealtimeCrawlerClientEnabled(): boolean {
  return session !== null;
}
