// Keeps the translated tutorial in step with English and with the app: every page exists in every language,
// names the same app labels, links to pages and headings that exist, and shows the same code.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { docsLanguages } from '../locales.mjs';
import { resolveUiLabel } from '../remark-ui-labels.mjs';

const appRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const contentDir = join(appRoot, 'content', 'tutorial');
const localesDir = join(appRoot, '..', '..', 'packages', 'i18n', 'locales');

function listFiles(root, dir = root) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(root, path) : [relative(root, path).split(sep).join('/')];
  });
}

const files = Object.fromEntries(docsLanguages.map((lang) => [lang, listFiles(join(contentDir, lang)).sort()]));
const read = (lang, file) => readFileSync(join(contentDir, lang, file), 'utf8');
const pages = files.en.filter((file) => file.endsWith('.mdx'));

/** Page body without fenced code, where `<UI>` and links are only examples. */
function prose(source) {
  return source.replace(/^```[\s\S]*?^```/gm, '');
}

function codeBlocks(source) {
  return source.match(/^```[\s\S]*?^```/gm) ?? [];
}

function uiTags(source) {
  return [...prose(source).matchAll(/<UI\s([^>]*?)\/>/g)].map((match) => {
    const attributes = Object.fromEntries([...match[1].matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([, name, value]) => [name, value ?? true]));
    return attributes;
  });
}

/** The URL slug of a page file: `canvas/nodes.mdx` → `canvas/nodes`, `agents/index.mdx` → `agents`. */
function slugOf(file) {
  return file.replace(/\.mdx$/, '').replace(/(^|\/)index$/, '');
}

/** Heading ids as Fumadocs makes them: `[#custom-id]`, else the heading text slugged like GitHub does. */
function headingIds(source) {
  return [...prose(source).matchAll(/^#{2,6}\s+(.+)$/gm)].map(([, text]) => {
    const custom = text.match(/\[#([^\]]+)\]\s*$/);
    if (custom) return custom[1];
    return text
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .replace(/\s/g, '-');
  });
}

function links(source) {
  const markdown = [...prose(source).matchAll(/\]\(((?:\/docs|#)[^)\s]*)\)/g)].map((match) => match[1]);
  const hrefs = [...prose(source).matchAll(/href="((?:\/docs|#)[^"]*)"/g)].map((match) => match[1]);
  return [...markdown, ...hrefs];
}

test('the docs are written in the same languages as the apps', () => {
  const appLanguages = readdirSync(localesDir).filter((name) => statSync(join(localesDir, name)).isDirectory()).sort();
  assert.deepEqual([...docsLanguages].sort(), appLanguages);
  const contentLanguages = readdirSync(contentDir).filter((name) => statSync(join(contentDir, name)).isDirectory()).sort();
  assert.deepEqual(contentLanguages, [...docsLanguages].sort());
});

for (const lang of docsLanguages.filter((item) => item !== 'en')) {
  test(`${lang} has the same pages and navigation as English`, () => {
    assert.deepEqual(files[lang], files.en);
    for (const file of files.en.filter((item) => item.endsWith('meta.json'))) {
      const { title: englishTitle, ...english } = JSON.parse(read('en', file));
      const { title, ...translated } = JSON.parse(read(lang, file));
      assert.deepEqual(translated, english, `${lang}/${file}`);
      assert.equal(typeof title, 'string', `${lang}/${file} needs a title`);
    }
  });

  test(`${lang} names the same app labels and shows the same code as English`, () => {
    for (const page of pages) {
      const english = read('en', page);
      const translated = read(lang, page);
      const keys = (source) => [...new Set(uiTags(source).map((tag) => tag.k))].sort();
      assert.deepEqual(keys(translated), keys(english), `${lang}/${page}: <UI> keys differ from English`);
      assert.deepEqual(codeBlocks(translated), codeBlocks(english), `${lang}/${page}: code blocks differ from English`);
      assert.match(translated, /^---\ntitle: .+\ndescription: .+\n---\n/, `${lang}/${page}: needs a title and description`);
    }
  });
}

for (const lang of docsLanguages) {
  test(`every <UI> label exists in ${lang}`, () => {
    for (const page of pages) {
      for (const { k, plain, ...params } of uiTags(read(lang, page))) {
        assert.equal(typeof k, 'string', `${lang}/${page}: <UI> without k`);
        assert.doesNotThrow(() => resolveUiLabel(localesDir, lang, k, params), `${lang}/${page}: ${k}`);
      }
    }
  });

  test(`every link in ${lang} goes to a page and heading that exist`, () => {
    const ids = Object.fromEntries(pages.map((page) => [slugOf(page), new Set(headingIds(read(lang, page)))]));
    for (const page of pages) {
      for (const link of links(read(lang, page))) {
        const [path, anchor] = link.split('#');
        const target = path === '' ? slugOf(page) : path.replace(/^\/docs\/?/, '');
        assert.ok(target in ids, `${lang}/${page}: ${link} goes to a page that doesn't exist`);
        if (anchor) assert.ok(ids[target].has(anchor), `${lang}/${page}: ${link} goes to a heading that doesn't exist`);
      }
    }
  });
}
