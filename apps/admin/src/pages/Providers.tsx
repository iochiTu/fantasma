import {
    MAX_MODEL_ROUTES,
    type AdminModelRoutes, type AdminProvider, type AdminProviderKey, type AdminProviders, type AdminRoute,
} from "@fantasmai/contracts";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMe } from "../App";
import { api } from "../api";
import { Badge, ConfirmAction, Dialog, ErrorNote, PageHead, UserLink, When, useAsync, type Tone } from "../ui";
import { useSubmit } from "./User";

const MODE_TONE: Record<AdminProvider["mode"], Tone> = { live: "good", mock: "info", off: "neutral" };

/**
 * The image, video and speech providers: their keys (saved here, they stand in for the server setting of the same name)
 * and each model's providers in order (the main one, then those that take over a task it can't do).
 */
export function ProvidersPage() {
    const { t } = useTranslation(["admin", "common"]);
    const canEdit = useMe().permissions.includes("providers");
    const { data: loaded, error, loading, reload } = useAsync(() => api<AdminProviders>("/v1/admin/providers"), []);
    // A change answers with the whole page as it now is.
    const [changed, setChanged] = useState<AdminProviders>();
    const data = changed ?? loaded;
    const [keyFor, setKeyFor] = useState<AdminProviderKey | null>(null);
    const [orderFor, setOrderFor] = useState<AdminModelRoutes | null>(null);
    const refresh = () => { setChanged(undefined); reload(); };
    const modes = new Map(data?.providers.map((provider) => [provider.name, provider.mode]));

    return (
        <>
            <PageHead title={t("providers.title")} subtitle={t("providers.subtitle")}>
                <button type="button" onClick={refresh} disabled={loading}>{t("common.refresh")}</button>
            </PageHead>
            {error ? <ErrorNote error={error} onRetry={refresh} /> : null}
            {data && (
                <div className="grid">
                    {!data.keysEditable && <div className="note">{t("providers.noSecret")}</div>}
                    {!data.failover && <div className="note">{t("providers.failoverOff")}</div>}
                    <section className="card">
                        <div className="card-head"><h2>{t("providers.keys")}</h2></div>
                        <p className="muted">{t("providers.keysHint")}</p>
                        <div className="table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>{t("providers.columns.key")}</th>
                                        <th>{t("providers.columns.providers")}</th>
                                        <th>{t("providers.columns.source")}</th>
                                        <th>{t("providers.columns.updated")}</th>
                                        {canEdit && <th aria-label={t("providers.columns.actions")} />}
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.keys.map((key) => (
                                        <tr key={key.name}>
                                            <td><code>{key.name}</code></td>
                                            <td>
                                                <div className="toolbar">
                                                    {key.providers.map((name) => (
                                                        <Badge key={name} tone={MODE_TONE[modes.get(name) ?? "off"]} title={t(`providers.mode.${modes.get(name) ?? "off"}`)}>
                                                            {name} · {t(`providers.mode.${modes.get(name) ?? "off"}`)}
                                                        </Badge>
                                                    ))}
                                                    {!key.providers.length && <span className="faint">{t("providers.unused")}</span>}
                                                </div>
                                            </td>
                                            <td>
                                                {key.source === "portal"
                                                    ? <Badge tone="info">{key.hint ? t("providers.source.portalHint", { hint: key.hint }) : t("providers.source.portal")}</Badge>
                                                    : key.source === "settings" ? <Badge tone="good">{t("providers.source.settings")}</Badge>
                                                        : <Badge>{t("providers.source.none")}</Badge>}
                                                {key.source === "portal" && key.inSettings && <div className="faint" style={{ fontSize: 11 }}>{t("providers.overridesSettings")}</div>}
                                            </td>
                                            <td>{key.updatedAt ? <><When value={key.updatedAt} /><div><UserLink id={key.updatedBy!} email={key.updatedByEmail} /></div></> : <span className="faint">—</span>}</td>
                                            {canEdit && (
                                                <td className="button-cell">
                                                    <div className="toolbar" style={{ flexWrap: "nowrap" }}>
                                                        {data.keysEditable && key.providers.length > 0 && (
                                                            <button type="button" className="small" onClick={() => setKeyFor(key)}>
                                                                {t(key.source === "portal" ? "providers.replaceKey" : "providers.setKey")}
                                                            </button>
                                                        )}
                                                        {key.source === "portal" && (
                                                            <ConfirmAction label={t("providers.removeKey")}
                                                                detail={t(key.inSettings ? "providers.removeKeyInfoSettings" : "providers.removeKeyInfo", { name: key.name, providers: key.providers.join(", ") || "—" })}
                                                                run={async () => setChanged(await api<AdminProviders>(`/v1/admin/provider-keys/${encodeURIComponent(key.name)}`, { method: "DELETE" }))}
                                                                onDone={() => undefined} />
                                                        )}
                                                    </div>
                                                </td>
                                            )}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>
                    <section className="card">
                        <div className="card-head"><h2>{t("providers.models")}</h2></div>
                        <p className="muted">{t("providers.modelsHint")}</p>
                        <div className="table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>{t("providers.columns.model")}</th>
                                        <th>{t("providers.columns.order")}</th>
                                        <th>{t("providers.columns.status")}</th>
                                        {canEdit && <th aria-label={t("providers.columns.actions")} />}
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.models.map((model) => (
                                        <tr key={model.modelId}>
                                            <td>
                                                <div>{model.displayName}</div>
                                                <div className="faint"><code>{model.modelId}</code> · {t(`usage.kinds.${model.kind}` as "usage.kinds.text", { defaultValue: model.kind })}</div>
                                            </td>
                                            <td>
                                                <ol style={{ margin: 0, paddingInlineStart: 18 }}>
                                                    {model.routes.map((route, index) => (
                                                        <li key={route.provider} className={route.serving ? undefined : "muted"}>
                                                            {route.provider} · <code>{route.providerModel}</code>{" "}
                                                            {index === 0 && <Badge tone="info">{t("providers.main")}</Badge>}{" "}
                                                            {!route.serving && <Badge title={t("providers.notServingHint")}>{t("providers.notServing")}</Badge>}
                                                            {route.params && <span className="faint" title={t("providers.paramsHint")}> {t("providers.params")}</span>}
                                                        </li>
                                                    ))}
                                                </ol>
                                                <div className="faint" style={{ fontSize: 11 }}>
                                                    {model.source === "portal"
                                                        ? <>{t("providers.fromPortal")}{model.updatedAt && <> · <When value={model.updatedAt} /> · <UserLink id={model.updatedBy!} email={model.updatedByEmail} /></>}</>
                                                        : t("providers.fromSettings")}
                                                </div>
                                            </td>
                                            <td>{model.enabled ? <Badge tone="good">{t("providers.available")}</Badge> : <Badge>{t("providers.unavailable")}</Badge>}</td>
                                            {canEdit && (
                                                <td className="button-cell">
                                                    <div className="toolbar" style={{ flexWrap: "nowrap" }}>
                                                        <button type="button" className="small" onClick={() => setOrderFor(model)}>{t("providers.editOrder")}</button>
                                                        {model.source === "portal" && (
                                                            <ConfirmAction danger={false} label={t("providers.reset")}
                                                                detail={t("providers.resetInfo", { model: model.displayName, order: model.settingsRoutes.map((route) => route.provider).join(" → ") })}
                                                                run={async () => setChanged(await api<AdminProviders>(`/v1/admin/model-routes/${encodeURIComponent(model.modelId)}`, { method: "DELETE" }))}
                                                                onDone={() => undefined} />
                                                        )}
                                                    </div>
                                                </td>
                                            )}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>
                </div>
            )}
            {keyFor && <KeyDialog entry={keyFor} onClose={() => setKeyFor(null)} onDone={(next) => { setChanged(next); setKeyFor(null); }} />}
            {orderFor && data && (
                <OrderDialog model={orderFor} providers={data.providers} onClose={() => setOrderFor(null)} onDone={(next) => { setChanged(next); setOrderFor(null); }} />
            )}
        </>
    );
}

function KeyDialog({ entry, onClose, onDone }: { entry: AdminProviderKey; onClose: () => void; onDone: (next: AdminProviders) => void }) {
    const { t } = useTranslation(["admin", "common"]);
    const { busy, problem, submit } = useSubmit();
    const [key, setKey] = useState("");
    return (
        <Dialog open title={t("providers.keyDialog", { name: entry.name })} onClose={onClose} busy={busy || key.trim().length < 8}
            submitLabel={t("common:actions.save")}
            onSubmit={() => submit(async () => {
                onDone(await api<AdminProviders>(`/v1/admin/provider-keys/${encodeURIComponent(entry.name)}`, { method: "PUT", body: { key: key.trim() } }));
            })}>
            <p className="muted">{t("providers.keyFor", { providers: entry.providers.join(", ") })}</p>
            <label className="field"><span>{t("providers.keyLabel")}</span>
                <input type="password" autoComplete="off" spellCheck={false} required minLength={8} maxLength={4096} value={key} onChange={(event) => setKey(event.target.value)} />
                <small>{t(entry.inSettings ? "providers.keyHintSettings" : "providers.keyHint")}</small>
            </label>
            {problem && <div className="note error" role="alert">{problem}</div>}
        </Dialog>
    );
}

/** The model id a provider was given for this model before: in the dialog, then in settings. */
const suggestedModel = (model: AdminModelRoutes, provider: string) =>
    model.routes.find((route) => route.provider === provider)?.providerModel ?? model.settingsRoutes.find((route) => route.provider === provider)?.providerModel ?? "";

function OrderDialog({ model, providers, onClose, onDone }: {
    model: AdminModelRoutes; providers: AdminProvider[]; onClose: () => void; onDone: (next: AdminProviders) => void;
}) {
    const { t } = useTranslation(["admin", "common"]);
    const { busy, problem, submit } = useSubmit();
    const [routes, setRoutes] = useState<AdminRoute[]>(model.routes.map(({ provider, providerModel }) => ({ provider, providerModel })));
    const byName = new Map(providers.map((provider) => [provider.name, provider]));
    // Only providers that could make this kind of media (an off one's kinds aren't known until it has a key).
    const choices = providers.filter((provider) => provider.mode === "off" || provider.kinds.includes(model.kind));
    const unused = choices.filter((provider) => !routes.some((route) => route.provider === provider.name));
    const set = (index: number, change: Partial<AdminRoute>) => setRoutes(routes.map((route, i) => (i === index ? { ...route, ...change } : route)));
    const move = (index: number, by: -1 | 1) => {
        const next = [...routes];
        [next[index], next[index + by]] = [next[index + by], next[index]];
        setRoutes(next);
    };
    const serving = routes.some((route) => {
        const provider = byName.get(route.provider);
        return provider && provider.mode !== "off" && provider.kinds.includes(model.kind);
    });
    const incomplete = !routes.length || routes.some((route) => !route.provider || !route.providerModel.trim());
    return (
        <Dialog open wide title={t("providers.orderDialog", { model: model.displayName })} onClose={onClose} busy={busy || incomplete}
            submitLabel={t("common:actions.save")}
            onSubmit={() => submit(async () => {
                const body = { routes: routes.map((route) => ({ provider: route.provider, providerModel: route.providerModel.trim() })) };
                onDone(await api<AdminProviders>(`/v1/admin/model-routes/${encodeURIComponent(model.modelId)}`, { method: "PUT", body }));
            })}>
            <p className="muted">{t("providers.orderHint")}</p>
            <ol style={{ display: "flex", flexDirection: "column", gap: 10, margin: 0, paddingInlineStart: 18 }}>
                {routes.map((route, index) => (
                    <li key={index}>
                        <div className="toolbar" style={{ alignItems: "flex-end" }}>
                            <label className="field" style={{ flex: "0 1 190px", minWidth: 150 }}>
                                <span>{index === 0 ? t("providers.mainProvider") : t("providers.failoverProvider", { n: index })}</span>
                                <select value={route.provider} onChange={(event) => set(index, { provider: event.target.value, providerModel: suggestedModel(model, event.target.value) || route.providerModel })}>
                                    {[...choices.filter((provider) => provider.name === route.provider || unused.includes(provider)),
                                        ...(byName.has(route.provider) ? [] : [{ name: route.provider, mode: "off" } as AdminProvider])].map((provider) => (
                                        <option key={provider.name} value={provider.name}>{provider.name} ({t(`providers.mode.${provider.mode}`)})</option>
                                    ))}
                                </select>
                            </label>
                            <label className="field" style={{ flex: "1 1 200px" }}>
                                <span>{t("providers.providerModel")}</span>
                                <input required maxLength={200} spellCheck={false} value={route.providerModel} onChange={(event) => set(index, { providerModel: event.target.value })} />
                            </label>
                            <button type="button" className="small" aria-label={t("providers.moveUp")} title={t("providers.moveUp")} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
                            <button type="button" className="small" aria-label={t("providers.moveDown")} title={t("providers.moveDown")} disabled={index === routes.length - 1} onClick={() => move(index, 1)}>↓</button>
                            <button type="button" className="small danger" disabled={routes.length === 1} onClick={() => setRoutes(routes.filter((_, i) => i !== index))}>{t("providers.removeRoute")}</button>
                        </div>
                    </li>
                ))}
            </ol>
            {unused.length > 0 && routes.length < MAX_MODEL_ROUTES && (
                <div>
                    <button type="button" className="small" onClick={() => setRoutes([...routes, { provider: unused[0].name, providerModel: suggestedModel(model, unused[0].name) }])}>
                        {t("providers.addRoute")}
                    </button>
                </div>
            )}
            {!serving && <div className="note" role="status">{t("providers.noneServing")}</div>}
            {problem && <div className="note error" role="alert">{problem}</div>}
        </Dialog>
    );
}
