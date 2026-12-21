type OramaTokenizer = {
  language: string;
  normalizationCache: Map<string, string>;
  tokenize: (raw: string, language?: string, prop?: string, withCache?: boolean) => string[];
};

// Runs of Chinese/Japanese script, or words in Latin and other spaced scripts.
const wordPattern = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+|[\p{L}\p{N}][\p{L}\p{N}_'-]*/gu;
const cjkPattern = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const segmenters = new Map<string, Intl.Segmenter | null>();

function segmenter(language: string) {
  if (!segmenters.has(language)) {
    segmenters.set(language, 'Segmenter' in Intl ? new Intl.Segmenter(language, { granularity: 'word' }) : null);
  }
  return segmenters.get(language)!;
}

/** Whole runs, dictionary words, and 1–3 character pieces, so partial queries in Chinese or Japanese still match. */
function addCjkTokens(tokens: string[], value: string, language: string) {
  const chars = Array.from(value);
  if (chars.length <= 12) tokens.push(value);
  const words = segmenter(language);
  if (words) {
    for (const item of words.segment(value)) if (item.isWordLike) tokens.push(item.segment);
  }
  for (let size = 1; size <= 3; size += 1) {
    for (let i = 0; i + size <= chars.length; i += 1) tokens.push(chars.slice(i, i + size).join(''));
  }
}

/** Lowercase and drop accents, so "configuración" matches "configuracion". */
function foldLatin(value: string) {
  return value.normalize('NFD').replace(/\p{M}+/gu, '');
}

/** One tokenizer for every docs language, used both when the index is built and in the browser. */
export function createDocsSearchTokenizer(language = 'en'): OramaTokenizer {
  const segmentLanguage = language === 'ja' ? 'ja' : 'zh-CN';
  return {
    language,
    normalizationCache: new Map(),
    tokenize(raw) {
      if (typeof raw !== 'string') return [raw];
      const tokens: string[] = [];
      const input = raw.normalize('NFKC').toLowerCase();
      for (const match of input.matchAll(wordPattern)) {
        const value = match[0];
        if (cjkPattern.test(value)) addCjkTokens(tokens, value, segmentLanguage);
        else {
          tokens.push(value);
          const folded = foldLatin(value);
          if (folded !== value) tokens.push(folded);
        }
      }
      return Array.from(new Set(tokens.filter(Boolean)));
    },
  };
}
