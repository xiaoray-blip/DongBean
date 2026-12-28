import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Module basename → English add-on file under src/lib/ (Chinese paths unchanged). */
const EN_LIB_ALIASES: Record<string, string> = {
  homeBrowseSitePoolData: "homeBrowseSitePoolData.en.ts",
  homeBrowseThemes: "homeBrowseThemes.en.ts",
  catalog: "catalog.en.ts",
  onboarding: "onboarding.en.ts"
};

/**
 * Vite plugin: when VITE_APP_LOCALE=en-US, resolve ./foo imports to ./foo.en.ts
 * for whitelisted lib modules only. Default build is untouched.
 */
export function englishRegionPlugin(enabled: boolean): Plugin {
  return {
    name: "dongbean-english-region",
    enforce: "pre",
    resolveId(source, importer) {
      if (!enabled || !importer) return null;
      if (!source.startsWith(".")) return null;
      // Localized modules re-export shared helpers from the original module.
      const importerFile = path.basename(importer.split("?")[0]!);
      if (importerFile.endsWith(".en.ts") || importerFile === "regionBundle.ts") return null;
      const importerDir = path.dirname(importer);
      const resolved = path.normalize(path.resolve(importerDir, source));
      const base = path.basename(resolved).replace(/\.(tsx?|jsx?)$/, "");
      const enFile = EN_LIB_ALIASES[base];
      if (!enFile || path.dirname(resolved) !== path.resolve(__dirname, "src/lib")) return null;
      // Only swap when the unresolved target matches the Chinese module name
      if (!resolved.endsWith(base) && !resolved.endsWith(`${base}.ts`) && !resolved.endsWith(`${base}.tsx`)) {
        return null;
      }
      return path.resolve(__dirname, "src/lib", enFile);
    }
  };
}
