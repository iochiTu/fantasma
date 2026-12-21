export const appName = 'Fantasmai';
export const docsRoute = '/docs';
export const docsContentRoute = '/llms.mdx';

/** The Fantasmai web app, linked from the docs header when set at build time. */
export const appUrl = process.env.NEXT_PUBLIC_FANTASMAI_APP_URL?.replace(/\/+$/, '') || undefined;
