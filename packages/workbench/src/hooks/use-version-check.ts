import { network } from "@workbench/services/network/runtime";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { APP_VERSION } from "@workbench/constant/env";
import { t } from "@workbench/lib/i18n";
import { latestChangelogUrl, latestVersionUrl, parseChangelog, type ReleaseInfo } from "@workbench/lib/release";

/** The release notes baked into this build for `locale`, falling back to English. */
function readLocalReleases(locale: string): ReleaseInfo[] {
    const releases = __APP_RELEASES__ || {};
    return releases[locale] ?? releases.en ?? [];
}

function toVersionParts(version: string) {
    const match = version.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
    return match ? match.slice(1).map(Number) : null;
}

function isNewerVersion(latestVersion: string, currentVersion: string) {
    const latest = toVersionParts(latestVersion);
    const current = toVersionParts(currentVersion);
    if (!latest || !current) return false;
    return latest.some((value, index) => value > current[index] && latest.slice(0, index).every((part, prevIndex) => part === current[prevIndex]));
}

export function useVersionCheck() {
    const currentVersion = APP_VERSION;
    const { i18n } = useTranslation();
    const locale = i18n.language;
    const localReleases = useMemo(() => readLocalReleases(locale), [locale]);
    const [latestVersion, setLatestVersion] = useState(currentVersion);
    const [releases, setReleases] = useState<ReleaseInfo[]>(localReleases);
    const [checking, setChecking] = useState(false);
    const [open, setOpen] = useState(false);
    const hasNewVersion = isNewerVersion(latestVersion, currentVersion);

    const checkLatestVersion = useCallback(async (signal: AbortSignal) => {
        try {
            const response = await fetch(network.url(latestVersionUrl), { signal });
            if (!response.ok) return false;
            const version = await response.text();
            signal.throwIfAborted();
            setLatestVersion(version.trim() || currentVersion);
            return true;
        } catch {
            return false;
        }
    }, [currentVersion]);

    const checkLatestRelease = useCallback(
        async (showMessage = false) => {
            setChecking(true);
            try {
                const [versionResponse, changelogResponse] = await Promise.all([fetch(network.url(latestVersionUrl)), fetch(network.url(latestChangelogUrl(locale)))]);
                if (!versionResponse.ok) throw new Error("Couldn't read the latest version");
                if (!changelogResponse.ok) throw new Error("Couldn't read the changelog");
                const [version, changelog] = await Promise.all([versionResponse.text(), changelogResponse.text()]);
                setLatestVersion(version.trim() || currentVersion);
                if (changelog.trim()) setReleases(parseChangelog(changelog));
                if (showMessage) toast.success(t("workbench:release.fetched"), workbenchMessageOptions.success);
                return true;
            } catch {
                setLatestVersion(currentVersion);
                setReleases(localReleases);
                if (showMessage) toast.error(t("workbench:release.fetchFailed"), workbenchMessageOptions.error);
                return false;
            } finally {
                setChecking(false);
            }
        },
        [currentVersion, localReleases, locale],
    );

    // On a language change, show this build's notes in the new language; the next check fetches its latest copy.
    useEffect(() => { setReleases(localReleases); }, [localReleases]);

    useEffect(() => {
        const controller = new AbortController();
        void checkLatestVersion(controller.signal);
        return () => controller.abort();
    }, [checkLatestVersion]);

    const openReleaseModal = useCallback(() => {
        setOpen(true);
        void checkLatestRelease();
    }, [checkLatestRelease]);

    return {
        open,
        setOpen,
        openReleaseModal,
        latestVersion,
        releases,
        checking,
        hasNewVersion,
        checkLatestRelease,
    };
}
