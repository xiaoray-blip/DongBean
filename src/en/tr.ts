/**
 * English UI string helper (add-on). Chinese literals in components stay the default;
 * pass the same text as `zh` so the zh-CN build is unchanged.
 */
import { isEnglishLocale } from "../lib/appLocale";

export function tr(zh: string, en: string): string {
  return isEnglishLocale() ? en : zh;
}
