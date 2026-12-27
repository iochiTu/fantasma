import { LEGAL_DETAILS, LEGAL_DOCUMENTS, LEGAL_SECTIONS, legalBlocks, type LegalDocument } from "@fantasmai/contracts";
import { LOCALE_NAMES, SUPPORTED_LOCALES, formatDate, textDirection, type I18n, type Locale } from "@fantasmai/i18n";

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Plain text with the contact address made a mailto link, and web addresses links. */
function inline(text: string): string {
    return escape(text).replaceAll(escape(LEGAL_DETAILS.email), `<a href="mailto:${escape(LEGAL_DETAILS.email)}">${escape(LEGAL_DETAILS.email)}</a>`)
        .replace(/https:\/\/[\w./-]+\w/g, (url) => `<a href="${url}" rel="noopener noreferrer">${url}</a>`);
}

/**
 * The privacy policy or terms as a standalone HTML page, in the request's language (?locale= picks one).
 * These are the public URLs for the store listings and the web; the apps show the same text natively.
 */
export function renderLegalPage(document: LegalDocument, locale: Locale, i18n: I18n): string {
    const t = (key: string) => i18n.t(`legal:${key}` as never, { ...LEGAL_DETAILS, date: formatDate(locale, `${LEGAL_DETAILS.updated}T12:00:00Z`, { dateStyle: "long" }) }) as string;
    const sections = LEGAL_SECTIONS[document].map((key) => {
        const blocks = legalBlocks(t(`${document}.sections.${key}.body`)).map((block) => block.kind === "list"
            ? `<ul>${block.items.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`
            : `<p>${inline(block.text)}</p>`).join("\n");
        return `<section id="${key}"><h2>${escape(t(`${document}.sections.${key}.title`))}</h2>\n${blocks}</section>`;
    }).join("\n");
    const other = LEGAL_DOCUMENTS.find((name) => name !== document)!;
    const languages = SUPPORTED_LOCALES.map((tag) => tag === locale
        ? `<strong>${escape(LOCALE_NAMES[tag])}</strong>`
        : `<a href="?locale=${tag}" hreflang="${tag}" lang="${tag}">${escape(LOCALE_NAMES[tag])}</a>`).join(" · ");
    return `<!DOCTYPE html>
<html lang="${locale}" dir="${textDirection(locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(t(`${document}.title`))} · Fantasmai</title>
<style>
:root { color-scheme: light dark; --muted: #78716c; --accent: #4f46e5; }
@media (prefers-color-scheme: dark) { :root { --muted: #a8a29e; --accent: #818cf8; } }
body { font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "Noto Sans SC", sans-serif; max-width: 44rem; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
h1 { font-size: 1.9rem; line-height: 1.2; margin: 0 0 .25rem; }
h2 { font-size: 1.15rem; margin: 2rem 0 .5rem; }
nav, .meta { color: var(--muted); font-size: .9rem; }
nav { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .5rem; margin-bottom: 2rem; }
a { color: var(--accent); }
ul { padding-inline-start: 1.25rem; }
li { margin: .25rem 0; }
</style>
</head>
<body>
<nav><span>Fantasmai</span><span>${languages}</span></nav>
<h1>${escape(t(`${document}.title`))}</h1>
<p class="meta">${escape(t("updated"))}</p>
<p>${inline(t(`${document}.intro`))}</p>
${sections}
<p class="meta"><a href="./${other}?locale=${locale}">${escape(t(`${other}.title`))}</a></p>
</body>
</html>
`;
}
