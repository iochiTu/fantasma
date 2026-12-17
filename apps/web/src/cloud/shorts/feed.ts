import { feedResponseSchema, unseenFeedItems, type FeedItem } from "@fantasmai/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cloudJson } from "../api";

/** How often an open studio looks for newly published items. */
export const FEED_REFRESH_MS = 5 * 60_000;
/** The publish time of the newest item this browser has shown. */
const SEEN_KEY = "fantasmai:shorts-feed-seen";

/**
 * What Fantasmai publishes for the studio's sidebar (GET /v1/feed), refreshed while the tab is in front. `enabled` is off in
 * own-key mode, which sends nothing to the API. Items count as seen once the sidebar has been `visible` with them.
 */
export function useFeed(enabled: boolean, visible: boolean) {
    const { i18n } = useTranslation();
    const [items, setItems] = useState<FeedItem[]>();
    const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
    const [seen, setSeen] = useState(() => localStorage.getItem(SEEN_KEY) ?? "");
    const last = useRef({ run: 0, at: 0 });

    const reload = useCallback(async () => {
        const run = last.current.run + 1;
        last.current = { run, at: Date.now() };
        setStatus("loading");
        const result = await cloudJson("/v1/feed", feedResponseSchema).catch(() => null);
        if (run !== last.current.run) return;
        if (result) setItems(result.items);
        setStatus(result ? "ready" : "failed");
    }, []);

    useEffect(() => {
        if (!enabled) return;
        void reload();
        const refresh = () => {
            if (document.visibilityState === "visible" && Date.now() - last.current.at >= FEED_REFRESH_MS) void reload();
        };
        const timer = setInterval(refresh, FEED_REFRESH_MS / 10);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            clearInterval(timer);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [enabled, reload, i18n.language]);

    const newest = items?.[0]?.publishedAt;
    useEffect(() => {
        if (!visible || !newest) return;
        localStorage.setItem(SEEN_KEY, newest);
        // The "New" marks stay for as long as the sidebar shows these items.
        return () => setSeen(newest);
    }, [visible, newest]);

    return { items, status, unseen: new Set(unseenFeedItems(items ?? [], seen).map((item) => item.id)), reload };
}
