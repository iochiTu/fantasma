/** Translates a shared message by key; the fallback is the English source text. */
export type SharedTranslator = (key: string, fallback: string) => string;

let translator: SharedTranslator = (_key, fallback) => fallback;

/** Lets the host app show shared messages (error codes, default titles) in the user's language. */
export function setSharedTranslator(next: SharedTranslator) {
    translator = next;
}

/** The text for a shared message key, in the user's language when the host provides one. */
export function sharedText(key: string, fallback: string): string {
    return translator(key, fallback);
}
