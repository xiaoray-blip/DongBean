import { clearBrowseHistory } from "../../lib/browseHistory";
import { clearRecentShownHosts, resetBrowseSitePool } from "../../lib/homeBrowseSitePool";
import { resetLocalSmallModel } from "../../lib/localSmallModel";
import { resetInterestDiscovery } from "../../lib/realtimeCrawler";

export function clearResourceData() {
  resetInterestDiscovery();
  resetLocalSmallModel();
  clearRecentShownHosts();
  clearBrowseHistory();
  resetBrowseSitePool();
  // Older versions stored these records separately from the workspace.
  for (const key of [
    "playmate-browse-site-perf-v1", "dongbean-assistant-threads-v1", "dongbean-assistant-active-thread-v1",
    "playmate-assistant-prefs-v1", "playmate-harness-plugins-v1"
  ]) localStorage.removeItem(key);
}
