import { Provider } from '@/components/provider';
import { i18n, isDocsLanguage } from '@/lib/i18n';
import { siteText, translations } from '@/lib/translations';
import { i18nProvider } from 'fumadocs-ui/i18n';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import '../global.css';

export default async function Layout({ params, children }: LayoutProps<'/[lang]'>) {
  const { lang } = await params;
  if (!isDocsLanguage(lang)) notFound();

  return (
    <html lang={lang} suppressHydrationWarning>
      <body className="flex flex-col min-h-screen">
        <Provider i18n={i18nProvider(translations, lang)}>{children}</Provider>
      </body>
    </html>
  );
}

export async function generateMetadata({ params }: LayoutProps<'/[lang]'>): Promise<Metadata> {
  const { lang } = await params;
  const text = siteText[isDocsLanguage(lang) ? lang : i18n.defaultLanguage];
  return {
    title: { default: text.title, template: `%s · ${text.title}` },
    description: text.description,
    icons: { icon: '/logo.svg' },
  };
}

export function generateStaticParams() {
  return i18n.languages.map((lang) => ({ lang }));
}
