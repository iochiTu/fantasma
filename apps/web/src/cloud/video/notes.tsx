import { MAX_NOTES_CHARS, type ApiKey, type Video } from "@fantasmai/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CopyAndOpen, useNameOf } from "../assistants/ask";
import { useUsableAssistants } from "../assistants/keys";
import { chosenAssistant } from "../assistants/state";
import { videosApi } from "./api";
import type { Act } from "./parts";

/** Changes left for an assistant (REDESIGN_PLAN.md, "Notes"): kept with the video, read by it with get_video, gone once it says they are done. */

/** Whom notes are for: who made the video, if that one can still be asked. */
export function useNoteTaker(video: Video): ApiKey | undefined {
    const assistants = useUsableAssistants();
    return useMemo(() => assistants.find(({ name }) => name === video.askedIn) ?? chosenAssistant(assistants), [assistants, video.askedIn]);
}

/** `start`: what was pointed at, in words. */
export function NotesForm({ assistant, start, busy, video, act, onClose }: { assistant: ApiKey; start: string; busy: boolean; video: Video; act: Act; onClose: () => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const name = useNameOf()(assistant), [text, setText] = useState(start), field = useRef<HTMLTextAreaElement>(null);
    useEffect(() => { const box = field.current; box?.focus(); box?.setSelectionRange(box.value.length, box.value.length); }, []);
    const save = async () => { if (await act(() => videosApi.update(video.id, { marks: { notes: { text: text.trim(), at: new Date().toISOString() } } }))) onClose(); };
    return <form className="fm-panel" onSubmit={(event) => { event.preventDefault(); if (text.trim()) void save(); }}>
        <label className="fm-label">{t("cloud.video.notes.label", { name })}
            <textarea ref={field} className="fm-field" rows={4} maxLength={MAX_NOTES_CHARS} value={text} placeholder={t("cloud.video.notes.example")} onChange={({ target }) => setText(target.value)} />
        </label>
        <div className="fm-row"><button type="submit" className="fm-b" data-main disabled={busy || !text.trim()}>{t("cloud.video.notes.save")}</button><button type="button" className="fm-b" data-plain disabled={busy} onClick={onClose}>{t("common:actions.cancel")}</button></div>
    </form>;
}

/** The notes that wait, with the sentence that has them done: an assistant doesn't look by itself. */
export function SavedNotes({ video, busy, act }: { video: Video; busy: boolean; act: Act }) {
    const { t } = useTranslation(["workbench"]);
    const nameOf = useNameOf(), assistant = useNoteTaker(video), [editing, setEditing] = useState(false), { notes } = video.marks;
    if (!notes) return null;
    const name = assistant ? nameOf(assistant) : video.askedIn || t("cloud.video.yourAssistant"), say = t("cloud.video.notes.say", { title: video.title });
    if (editing && assistant) return <NotesForm assistant={assistant} start={notes.text} busy={busy} video={video} act={act} onClose={() => setEditing(false)} />;
    return <section className="fm-panel" aria-labelledby="notes-title">
        <h2 id="notes-title">{t("cloud.video.notes.title", { name })}</h2>
        <p className="whitespace-pre-line break-words">{notes.text}</p>
        <div className="fm-stack"><p>{t("cloud.video.notes.saved", { name })}</p><blockquote className="fm-said">{say}</blockquote></div>
        <div className="fm-row">
            <CopyAndOpen name={name} text={say} main />
            {assistant ? <button type="button" className="fm-b" disabled={busy} onClick={() => setEditing(true)}>{t("cloud.video.notes.edit")}</button> : null}
            <button type="button" className="fm-b" data-plain disabled={busy} onClick={() => void act(() => videosApi.update(video.id, { marks: { notes: null } }))}>{t("cloud.video.notes.remove")}</button>
        </div>
    </section>;
}
