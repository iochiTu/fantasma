import { renderSize, type RenderResolution } from "@fantasmai/contracts";
import type { RenderHostFile } from "@fantasmai/story-render/host-protocol";
import * as Clipboard from "expo-clipboard";
import { Directory, File as LocalFile, Paths } from "expo-file-system";
import { Redirect } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform, Text } from "react-native";
import { ClipPlayer } from "../../components/media";
import { PrimaryButton, Row, Screen, Title } from "../../components/ui";
import { onRenderHostEvent, renderHostUserAgent, requestRenderHost, sendToRenderHost } from "../../deviceRender/host";
import {
    DeviceRenderError, deviceRendersFolder, renderFilesOnDevice, runRenderHostJob, type DeviceRenderProgress,
} from "../../deviceRender/render";
import { space, useTheme } from "../../theme";

/**
 * Development only: the on-device render check. Renders synthetic 60 s / 300 s stories at 720p / 1080p through the
 * phone's render engine (the hidden WebView), the way a real render goes (files read from the cache folder, the video
 * saved in pieces), and reports the times. Peak memory comes from Xcode's or Android Studio's memory gauge while it
 * runs. Open it at `/dev/render-check`. Not shown in release builds, so its text isn't translated.
 */

const RUNS = [[60, "720p"], [300, "720p"], [60, "1080p"], [300, "1080p"]] as const;

const secs = (value: number) => `${value.toFixed(1)} s`;
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function testFolder(resolution: RenderResolution): Directory {
    const folder = new Directory(Paths.cache, "render-check", resolution);
    if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
    return folder;
}

export default function RenderCheck() {
    const theme = useTheme();
    const [log, setLog] = useState<string[]>([]);
    const [status, setStatus] = useState("");
    const [busy, setBusy] = useState(false);
    const [video, setVideo] = useState<{ uri: string; aspect: number } | null>(null);
    const abort = useRef<AbortController | null>(null);
    const add = (line: string) => setLog((lines) => [...lines, line]);

    useEffect(() => () => abort.current?.abort(), []);
    if (!__DEV__ || Platform.OS === "web") return <Redirect href="/" />;

    const environment = async () => {
        setBusy(true);
        setStatus("Starting the render engine…");
        try {
            const started = Date.now();
            await requestRenderHost();
            add(`Engine loaded in ${secs((Date.now() - started) / 1000)}: ${renderHostUserAgent()}`);
            for (const resolution of ["720p", "1080p"] as const) {
                const size = renderSize("9:16", resolution);
                const support = await new Promise<{ supported: boolean; videoCodec: string | null }>((resolve) => {
                    const off = onRenderHostEvent((event) => {
                        if (event.type === "support" && event.width === size.width && event.height === size.height) {
                            off();
                            resolve(event);
                        }
                    });
                    sendToRenderHost({ type: "check", ...size });
                });
                add(`H.264 + AAC at ${resolution}: ${support.supported ? `supported (${support.videoCodec})` : "NOT supported"}`);
            }
        } catch (error) {
            add(`✘ ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setStatus("");
            setBusy(false);
        }
    };

    const run = async (seconds: number, resolution: RenderResolution) => {
        const controller = new AbortController();
        abort.current = controller;
        setBusy(true);
        setVideo(null);
        const progress = ({ phase, progress: value }: DeviceRenderProgress) => setStatus(`${phase} ${Math.round(value * 100)}%`);
        try {
            await requestRenderHost();
            const folder = testFolder(resolution);
            setStatus("Making test files…");
            const made = await runRenderHostJob(
                () => sendToRenderHost({ type: "makeTestStory", seconds, resolution }),
                {
                    sink: (name) => new LocalFile(folder, name),
                    until: (event) => (event.type === "testStory" ? event : undefined),
                    signal: controller.signal,
                },
            );
            const story = made.value;
            add(`Made ${Object.keys(story.files).length} test files in ${secs(story.makeSec)} (saving took ${secs(made.saveSec)}; not part of the render).`);
            const files: Record<string, RenderHostFile> = Object.fromEntries(Object.entries(story.files).map(([assetId, file]) =>
                [assetId, { uri: new LocalFile(folder, file.name).uri, contentType: file.contentType }]));
            const output = new LocalFile(deviceRendersFolder(), `render-check-${seconds}-${resolution}.mp4`);
            const started = Date.now();
            const result = await renderFilesOnDevice(story.request, files, output, { signal: controller.signal, onProgress: progress });
            const total = (Date.now() - started) / 1000;
            add(`✔ ${seconds} s story at ${resolution} (${result.width}×${result.height}): ${secs(total)} total (sound ${secs(result.soundSec)}, video ${secs(result.videoSec)}, saving pieces ${secs(result.saveSec)}) = ${(total / result.durationSec).toFixed(2)}× its length · ${secs(result.durationSec)} · ${mb(result.bytes)}`);
            setVideo({ uri: result.file.uri, aspect: result.width / result.height });
        } catch (error) {
            const code = error instanceof DeviceRenderError ? `${error.code}: ` : "";
            add(`✘ ${seconds} s at ${resolution}: ${code}${error instanceof Error ? error.message : String(error)}`);
        } finally {
            abort.current = null;
            setStatus("");
            setBusy(false);
        }
    };

    return <Screen>
        <Title>Render check</Title>
        <Text style={{ color: theme.textMuted }}>
            Renders made-up stories on this phone (10 s shots, stills, voice lines, captions, music). Keep the app open while it runs.
        </Text>
        <PrimaryButton label="Check the engine" onPress={() => void environment()} disabled={busy} variant="secondary" />
        <Row style={{ flexWrap: "wrap", gap: space.sm }}>
            {RUNS.map(([seconds, resolution]) => <PrimaryButton key={`${seconds}-${resolution}`} label={`${seconds} s · ${resolution}`}
                onPress={() => void run(seconds, resolution)} disabled={busy} />)}
        </Row>
        {busy ? <PrimaryButton label="Cancel" onPress={() => abort.current?.abort()} variant="secondary" tone="danger" /> : null}
        {status ? <Text style={{ color: theme.text, fontWeight: "600" }}>{status}</Text> : null}
        <Text selectable style={{ color: theme.text, fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }), fontSize: 12 }}>
            {log.join("\n")}
        </Text>
        {log.length ? <PrimaryButton label="Copy results" onPress={() => void Clipboard.setStringAsync(log.join("\n"))} variant="secondary" /> : null}
        {video ? <ClipPlayer url={video.uri} aspectRatio={video.aspect} label="Rendered video" sound /> : null}
    </Screen>;
}
