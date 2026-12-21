import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { ArrowUpRight } from 'lucide-react';
import { appName, appUrl } from './shared';
import { siteText } from './translations';
import type { DocsLanguage } from './i18n';

export function baseOptions(lang: DocsLanguage): BaseLayoutProps {
  const text = siteText[lang];
  return {
    nav: {
      url: `/${lang}`,
      title: (
        <span className="inline-flex items-center gap-2 font-semibold">
          <img src="/logo.svg" alt="" className="h-6 w-6 dark:invert" />
          <span>{appName}</span>
        </span>
      ),
    },
    links: [
      { text: text.docs, url: `/${lang}/docs`, on: 'nav' },
      ...(appUrl
        ? [{
            text: (
              <span className="inline-flex items-center gap-1.5">
                <span>{text.openApp}</span>
                <ArrowUpRight className="size-4" />
              </span>
            ),
            url: appUrl,
            external: true,
            on: 'nav' as const,
          }]
        : []),
    ],
  };
}
