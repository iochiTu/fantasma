/**
 * Why people would swipe a short video away (AGENT_PLATFORM_PLAN.md, part 5): the rules behind the web's retention coach and the
 * assistants' check_video. Pure: the caller says what each shot says and how long it lasts.
 */
export type RetentionIssueCode = "weakHook" | "longHook" | "denseLine" | "longShot" | "missingEnding" | "noCaptions" | "noMusic";
export type RetentionIssue = { id: string; code: RetentionIssueCode; severity: "warning" | "tip"; shotIndex?: number };
export type RetentionReport = { score: number; grade: "strong" | "good" | "needsWork"; issues: RetentionIssue[] };

export type RetentionShot = {
    id: string;
    /** What is said or captioned in it. */
    line: string;
    seconds: number;
    /** How long its line really takes, once it was read. */
    spokenSec?: number;
    /** The user's own video: it is as long as it is, and its words may only be in its sound, so no advice about those. */
    own?: boolean;
};

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g;

function estimateSpeechSec(text: string): number {
    const clean = text.trim();
    if (!clean) return 0;
    const cjkCount = (clean.match(CJK_CHAR_RE) ?? []).length;
    const nonCjk = clean.replace(CJK_CHAR_RE, " ").trim();
    const latinWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;
    return cjkCount / 5.2 + latinWords / 3.0;
}

/** `closing`: a card or picture ends the video, so its last shot needs no line. */
export function retentionReport({ shots, captions, music, closing }: { shots: RetentionShot[]; captions: boolean; music: boolean; closing: boolean }): RetentionReport {
    if (!shots.length) return { score: 100, grade: "strong", issues: [] };
    let score = 100;
    const issues: RetentionIssue[] = [];

    const first = shots[0]!;
    if (!first.own && !first.line.trim()) {
        score -= 20;
        issues.push({ id: "weakHook", code: "weakHook", severity: "warning", shotIndex: 0 });
    } else if (!first.own && first.seconds > 5) {
        score -= 10;
        issues.push({ id: "longHook", code: "longHook", severity: "tip", shotIndex: 0 });
    }

    let densePenalty = 0;
    let longShotPenalty = 0;
    shots.forEach((shot, index) => {
        if (shot.own) return;
        const spokenSec = shot.spokenSec ?? estimateSpeechSec(shot.line);
        if (spokenSec > Math.max(2, shot.seconds) * 1.18) {
            densePenalty = Math.min(20, densePenalty + 10);
            issues.push({ id: `denseLine:${shot.id}`, code: "denseLine", severity: "warning", shotIndex: index });
        }
        if (shots.length >= 2 && shot.seconds > 6) {
            longShotPenalty = Math.min(16, longShotPenalty + 8);
            issues.push({ id: `longShot:${shot.id}`, code: "longShot", severity: "tip", shotIndex: index });
        }
    });
    score -= densePenalty + longShotPenalty;

    const lastIdx = shots.length - 1, last = shots[lastIdx]!;
    if (shots.length >= 2 && !last.line.trim() && !last.own && !closing) {
        score -= 10;
        issues.push({ id: "missingEnding", code: "missingEnding", severity: "tip", shotIndex: lastIdx });
    }
    if (!captions) {
        score -= 12;
        issues.push({ id: "noCaptions", code: "noCaptions", severity: "warning" });
    }
    if (!music) {
        score -= 8;
        issues.push({ id: "noMusic", code: "noMusic", severity: "tip" });
    }

    const bounded = Math.max(20, Math.min(100, score));
    const grade: RetentionReport["grade"] = bounded >= 85 ? "strong" : bounded >= 65 ? "good" : "needsWork";
    return { score: bounded, grade, issues };
}

/** What each finding means and what to do about it, for assistants. The apps have texts of their own. */
export const RETENTION_ADVICE: Record<RetentionIssueCode, { problem: string; fix: string }> = {
    weakHook: { problem: "Nothing is said or written in the opening.", fix: "Give it the strongest line of the video: a question, a surprise, or the result first." },
    longHook: { problem: "The opening lasts more than 5 seconds.", fix: "Say it in 6 to 10 words, or move its second half to shot 2." },
    denseLine: { problem: "The line is too long for the time the shot is on screen.", fix: "Say it in fewer words, or split it over two shots." },
    longShot: { problem: "Nothing new appears for more than 6 seconds.", fix: "Shorten its line, or split it into two shots with different pictures." },
    missingEnding: { problem: "The last shot says nothing, so the video just stops.", fix: "End on a line that answers the opening, or says what to do now." },
    noCaptions: { problem: "There are no captions, and many people watch without sound.", fix: "Turn captions on." },
    noMusic: { problem: "There is no music under it.", fix: "Add quiet music, unless the silence is meant." },
};
