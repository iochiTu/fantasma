import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { baseOptions } from '@/lib/layout.shared';
import { i18n, isDocsLanguage } from '@/lib/i18n';

export default async function Layout({ params, children }: LayoutProps<'/[lang]'>) {
  const { lang } = await params;
  return <HomeLayout {...baseOptions(isDocsLanguage(lang) ? lang : i18n.defaultLanguage)}>{children}</HomeLayout>;
}
