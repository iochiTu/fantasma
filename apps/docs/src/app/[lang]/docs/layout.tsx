import { source } from '@/lib/source';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { baseOptions } from '@/lib/layout.shared';
import { i18n, isDocsLanguage } from '@/lib/i18n';

export default async function Layout({ params, children }: LayoutProps<'/[lang]/docs'>) {
  const { lang } = await params;
  const language = isDocsLanguage(lang) ? lang : i18n.defaultLanguage;
  return (
    <DocsLayout {...baseOptions(language)} tree={source.getPageTree(language)}>
      {children}
    </DocsLayout>
  );
}
