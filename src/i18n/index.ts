/**
 * Lightweight settings-surface i18n.
 *
 * Obsidian restarts when its UI language changes, so the language is read once
 * via the official `getLanguage()` API — no reactive signal, no i18next.
 * Every string lives next to its translation ({ en, ko }) in a per-surface
 * module under ./strings; missing translations fall back to English.
 *
 * Usage:
 *   t('sync.connect.name')
 *   t('danger.resetResult', { count: 3 })   // "{count}" placeholder
 *
 * Scope: settings UI (Phase 1) plus the first-run surfaces (./strings/firstRun).
 * Other notices/modals outside settings and the timeline UI are Phase 2.
 */

import { getLanguage } from 'obsidian';
import { settingTabStrings } from './strings/settingTab';
import { authStrings } from './strings/auth';
import { syncTabStrings } from './strings/syncTab';
import { crossPostStrings } from './strings/crossPost';
import { dangerZoneStrings } from './strings/dangerZone';
import { newsletterStrings } from './strings/newsletter';
import { reviewStrings } from './strings/review';
import { releaseNotesStrings } from './strings/releaseNotes';
import { collectionStrings } from './strings/collections';
import { transcriptLanguageStrings } from './strings/transcriptLanguages';
import { byokStrings } from './strings/byok';
import { composedSyncStrings } from './strings/composedSync';
import { myPostsStrings } from './strings/myPosts';
import { firstRunStrings } from './strings/firstRun';

/** One translatable string. `ja` can be added later without touching callers. */
export interface LocaleText {
  en: string;
  ko?: string;
}

/** A docs.social-archive.org locale. */
export type DocsLocale = 'en' | 'ko' | 'ja';

const strings = {
  ...settingTabStrings,
  ...authStrings,
  ...syncTabStrings,
  ...crossPostStrings,
  ...dangerZoneStrings,
  ...newsletterStrings,
  ...reviewStrings,
  ...releaseNotesStrings,
  ...collectionStrings,
  ...transcriptLanguageStrings,
  ...byokStrings,
  ...composedSyncStrings,
  ...myPostsStrings,
  ...firstRunStrings,
} satisfies Record<string, LocaleText>;

export type TranslationKey = keyof typeof strings;

let cachedLang: string | null = null;

/** Obsidian's UI language code ('en', 'ko', 'ja', …), read once. */
export function currentLang(): string {
  if (cachedLang === null) {
    try {
      // Guarded: the test mock/older Obsidian may not provide getLanguage.
      cachedLang = typeof getLanguage === 'function' ? getLanguage().toLowerCase() : 'en';
    } catch {
      cachedLang = 'en';
    }
  }
  return cachedLang;
}

/** Test seam: force a language (pass null to re-detect). */
export function __setLanguageForTests(lang: string | null): void {
  cachedLang = lang;
}

/** Obsidian's UI language as a docs locale (the docs exist in en, ko and ja). */
export function currentLocale(): DocsLocale {
  const lang = currentLang();
  return lang.startsWith('ko') ? 'ko' : lang.startsWith('ja') ? 'ja' : 'en';
}

/**
 * Translate a key, with optional `{name}` placeholder interpolation.
 * Unknown placeholders are left verbatim.
 */
export function t(key: TranslationKey, vars?: Record<string, string | number>): string {
  const entry: LocaleText = strings[key];
  const text = currentLang().startsWith('ko') && entry.ko !== undefined ? entry.ko : entry.en;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match
  );
}
