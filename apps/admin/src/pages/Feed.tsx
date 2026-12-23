import {
    ADMIN_FEED_STATUSES, FEED_GENRES, FEED_KINDS, FEED_LIMITS, SHORT_LIMITS, feedItemTopic,
    type AdminFeedItem, type AdminFeedItemInput, type AdminFeedStatus, type AdminPage, type FeedGenre, type FeedKind,
} from "@fantasmai/contracts";
import { LOCALE_NAMES, SUPPORTED_LOCALES, type Locale } from "@fantasmai/i18n";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useMe } from "../App";
import { api, query } from "../api";
import { Badge, ConfirmAction, Dialog, Empty, ErrorNote, PageHead, STATUS_TONE, Segmented, ShowMore, UserLink, When, useParam, usePaged, useTimeZone } from "../ui";
import { FeedDrafts } from "./FeedDrafts";
import { useSubmit } from "./User";

/** What the web's Shorts studio shows beside the script, and the collector's drafts for it. */
export function FeedPage() {
    const { t } = useTranslation("admin");
    const canEdit = useMe().permissions.includes("feed");
    const [view, setView] = useParam("view");
    const tabs = <Segmented<string> label={t("feed.view.label")} value={view} onChange={setView}
        options={[{ value: "", label: t("feed.view.published") }, { value: "drafts", label: t("feed.view.drafts") }]} />;
    if (view !== "drafts") return <PublishedFeed canEdit={canEdit} tabs={tabs} />;
    return (
        <>
            <PageHead title={t("feed.title")} subtitle={t("feed.drafts.subtitle")} />
            <div className="toolbar">{tabs}</div>
            <FeedDrafts canEdit={canEdit} />
        </>
    );
}

/** What staff published: they write it, schedule it and take it down here. */
function PublishedFeed({ canEdit, tabs }: { canEdit: boolean; tabs: ReactNode }) {
    const { t } = useTranslation(["admin", "common"]);
    const [status, setStatus] = useParam("status");
    const [editing, setEditing] = useState<AdminFeedItem | "new" | null>(null);
    const { items, error, loading, hasMore, more, reload } = usePaged((cursor) =>
        api<AdminPage<AdminFeedItem>>(`/v1/admin/feed${query({ status, cursor })}`), [status]);
    return (
        <>
            <PageHead title={t("feed.title")} subtitle={t("feed.subtitle")}>
                <button type="button" onClick={reload} disabled={loading}>{t("common.refresh")}</button>
                {canEdit && <button type="button" className="primary" onClick={() => setEditing("new")}>{t("feed.new")}</button>}
            </PageHead>
            <div className="toolbar">
                {tabs}
                <Segmented<AdminFeedStatus | ""> label={t("feed.columns.status")} value={status as AdminFeedStatus | ""} onChange={setStatus}
                    options={[{ value: "", label: t("common.all") }, ...ADMIN_FEED_STATUSES.map((value) => ({ value, label: t(`feed.status.${value}`) }))]} />
            </div>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            {items.length ? (
                <div className="table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th>{t("feed.columns.status")}</th>
                                <th>{t("feed.columns.item")}</th>
                                <th>{t("feed.columns.kind")}</th>
                                <th>{t("feed.columns.language")}</th>
                                <th>{t("feed.columns.publish")}</th>
                                <th>{t("feed.columns.expire")}</th>
                                <th>{t("feed.columns.by")}</th>
                                {canEdit && <th aria-label={t("feed.columns.actions")} />}
                            </tr>
                        </thead>
                        <tbody>
                            {items.map((item) => {
                                const topic = feedItemTopic(item);
                                return (
                                    <tr key={item.id}>
                                        <td><Badge tone={STATUS_TONE[item.status]}>{t(`feed.status.${item.status}`)}</Badge></td>
                                        <td style={{ minWidth: 260, maxWidth: 460, overflowWrap: "anywhere" }}>
                                            <div>{item.title}</div>
                                            {item.summary && <div className="muted">{item.summary}</div>}
                                            {topic !== item.title && <div className="faint">{topic ? t("feed.topicIs", { topic }) : t("feed.noTopic")}</div>}
                                            {item.url && <a href={item.url} target="_blank" rel="noreferrer noopener">{new URL(item.url).hostname}</a>}
                                        </td>
                                        <td>{t(`feed.kinds.${item.kind}`)}{item.genre && <div className="muted">{t(`common:feed.genres.${item.genre}`)}</div>}</td>
                                        <td>{item.locale ? LOCALE_NAMES[item.locale] : t("common.all")}</td>
                                        <td><When value={item.publishAt} /></td>
                                        <td><When value={item.expiresAt} /></td>
                                        <td><UserLink id={item.createdBy} email={item.createdByEmail} /></td>
                                        {canEdit && <td><div className="toolbar" style={{ flexWrap: "nowrap" }}>
                                            <button type="button" className="small" onClick={() => setEditing(item)}>{t("common:actions.edit")}</button>
                                            <ConfirmAction label={t("feed.remove")} detail={t("feed.removeInfo", { title: item.title })}
                                                run={() => api(`/v1/admin/feed/${item.id}`, { method: "DELETE" })} onDone={reload} />
                                        </div></td>}
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            ) : !loading && !error && <Empty>{status ? t("common.noResults") : t("feed.empty")}</Empty>}
            <ShowMore hasMore={hasMore} loading={loading} onMore={() => void more()} />
            {editing && <FeedDialog item={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); reload(); }} />}
        </>
    );
}

/** A time as a datetime-local field shows it: this browser's clock, to the minute. */
const localTime = (iso?: string) => {
    if (!iso) return "";
    const date = new Date(iso);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function FeedDialog({ item, onClose, onDone }: { item?: AdminFeedItem; onClose: () => void; onDone: () => void }) {
    const { t } = useTranslation(["admin", "common"]);
    const timeZone = useTimeZone();
    const { busy, problem, submit } = useSubmit();
    const [form, setForm] = useState({
        kind: item?.kind ?? "trend" as FeedKind, genre: item?.genre ?? "" as FeedGenre | "", title: item?.title ?? "", summary: item?.summary ?? "", topic: item?.topic ?? "", url: item?.url ?? "",
        locale: item?.locale ?? "" as Locale | "", publishAt: localTime(item?.publishAt), expiresAt: localTime(item?.expiresAt),
    });
    const bind = <K extends keyof typeof form>(name: K) => ({
        value: form[name],
        onChange: (event: { target: { value: string } }) => setForm({ ...form, [name]: event.target.value }),
    });
    /** A time left alone keeps its seconds, so an edit doesn't reorder the feed. */
    const time = (text: string, saved?: string) => !text ? null : text === localTime(saved) ? saved : new Date(text).toISOString();
    return (
        <Dialog open title={t(item ? "feed.edit" : "feed.new")} onClose={onClose} busy={busy || !form.title.trim()}
            submitLabel={item ? t("common:actions.save") : t(form.publishAt && new Date(form.publishAt).getTime() > Date.now() ? "feed.schedule" : "feed.publish")}
            onSubmit={() => submit(async () => {
                const body: AdminFeedItemInput = {
                    kind: form.kind, genre: form.genre || null, title: form.title, summary: form.summary, topic: form.topic, url: form.url.trim() || null, locale: form.locale || null,
                    publishAt: time(form.publishAt, item?.publishAt), expiresAt: time(form.expiresAt, item?.expiresAt),
                };
                await api(item ? `/v1/admin/feed/${item.id}` : "/v1/admin/feed", { method: item ? "PUT" : "POST", body });
                onDone();
            })}>
            <label className="field"><span>{t("feed.columns.kind")}</span>
                <select {...bind("kind")}>{FEED_KINDS.map((kind) => <option key={kind} value={kind}>{t(`feed.kinds.${kind}`)}</option>)}</select>
            </label>
            <label className="field"><span>{t("feed.genre")}</span>
                <select {...bind("genre")}>
                    <option value="">{t("feed.noGenre")}</option>
                    {FEED_GENRES.map((value) => <option key={value} value={value}>{t(`common:feed.genres.${value}`)}</option>)}
                </select>
            </label>
            <label className="field"><span>{t("feed.form.title")}</span>
                <input required maxLength={FEED_LIMITS.titleChars} {...bind("title")} />
            </label>
            <label className="field"><span>{t("feed.form.summary")}</span>
                <textarea maxLength={FEED_LIMITS.summaryChars} {...bind("summary")} />
            </label>
            <label className="field"><span>{t("feed.form.topic")}</span>
                <textarea maxLength={SHORT_LIMITS.ideaChars} {...bind("topic")} />
                <small>{t(form.kind === "update" ? "feed.form.topicHintUpdate" : "feed.form.topicHint")}</small>
            </label>
            <label className="field"><span>{t("feed.form.url")}</span>
                <input type="url" placeholder="https://" maxLength={FEED_LIMITS.urlChars} {...bind("url")} />
            </label>
            <label className="field"><span>{t("feed.form.language")}</span>
                <select {...bind("locale")}>
                    <option value="">{t("feed.form.everyone")}</option>
                    {SUPPORTED_LOCALES.map((locale) => <option key={locale} value={locale} lang={locale}>{LOCALE_NAMES[locale]}</option>)}
                </select>
            </label>
            <label className="field"><span>{t("feed.form.publishAt")}</span>
                <input type="datetime-local" {...bind("publishAt")} />
                <small>{t("feed.form.publishHint", { timeZone })}</small>
            </label>
            <label className="field"><span>{t("feed.form.expiresAt")}</span>
                <input type="datetime-local" min={form.publishAt || undefined} {...bind("expiresAt")} />
                <small>{t("feed.form.expireHint")}</small>
            </label>
            {problem && <div className="note error" role="alert">{problem}</div>}
        </Dialog>
    );
}
