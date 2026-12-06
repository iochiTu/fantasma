/** Fantasmai's repository: the GitHub link, the latest VERSION and the release notes come from here. */
export const FANTASMAI_REPOSITORY = "https://github.com/iochiTu/fantasma";
const rawFiles = "https://raw.githubusercontent.com/iochiTu/fantasma/main";
export const latestVersionUrl = `${rawFiles}/VERSION`;
/** Release notes in `locale`, written in changelog/<locale>.md. */
export const latestChangelogUrl = (locale: string) => `${rawFiles}/changelog/${encodeURIComponent(locale)}.md`;

export type ReleaseInfo = {
    version: string;
    date: string;
    items: { type: string; content: string }[];
};

export function parseChangelog(content: string): ReleaseInfo[] {
    return content
        .split(/^## /m)
        .slice(1)
        .map((block) => {
            const [title = "", ...lines] = block.trim().split("\n");
            const [, version = title.trim(), date = ""] = title.match(/^(.+?)(?:\s+-\s+(.+))?$/) || [];
            return {
                version: version.trim(),
                date: date.trim(),
                items: lines
                    .map((line) => line.trim().match(/^\+\s+\[(.+?)\]\s+(.+)$/))
                    .filter((match): match is RegExpMatchArray => Boolean(match))
                    .map((match) => ({ type: match[1], content: match[2] })),
            };
        })
        .filter((release) => release.items.length);
}
