import { readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

/**
 * `<UI k="canvasToolbar.upload" />` in a page becomes the label the app shows for that key, in the page's
 * language, read from the app's own locale files (`packages/i18n/locales/<lang>/<namespace>.json`) when the
 * docs are built. Keys are in the `workbench` namespace unless they name another (`common:actions.delete`).
 * Placeholders take attributes: `<UI k="nodeReferences.labels.image" number="1" />`. `plain` leaves the
 * label unbolded. A key that no longer exists fails the build, so a renamed button can't go stale here.
 * Links to `/docs/…` get the page's language in front (`/es/docs/…`), so every translation links the same way.
 */
const marker = `${sep}content${sep}tutorial${sep}`;
const cache = new Map();

function readNamespace(localesDir, lang, namespace) {
  const file = join(localesDir, lang, `${namespace}.json`);
  if (!cache.has(file)) cache.set(file, JSON.parse(readFileSync(file, 'utf8')));
  return cache.get(file);
}

/** The label for `key` (`namespace:path.to.key`, namespace `workbench` by default) in `lang`. */
export function resolveUiLabel(localesDir, lang, key, params = {}) {
  const [namespace, path] = key.includes(':') ? key.split(':', 2) : ['workbench', key];
  let value = readNamespace(localesDir, lang, namespace);
  for (const part of path.split('.')) value = value?.[part];
  if (typeof value !== 'string') throw new Error(`Unknown UI label "${key}" for ${lang}`);
  const label = value.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (name in params ? String(params[name]) : match));
  if (/\{\{/.test(label)) throw new Error(`UI label "${key}" needs attributes for its placeholders: ${value}`);
  return label;
}

function pageLocation(path) {
  const index = path.lastIndexOf(marker);
  if (index < 0) return null;
  const appRoot = path.slice(0, index);
  const lang = path.slice(index + marker.length).split(sep)[0];
  return { lang, localesDir: join(appRoot, '..', '..', 'packages', 'i18n', 'locales') };
}

/** `/docs/…` links (Markdown links, and `href` on components such as Card) stay in the page's language. */
function localizeHref(href, lang) {
  return typeof href === 'string' && (href === '/docs' || href.startsWith('/docs/') || href.startsWith('/docs#')) ? `/${lang}${href}` : href;
}

function replaceLabels(node, location, path) {
  if (node.type === 'link') node.url = localizeHref(node.url, location.lang);
  if ((node.type === 'mdxJsxTextElement' || node.type === 'mdxJsxFlowElement') && node.name !== 'UI') {
    for (const attribute of node.attributes ?? []) {
      if (attribute.type === 'mdxJsxAttribute' && attribute.name === 'href') attribute.value = localizeHref(attribute.value, location.lang);
    }
  }
  if (!Array.isArray(node.children)) return;
  node.children = node.children.map((child) => {
    if ((child.type === 'mdxJsxTextElement' || child.type === 'mdxJsxFlowElement') && child.name === 'UI') {
      const attributes = Object.fromEntries(child.attributes.filter((item) => item.type === 'mdxJsxAttribute').map((item) => [item.name, item.value ?? true]));
      const { k, plain, ...params } = attributes;
      if (typeof k !== 'string') throw new Error(`<UI> without a k attribute in ${path}`);
      let label;
      try {
        label = resolveUiLabel(location.localesDir, location.lang, k, params);
      } catch (error) {
        throw new Error(`${error.message} (in ${path})`);
      }
      const text = { type: 'text', value: label };
      const inline = plain ? text : { type: 'strong', children: [text] };
      return child.type === 'mdxJsxFlowElement' ? { type: 'paragraph', children: [inline] } : inline;
    }
    replaceLabels(child, location, path);
    return child;
  });
}

export function remarkUiLabels() {
  return (tree, file) => {
    const path = file.path ?? file.history?.[0];
    const location = path ? pageLocation(path) : null;
    if (!location) return;
    replaceLabels(tree, location, path);
  };
}
