import { test } from "node:test";
import assert from "node:assert/strict";
import { SPEECH_VOICES } from "@fantasmai/contracts";
import type { ModelChannel } from "@infinite-canvas/shared/channels";
import {
    AUTH_STORAGE_KEY,
    MODE_STORAGE_KEY,
    getActiveMode,
    getStoredMode,
    isCloudMode,
    isOwnKeyMode,
    readStoredCloudSession,
    setActiveMode,
    setStoredMode,
    switchWebMode,
} from "../src/cloud/mode.ts";
import { channelModelOptions, ownKeySpeechVoice, pickOwnKeyModelFromChannels } from "../src/cloud/stories/own-key-helpers.ts";

function withGlobals(run: (storage: Map<string, string>, stats: { reloaded: number }) => void) {
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const prevLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
    const prevMode = getActiveMode();
    const map = new Map<string, string>();
    const stats = { reloaded: 0 };
    const storage = {
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => { map.set(key, String(value)); },
        removeItem: (key: string) => { map.delete(key); },
    };
    Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
    Object.defineProperty(globalThis, "location", { value: { reload: () => { stats.reloaded += 1; } }, configurable: true, writable: true });
    try {
        run(map, stats);
    } finally {
        setActiveMode(prevMode);
        if (prevStorage) Object.defineProperty(globalThis, "localStorage", prevStorage);
        else delete (globalThis as Record<string, unknown>).localStorage;
        if (prevLocation) Object.defineProperty(globalThis, "location", prevLocation);
        else delete (globalThis as Record<string, unknown>).location;
    }
}

test("web mode persistence, active state toggles, and switchWebMode reload behavior", () => {
    withGlobals((storage, stats) => {
        assert.equal(getStoredMode(), "cloud");
        setStoredMode("own-key");
        assert.equal(storage.get(MODE_STORAGE_KEY), "own-key");
        assert.equal(getStoredMode(), "own-key");

        setStoredMode("cloud");
        assert.equal(storage.has(MODE_STORAGE_KEY), false);
        assert.equal(getStoredMode(), "cloud");

        setActiveMode("own-key");
        assert.equal(isOwnKeyMode(), true);
        assert.equal(isCloudMode(), false);

        switchWebMode("own-key");
        assert.equal(storage.get(MODE_STORAGE_KEY), "own-key");
        assert.equal(stats.reloaded, 1);

        switchWebMode("cloud");
        assert.equal(storage.has(MODE_STORAGE_KEY), false);
        assert.equal(stats.reloaded, 2);
    });
});

test("readStoredCloudSession handles missing, malformed, empty-token, and valid sessions without network", () => {
    withGlobals((storage) => {
        assert.deepEqual(readStoredCloudSession(), { hasSession: false, email: null });

        storage.set(AUTH_STORAGE_KEY, "{not-json");
        assert.deepEqual(readStoredCloudSession(), { hasSession: false, email: null });

        storage.set(AUTH_STORAGE_KEY, JSON.stringify({ access_token: "", user: { email: "a@example.com" } }));
        assert.deepEqual(readStoredCloudSession(), { hasSession: false, email: null });

        storage.set(AUTH_STORAGE_KEY, JSON.stringify({ access_token: "tok_123", user: { email: "creator@fantasm.ai" } }));
        assert.deepEqual(readStoredCloudSession(), { hasSession: true, email: "creator@fantasm.ai" });

        storage.set(AUTH_STORAGE_KEY, JSON.stringify({ access_token: "tok_456" }));
        assert.deepEqual(readStoredCloudSession(), { hasSession: true, email: null });
    });
});

test("ownKeySpeechVoice maps every Story SpeechVoice onto OpenAI TTS voice names", () => {
    const mapped = SPEECH_VOICES.map((voice) => ownKeySpeechVoice(voice));
    assert.deepEqual(mapped, ["alloy", "shimmer", "echo", "onyx", "fable"]);
});

test("channelModelOptions & pickOwnKeyModelFromChannels filter by capability, honor preference, and skip stale Cloud IDs", () => {
    const channels: ModelChannel[] = [
        {
            id: "ch1",
            name: "OpenAI",
            baseUrl: "https://api.openai.com/v1",
            groups: [
                {
                    id: "grp1",
                    name: "Default",
                    apiKey: "sk-1",
                    models: [
                        { name: "gpt-4.1-mini", capability: "text" },
                        { name: "gpt-image-1", capability: "image" },
                        { name: "gpt-image-1", capability: "image" },
                        { name: "tts-1", capability: "audio" },
                    ],
                },
                {
                    id: "grp2",
                    name: "Backup",
                    apiKey: "sk-2",
                    models: [
                        { name: "dall-e-3", capability: "image" },
                        { name: "sora-2", capability: "video" },
                    ],
                },
            ],
        },
    ];

    assert.deepEqual(channelModelOptions(channels, "image"), [
        { id: "grp1::gpt-image-1", label: "gpt-image-1", badge: "OpenAI" },
        { id: "grp2::dall-e-3", label: "dall-e-3", badge: "OpenAI" },
    ]);
    assert.deepEqual(channelModelOptions(channels, "text"), [
        { id: "grp1::gpt-4.1-mini", label: "gpt-4.1-mini", badge: "OpenAI" },
    ]);

    assert.equal(
        pickOwnKeyModelFromChannels(channels, "grp1::gpt-image-1", "image", "grp2::dall-e-3"),
        "grp2::dall-e-3",
    );
    assert.equal(
        pickOwnKeyModelFromChannels(channels, "grp2::dall-e-3", "image", "fantasmai::flux-2-pro"),
        "grp2::dall-e-3",
    );
    assert.equal(
        pickOwnKeyModelFromChannels(channels, "fantasmai::flux-2-pro", "image", undefined),
        "grp1::gpt-image-1",
    );
    assert.equal(pickOwnKeyModelFromChannels([], "grp1::gpt-image-1", "image"), undefined);
});
