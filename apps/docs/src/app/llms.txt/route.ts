import { source } from '@/lib/source';
import { i18n } from '@/lib/i18n';
import { siteText } from '@/lib/translations';
import { getPageMarkdownUrl } from '@/lib/source';

export const revalidate = false;

/** An index of every page in every language, each linking to its Markdown. */
export async function GET() {
  const sections = source.getLanguages().map(({ language, pages }) => {
    const text = siteText[language as keyof typeof siteText] ?? siteText[i18n.defaultLanguage];
    const lines = pages.map((page) => `- [${page.data.title}](${getPageMarkdownUrl(page).url})${page.data.description ? `: ${page.data.description}` : ''}`);
    return [`## ${text.title} (${language})`, '', ...lines].join('\n');
  });
  return new Response([`# ${siteText.en.title}`, '', siteText.en.description, '', ...sections].join('\n\n'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
