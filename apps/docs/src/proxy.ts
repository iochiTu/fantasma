import { createI18nMiddleware } from 'fumadocs-core/i18n/middleware';
import { i18n } from '@/lib/i18n';

// Sends paths without a language (/, /docs/…) to the reader's language, from the browser's Accept-Language.
export default createI18nMiddleware(i18n);

export const config = {
  // Everything except API routes, Next.js assets, files with an extension and the llms routes.
  matcher: ['/((?!api|_next/static|_next/image|llms|.*\\..*).*)'],
};
