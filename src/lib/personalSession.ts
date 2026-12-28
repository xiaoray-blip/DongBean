import { clearAgentMemory, flushMemoryStorage, startMemoryStorage, suspendMemoryStorage } from "./agentMemory";
import { flushCandidateStorage, startCandidateStorage } from "./interestDiscovery";
import { realtimeCrawlSignal, setRealtimeCrawlerClientEnabled } from "./crawlClientPolicy";
import { erasePersonalStore, recoverPersonalStore } from "./personalStore";
import { clearSwipeSamples } from "./swipePerformance";
import { openExposureLog, flushExposures } from "./exposureLog";
import { stopRenderQuality } from "./renderQuality";

let memory: AbortController | undefined;

export function pausePersonalMemory() {
  memory?.abort();
  memory = undefined;
  suspendMemoryStorage();
}

export function suspendPersonalSession() {
  pausePersonalMemory();
  setRealtimeCrawlerClientEnabled(false);
  stopRenderQuality();
}

export async function resumePersonalMemory() {
  pausePersonalMemory();
  const controller = new AbortController();
  memory = controller;
  await recoverPersonalStore();
  if (controller.signal.aborted) return false;
  openExposureLog(controller.signal);
  await startMemoryStorage(controller.signal);
  return !controller.signal.aborted;
}

export async function restoreCandidatePool() {
  const signal = realtimeCrawlSignal();
  if (!signal) return;
  await recoverPersonalStore();
  if (!signal.aborted) await startCandidateStorage(signal);
}

export function flushPersonalData() {
  if (memory && !memory.signal.aborted) {
    void flushMemoryStorage().catch(() => {});
    void flushExposures().catch(() => {});
  }
  if (realtimeCrawlSignal()) void flushCandidateStorage().catch(() => {});
}

export function clearPersonalData() {
  suspendPersonalSession();
  clearSwipeSamples();
  clearAgentMemory();
  return erasePersonalStore();
}
