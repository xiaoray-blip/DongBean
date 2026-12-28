import { readIdentity, type Identity } from "../lib/identity";
import {
  createMinimalEnvironment, createChipResearchEnvironment,
  createFreeCreativeEnvironment, createEntertainmentEnvironment, listLayoutComponentIds,
  type EnvironmentSpec, type AdoptedPersonalRule, type LayoutNode, type PositiveLoopTrial
} from "./protocol";

const rulesKey = "dongbean_platform_adopted_rules_v1";
const spacesKey = "dongbean_platform_saved_envs_v1";
const appearanceKey = "dongbean_platform_companion_v1";

export type Appearance = {
  alias?: string;
  autoAdaptLook?: boolean;
  hidden?: boolean;
  identity?: Identity;
};

function read(key: string) {
  try { return JSON.parse(localStorage.getItem(key) || "null"); }
  catch { return null; }
}

export function loadAppearance(): Appearance {
  const value = read(appearanceKey);
  return {
    alias: typeof value?.alias === "string" ? value.alias.slice(0, 32) : undefined,
    autoAdaptLook: value?.autoAdaptLook !== false,
    hidden: typeof value?.hidden === "boolean" ? value.hidden : undefined,
    identity: value?.identity ? readIdentity(value.identity) : undefined
  };
}

export function saveAppearance(value: Appearance) {
  localStorage.setItem(appearanceKey, JSON.stringify(value));
}

export function presentIdentity(base: Identity, adapt: boolean, quiet: boolean, env: EnvironmentSpec) {
  if (!adapt) return base;
  const kinds = listLayoutComponentIds(env.layout).map(id => env.components[id]?.kind);
  if (quiet || kinds.includes("media-game"))
    return readIdentity({ ...base, coat: "hood", pin: "star", motion: base.motion === "off" ? "off" : "calm" });
  if (kinds.includes("creative-canvas"))
    return readIdentity({ ...base, coat: "scarf", pin: "bloom", color: "peach" });
  if (kinds.includes("paper-reader") || kinds.includes("code-workbench"))
    return readIdentity({ ...base, coat: "classic", pin: "leaf", color: "mint" });
  if (kinds.includes("web-isolated"))
    return readIdentity({ ...base, coat: "cape", pin: "star", color: "sea" });
  return base;
}

export function loadRules(): AdoptedPersonalRule[] {
  const value = read(rulesKey);
  return Array.isArray(value) ? value.filter(r => r && typeof r.id === "string" && r.scopeKey) : [];
}

export function defaultSpaces(): EnvironmentSpec[] {
  return [createMinimalEnvironment(),
    createChipResearchEnvironment(), createFreeCreativeEnvironment(), createEntertainmentEnvironment()];
}

export function loadSpaces(): EnvironmentSpec[] {
  const value = read(spacesKey);
  const seeds = defaultSpaces();
  const seen = new Set<string>();
  const result: EnvironmentSpec[] = [];
  // Older profiles stored copies of the built-ins alongside the user's own spaces.
  for (const item of Array.isArray(value) ? value : []) {
    if (!item || typeof item.id !== "string" || seen.has(item.id)) continue;
    // The retired built-in must never reopen a feed. Preserve custom layouts
    // as reference cards that require an explicit click to follow a saved URL.
    if (item.id === "env-immersive-swipe") {
      if (item.revision === 1) continue;
      item.name = "参考资料";
      item.description = "工作区内的参考资料";
    }
    if (seeds.some(s => s.id === item.id) && item.revision === 1) continue;
    try {
      const ids = listLayoutComponentIds(item.layout);
      if (!ids.length || !ids.every(id => item.components[id]?.id === id)) continue;
      seen.add(item.id);
      result.push(item);
    } catch { /* Skip this entry without losing other valid spaces. */ }
  }
  return [...result, ...seeds.filter(s => !seen.has(s.id))];
}

export function persistChoice(rules: AdoptedPersonalRule[], spaces?: EnvironmentSpec[]) {
  if (!spaces) {
    localStorage.setItem(rulesKey, JSON.stringify(rules));
    return;
  }
  const existing = localStorage.getItem(spacesKey);
  const builtins = defaultSpaces().map(s => s.id);
  const personal = spaces.filter(s => !builtins.includes(s.id) || s.revision > 1);
  localStorage.setItem(spacesKey, JSON.stringify(personal));
  try {
    localStorage.setItem(rulesKey, JSON.stringify(rules));
  } catch (error) {
    if (existing === null) localStorage.removeItem(spacesKey);
    else localStorage.setItem(spacesKey, existing);
    throw error;
  }
}

export function spaceForTrial(env: EnvironmentSpec, trial: PositiveLoopTrial): EnvironmentSpec {
  if (trial.selectedScopeKey === "personal-library") {
    const tool = env.components[trial.targetSlotComponentId || ""];
    if (tool?.kind !== "dynamic-applet") throw new Error("工具已移出工作区");
    return {
      id: "library-" + tool.id, name: tool.title, description: "个人软件库 · 单独打开此工具",
      tone: env.tone, revision: 1, muscleMemoryLocked: true,
      layout: { type: "single", id: "slot-" + tool.id, componentId: tool.id },
      components: { [tool.id]: structuredClone(tool) }, bindings: [], updatedAt: Date.now()
    };
  }
  // Never persist a replaced pane, an unused template or a previous local file.
  const ids = new Set(listLayoutComponentIds(env.layout));
  const components = Object.fromEntries(Object.entries(env.components).filter(([id]) => ids.has(id)));
  const id = env.id.startsWith("proposal-") || env.id.startsWith("saved-")
    ? env.id : "saved-" + Date.now();
  const first = components[trial.targetSlotComponentId || ""];
  const name = env.layout.type === "single" && first ? first.title : env.name;
  return { ...env, id, name, components, muscleMemoryLocked: true, updatedAt: Date.now() };
}

export function firstVisible(node: LayoutNode): string {
  if (node.type === "single") return node.componentId;
  if (node.type === "split") return firstVisible(node.first);
  if (node.type === "swipe") return node.itemIds[node.activeIndex] || node.itemIds[0] || "";
  return node.cards[0]?.componentId || "";
}
