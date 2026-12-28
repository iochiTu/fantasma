import type { CutsResult } from "./cuts";
import type { FacesResult } from "./faces";
import type { SpeechLanguage, SpeechQuality } from "./models";
import type { TimeRange } from "./pauses";
import type { SoundsResult } from "./sounds";
import type { TranscriptSentence } from "./transcript";

/** What the speech page (page/main.ts) is asked to do. */
export type SpeechJob = {
    quality: SpeechQuality;
    /** Left out: found from the speech itself. */
    language?: SpeechLanguage;
    /** Only this part of the file. */
    startSec?: number;
    endSec?: number;
    /** The folder with the model's files, ending in "/". */
    modelUrl: string;
};

/** `pauses`: where nobody speaks and nothing else is heard, found in the sound itself. */
export type SpeechResult = { language: string; durationSec: number; sentences: TranscriptSentence[]; pauses: TimeRange[] };

/** `unreadable`: the browser can't open the file. `no_sound`: it has no sound track. `download`: the model couldn't be fetched. */
export type SpeechErrorCode = "unreadable" | "no_sound" | "download" | "failed";

export type SpeechEvent =
    /** The speech model on its way, the first time only. */
    | { type: "download"; loaded: number; total: number }
    | { type: "prepare" }
    /** `sentences` and `pauses`: everything written so far, from the start. */
    | { type: "progress"; progress: number; language: string; sentences: TranscriptSentence[]; pauses: TimeRange[] }
    | { type: "done"; result: SpeechResult }
    | { type: "error"; code: SpeechErrorCode; message: string };

/** What the page says while it looks for faces or cuts, or listens for sounds (a `FacesJob`, `CutsJob` or `SoundsJob`). */
type FindEvent<Result> =
    | Extract<SpeechEvent, { type: "download" | "prepare" | "error" }>
    | { type: "progress"; progress: number }
    | { type: "done"; result: Result };
export type FacesEvent = FindEvent<FacesResult>;
export type SoundsEvent = FindEvent<SoundsResult>;
export type CutsEvent = FindEvent<CutsResult>;

export class SpeechError extends Error {
    constructor(readonly code: SpeechErrorCode, message: string) {
        super(message);
        this.name = "SpeechError";
    }
}
