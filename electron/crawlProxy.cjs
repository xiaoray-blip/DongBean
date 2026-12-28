function normalizeProxyConfig(payload) {
  const enabled = Boolean(payload?.enabled);
  const proxyRules = typeof payload?.proxyRules === "string" ? payload.proxyRules.trim() : "";
  const bypassRules =
    typeof payload?.bypassRules === "string" && payload.bypassRules.trim()
      ? payload.bypassRules.trim()
      : "<local>";
  if (!enabled) {
    // 未启用应用内自定义代理时遵循操作系统代理设置（避免绕过系统 Clash/TUN 导致握手超时）
    return { mode: "system" };
  }
  if (!proxyRules) return { error: "empty_proxy_rules" };
  if (!/^(https?|socks4|socks5):\/\//i.test(proxyRules) && !/^[^:\s]+:\d+/.test(proxyRules)) {
    return { error: "invalid_proxy_rules" };
  }
  return { mode: "fixed_servers", proxyRules, proxyBypassRules: bypassRules };
}

// A failed or pending browser proxy change must not resume background traffic.
module.exports = function createProxyController(getSessions, pauseCrawlers) {
  pauseCrawlers(true);
  let confirmed;
  let sequence = 0;
  let pending = Promise.resolve();

  async function update(config) {
    if (config.error) return { ok: false, error: config.error };
    const key = JSON.stringify(config);
    if (key !== confirmed) {
      confirmed = undefined;
      const sessions = getSessions();
      const results = await Promise.allSettled(sessions.map(async s => s.setProxy(config)));
      if (!sessions.length || results.some(r => r.status !== "fulfilled")) {
        return { ok: false, error: "set_proxy_failed" };
      }
      await Promise.allSettled(sessions.map(async s => s.closeAllConnections?.()));
      confirmed = key;
    }
    return { ok: true, mode: config.mode };
  }

  return payload => {
    const call = ++sequence;
    const config = normalizeProxyConfig(payload);
    if (config.mode !== "system") pauseCrawlers(true);
    pending = pending.then(async () => {
      const result = await update(config);
      if (call === sequence && result.ok && result.mode === "system") pauseCrawlers(false);
      return result;
    }).catch(() => ({ ok: false, error: "set_proxy_failed" }));
    return pending;
  };
};
