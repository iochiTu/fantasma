import { parse } from "semver";
import { LOCAL_PROXY_PACKAGE, normalizeLocalProxyUrl } from "@workbench/stores/use-config-store";
import { t } from "@workbench/lib/i18n";

/** The proxy answers its root path with its own identity payload, which doubles as a reachability check. */
export async function testLocalProxy(proxyUrl: string, signal: AbortSignal) {
    const base = normalizeLocalProxyUrl(proxyUrl);
    if (!base) throw new Error(t("workbench:localProxy.urlRequired"));
    const response = await fetch(`${base}/`, { cache: "no-store", signal }).catch((cause) => {
        signal.throwIfAborted();
        throw new Error(t("workbench:localProxy.connectFailedRun"), { cause });
    });
    const data = response.ok ? await response.json().catch(() => null) : null;
    signal.throwIfAborted();
    const version = typeof data?.version === "string" ? parse(data.version) : null;
    if (data?.app !== "infinite-canvas" || data.proxy !== LOCAL_PROXY_PACKAGE || !version) throw new Error(t("workbench:localProxy.connectFailed"));
    return `${LOCAL_PROXY_PACKAGE} v${version.major}.${version.minor}.${version.patch}`;
}
