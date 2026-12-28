/**
 * Ensure every assist feature row has a safe https link for the card UI.
 */

import type { AssistFeatureItem } from "./assistFeaturePrefs";
import { cleanTitleForQuery } from "./searchDirectLink";
import { isEnglishLocale } from "./appLocale";
import {
  momentByCatalogId,
  linkLabelOpen,
  linkLabelOpenWeb,
  linkLabelSearch,
  linkLabelSearchLearn
} from "./regionBundle";
import { safeHttpsUrl } from "./safeUrl";
import { bingSearchUrl } from "./searchUrls";

const TEMPERAMENT_LINK_TAGS = new Set(["气质向", "Temperament"]);

function isTemperamentLinkLabel(label: string | undefined): boolean {
  return Boolean(label && TEMPERAMENT_LINK_TAGS.has(label));
}

export function resolveAssistFeatureHref(
  item: Pick<AssistFeatureItem, "title" | "href" | "catalogId" | "linkLabel">
): { href: string; linkLabel: string } {
  const existing = safeHttpsUrl(item.href);
  if (existing) {
    return { href: existing, linkLabel: item.linkLabel || linkLabelOpen() };
  }

  if (item.catalogId) {
    const moment = momentByCatalogId(item.catalogId);
    const ext = safeHttpsUrl(moment?.externalUrl);
    if (ext) {
      return {
        href: ext,
        linkLabel: isTemperamentLinkLabel(item.linkLabel)
          ? linkLabelOpenWeb()
          : item.linkLabel || linkLabelOpen()
      };
    }
  }

  const query = cleanTitleForQuery(item.title) || item.title.trim();
  const q = query.length >= 2 ? query : isEnglishLocale() ? "tools tutorial" : "相关工具 教程";
  const searchHref = bingSearchUrl(q);
  const label =
    item.linkLabel && !isTemperamentLinkLabel(item.linkLabel)
      ? item.linkLabel
      : item.catalogId
        ? linkLabelSearchLearn()
        : linkLabelSearch();

  return { href: searchHref, linkLabel: label };
}

export function withAssistFeatureHref(item: AssistFeatureItem): AssistFeatureItem {
  const { href, linkLabel } = resolveAssistFeatureHref(item);
  return { ...item, href, linkLabel };
}

export function ensureAssistPoolLinks(items: AssistFeatureItem[]): AssistFeatureItem[] {
  return items.map(withAssistFeatureHref);
}
