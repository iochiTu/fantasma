import { FEED_DRAFT_LIMITS, FEED_GENRES, FEED_KINDS, FEED_LIMITS, SHORT_LIMITS, type AdminFeedDraft, type AdminPage, type FeedDraftReview, type FeedDraftText, type FeedGenre, type FeedKind } from "@fantasmai/contracts";
import { LOCALE_NAMES, SUPPORTED_LOCALES, type Locale } from "@fantasmai/i18n";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api, query } from "../api";
import { ConfirmAction, Dialog, Empty, ErrorNote, Segmented, ShowMore, When, usePaged } from "../ui";
import { useSubmit } from "./User";

const draftLocales = (draft: AdminFeedDraft) => SUPPORTED_LOCALES.filter((locale) => draft.texts[locale]);
/** A draft's text in the reader's language, else in the first it has. */
const draftText = (draft: AdminFeedDraft, language: string) => draft.texts[language as Locale] ?? draft.texts[draftLocales(draft)[0]!]!;

/** The page a draft is about; an original idea has none, only who thought it up. */
function DraftSource({ draft }: { draft: AdminFeedDraft }) {
    return draft.url ? <a href={draft.url} target="_blank" rel="noreferrer noopener">{draft.source}</a> : <>{draft.source}</>;
}

/** What the feed collector uploaded (pnpm feed:collect), waiting for an admin to publish or discard it. */
export function FeedDrafts({ canEdit }: { canEdit: boolean }) {
    const { t, i18n } = useTranslation(["admin", "common"]);
    const [reviewing, setReviewing] = useState<AdminFeedDraft | null>(null);
    const { items, error, loading, hasMore, more, reload } = usePaged((cursor) => api<AdminPage<AdminFeedDraft>>(`/v1/admin/feed/drafts${query({ cursor })}`), []);
    return (
        <>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            {items.length ? (
                <div className="table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th>{t("feed.columns.item")}</th>
                                <th>{t("feed.columns.kind")}</th>
                                <th>{t("feed.columns.language")}</th>
                                <th>{t("feed.drafts.source")}</th>
                                <th>{t("feed.drafts.found")}</th>
                                {canEdit && <th aria-label={t("feed.columns.actions")} />}
                            </tr>
                        </thead>
                        <tbody>
                            {items.map((draft) => {
                                const text = draftText(draft, i18n.language);
                                return (
                                    <tr key={draft.id}>
                                        <td style={{ minWidth: 260, maxWidth: 460, overflowWrap: "anywhere" }}>
                                            <div>{text.title}</div>
                                            {text.summary && <div className="muted">{text.summary}</div>}
                                            {text.topic && <div className="faint">{t("feed.topicIs", { topic: text.topic })}</div>}
                                        </td>
                                        <td>{t(`feed.kinds.${draft.kind}`)}{draft.genre && <div className="muted">{t(`common:feed.genres.${draft.genre}`)}</div>}</td>
                                        <td>{draftLocales(draft).map((locale) => LOCALE_NAMES[locale]).join(", ")}</td>
                                        <td><DraftSource draft={draft} /></td>
                                        <td><When value={draft.createdAt} /></td>
                                        {canEdit && <td><div className="toolbar" style={{ flexWrap: "nowrap" }}>
                                            <button type="button" className="small" onClick={() => setReviewing(draft)}>{t("feed.drafts.review")}</button>
                                            <ConfirmAction label={t("feed.drafts.discard")} detail={t("feed.drafts.discardInfo", { title: text.title })}
                                                run={() => api(`/v1/admin/feed/drafts/${draft.id}`, { method: "DELETE" })} onDone={reload} />
                                        </div></td>}
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            ) : !loading && !error && <Empty>{t("feed.drafts.empty")}</Empty>}
            <ShowMore hasMore={hasMore} loading={loading} onMore={() => void more()} />
            {reviewing && <ReviewDialog draft={reviewing} onClose={() => setReviewing(null)} onDone={() => { setReviewing(null); reload(); }} />}
        </>
    );
}

function ReviewDialog({ draft, onClose, onDone }: { draft: AdminFeedDraft; onClose: () => void; onDone: () => void }) {
    const { t, i18n } = useTranslation(["admin", "common"]);
    const { busy, problem, submit } = useSubmit();
    const locales = draftLocales(draft);
    const [locale, setLocale] = useState<Locale>(locales.find((value) => value === i18n.language) ?? locales[0]!);
    const [texts, setTexts] = useState(draft.texts);
    const [kind, setKind] = useState<FeedKind>(draft.kind);
    const [genre, setGenre] = useState<FeedGenre | "">(draft.genre ?? "");
    const [days, setDays] = useState(String(draft.expiresInDays));
    const bind = (name: keyof FeedDraftText) => ({
        value: texts[locale]![name],
        onChange: (event: { target: { value: string } }) => setTexts({ ...texts, [locale]: { ...texts[locale]!, [name]: event.target.value } }),
    });
    /** A language whose title was emptied isn't published. */
    const kept = locales.filter((value) => texts[value]!.title.trim());
    return (
        <Dialog open wide title={t("feed.drafts.reviewTitle")} onClose={onClose} busy={busy || !kept.length} submitLabel={t("feed.publish")}
            onSubmit={() => submit(async () => {
                const body: FeedDraftReview = { kind, genre: genre || null, url: draft.url, expiresInDays: Number(days), texts: Object.fromEntries(kept.map((value) => [value, texts[value]!])) };
                await api(`/v1/admin/feed/drafts/${draft.id}/publish`, { method: "POST", body });
                onDone();
            })}>
            <p>{draft.url ? <>{t("feed.drafts.check")} <DraftSource draft={draft} /></> : t("feed.drafts.checkIdea")}</p>
            {locales.length > 1 && <Segmented<Locale> label={t("feed.columns.language")} value={locale} onChange={setLocale}
                options={locales.map((value) => ({ value, label: LOCALE_NAMES[value] }))} />}
            <label className="field"><span>{t("feed.form.title")}</span>
                <input lang={locale} maxLength={FEED_LIMITS.titleChars} {...bind("title")} />
                <small>{t("feed.drafts.skipHint", { language: LOCALE_NAMES[locale] })}</small>
            </label>
            <label className="field"><span>{t("feed.form.summary")}</span>
                <textarea lang={locale} maxLength={FEED_LIMITS.summaryChars} {...bind("summary")} />
            </label>
            <label className="field"><span>{t("feed.form.topic")}</span>
                <textarea lang={locale} maxLength={SHORT_LIMITS.ideaChars} {...bind("topic")} />
                <small>{t(kind === "update" ? "feed.form.topicHintUpdate" : "feed.form.topicHint")}</small>
            </label>
            <label className="field"><span>{t("feed.columns.kind")}</span>
                <select value={kind} onChange={(event) => setKind(event.target.value as FeedKind)}>{FEED_KINDS.map((value) => <option key={value} value={value}>{t(`feed.kinds.${value}`)}</option>)}</select>
            </label>
            <label className="field"><span>{t("feed.genre")}</span>
                <select value={genre} onChange={(event) => setGenre(event.target.value as FeedGenre | "")}>
                    <option value="">{t("feed.noGenre")}</option>
                    {FEED_GENRES.map((value) => <option key={value} value={value}>{t(`common:feed.genres.${value}`)}</option>)}
                </select>
            </label>
            <label className="field"><span>{t("feed.drafts.days")}</span>
                <input type="number" required min={1} max={FEED_DRAFT_LIMITS.days} step={1} value={days} onChange={(event) => setDays(event.target.value)} />
            </label>
            {problem && <div className="note error" role="alert">{problem}</div>}
        </Dialog>
    );
}
