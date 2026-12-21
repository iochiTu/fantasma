import { defineI18n } from 'fumadocs-core/i18n';
import { docsLanguages } from '../../locales.mjs';

/**
 * The docs use the app's locales (`packages/i18n`). Each language's pages live in
 * `content/tutorial/<lang>/`, with the same file names in every language.
 */
export const i18n = defineI18n({
  defaultLanguage: 'en',
  languages: [...docsLanguages],
  parser: 'dir',
  hideLocale: 'never',
});

export type DocsLanguage = (typeof docsLanguages)[number];

export function isDocsLanguage(value: string): value is DocsLanguage {
  return (docsLanguages as readonly string[]).includes(value);
}
