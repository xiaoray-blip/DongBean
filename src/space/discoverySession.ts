import {isRealtimeCrawlerClientEnabled, realtimeCrawlSignal, setRealtimeCrawlerClientEnabled} from "../lib/crawlClientPolicy";
import {profileAccess, subscribeProfileAccess, type ProfileAccess} from "../lib/profileAccess";

// A local opt-in is valid only for this profile and revision. Re-enabling a
// global setting does not revive a previous visit's permissions.
export function discoveryScope(profile: ProfileAccess) {
  return [profile.profileEpoch, profile.privacyRevision, profile.privacyMode,
    profile.crawlerRevision, profile.proxyRevision, profile.webProxyPrefs.enabled, profile.online].join(":");
}

export function currentScope(profile: ProfileAccess) {
  return !profile.privacyMode && discoveryScope(profileAccess()) === discoveryScope(profile);
}

type Operation<Result> = {
  profile: ProfileAccess;
  once?: boolean;
  confirmProxy: () => Promise<boolean>;
  discover: (key:string) => Promise<Result>;
  leave: (key:string) => Promise<unknown>;
};

// Subscribe before the delay, not after the bridge acknowledges the proxy.
// Cancellation owns a unique lease and invalidates both sides of every await.
export function startDiscovery<Result>(
  {profile, once, confirmProxy, discover, leave}:Operation<Result>,
  publish:(value:Result) => void,
  finish:(reason:"done"|"stopped"|"offline"|"error") => void
) {
  const key = crypto.randomUUID();
  let closed = false;
  let submitted = false;
  let ownPolicy = false;
  let signal:AbortSignal | undefined;
  let timer:number | undefined;
  let unsubscribe: (() => void) | undefined;

  function stop() {
    if (closed) return;
    closed = true;
    window.clearTimeout(timer);
    unsubscribe?.();
    document.removeEventListener("visibilitychange", visibility);
    signal?.removeEventListener("abort", stop);
    if (submitted) void leave(key).catch(() => {});
    if (ownPolicy && signal === realtimeCrawlSignal()) setRealtimeCrawlerClientEnabled(false);
    finish("stopped");
  }

  function visibility() { if (document.hidden) stop(); }
  function allowed() {
    if (closed || document.hidden || (!profile.online && !(once && !profile.webProxyPrefs.enabled)) || !currentScope(profile) || signal?.aborted) {
      stop();
      return false;
    }
    return true;
  }
  async function run() {
    try {
      if (!allowed()) return;
      const confirmed = await confirmProxy();
      if (!allowed()) return;
      if (!confirmed) return finish("offline");
      if (!isRealtimeCrawlerClientEnabled()) {
        setRealtimeCrawlerClientEnabled(true);
        ownPolicy = true;
      }
      signal = realtimeCrawlSignal();
      if (!signal || signal.aborted) return stop();
      signal.addEventListener("abort", stop, {once:true});
      submitted = true;
      const result = await discover(key);
      if (!allowed()) return;
      publish(result);
      finish("done");
    } catch {
      if (allowed()) finish("error");
    }
  }

  if (!allowed()) return stop;
  document.addEventListener("visibilitychange", visibility);
  unsubscribe = subscribeProfileAccess(profile, stop);
  if (closed) unsubscribe();
  else timer = window.setTimeout(() => void run(), 350);
  return stop;
}
