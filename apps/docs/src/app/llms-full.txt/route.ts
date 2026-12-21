import { getLLMText, source } from '@/lib/source';
import { i18n } from '@/lib/i18n';

export const revalidate = false;

/** Every page in full, in English (the source language); other languages are at /llms.mdx/<lang>/docs/…. */
export async function GET() {
  const pages = await Promise.all(source.getPages(i18n.defaultLanguage).map(getLLMText));
  return new Response(pages.join('\n\n'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
