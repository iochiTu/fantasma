import { source } from '@/lib/source';
import { i18n } from '@/lib/i18n';
import { createDocsSearchTokenizer } from '@/lib/search-tokenizer';
import { createFromSource } from 'fumadocs-core/search/server';

export const revalidate = false;

export const { staticGET: GET } = createFromSource(source, {
  localeMap: Object.fromEntries(
    i18n.languages.map((language) => [language, { components: { tokenizer: createDocsSearchTokenizer(language) } }]),
  ),
});
