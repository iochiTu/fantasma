import {
    isAppStoryId, shotClipRunning, shotNeedsKeyframe, shotNeedsVoice, shotVoice, shotVoiceLine, storyShots, storyVoice, takeIsRunning,
    type Character, type Location, type Shot, type StoryRecord, type Take,
} from "@fantasmai/contracts";

/**
 * A story as agents read it (mcp-stories.ts). The API's own record lists every take of everything with signed links, which for a
 * real story is several times what an assistant accepts from one tool. This leaves out what is empty or at its default, names files by asset
 * id only and fields as the tools take them, and says what is still missing, what it costs and what to do next.
 */

/** Above this many shots a whole-story view shortens their texts; get_story with sceneId gives a scene in full. */
const LONG_STORY_SHOTS = 60;
const SHORT_TEXT = 120;

const cut = (value: string, long: boolean) => long && value.length > SHORT_TEXT ? `${value.slice(0, SHORT_TEXT - 1)}…` : value;

/** Without the fields that say nothing. */
function filled<T extends Record<string, unknown>>(value: T): Partial<T> {
    return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== "" && item !== false && !(Array.isArray(item) && !item.length))) as Partial<T>;
}

/** How long a shot plays as it is now: its clip (or the part of it kept), else its still, held until its line has been said. */
const playedSec = (shot: Shot) => shot.clipAssetId ? shot.clipTrim ? shot.clipTrim.endSec - shot.clipTrim.startSec : shot.clipSec ?? shot.durationSec : Math.max(shot.durationSec, shot.voiceSec ?? 0);

const round = (seconds: number) => Math.round(seconds * 10) / 10;
const count = (amount: number, one: string, many: string) => `${amount} ${amount === 1 ? one : many}`;
const unread = (amount: number) => `${count(amount, "line isn't", "lines aren't")} read yet: make_story_takes kind "voice".`;

const failed = (takes: Take[]) => takes[0]?.status === "failed" || undefined;
const others = (takes: Take[], chosen?: string) => takes.flatMap((take) => take.assetId && take.assetId !== chosen ? [take.assetId] : []);

/** What would sound wrong in the finished video although every file is there. */
function shotProblem(story: StoryRecord, shot: Shot): string | undefined {
    const speakers = new Set([...(shot.dialogue ?? "").matchAll(/^\s*([^:：\n]{1,40})[:：]/gm)].map((match) => match[1]!.trim().toLowerCase()));
    const voice = shotVoice(story, shot);
    const mixed = speakers.size > 1 || (shot.voiceover?.trim() && shot.dialogue?.trim() && voice !== storyVoice(story));
    return [
        ...(mixed ? [`Everything said in one shot is read in one voice (here ${voice}). Give each speaker, and the narrator, a shot of their own.`] : []),
        ...(shot.clipAssetId && shot.voiceSec && shot.voiceSec > playedSec(shot) + 0.2
            ? [`Its line takes ${round(shot.voiceSec)} s but the clip plays ${round(playedSec(shot))} s, so the end of the line is cut off. ${
                // Asking for a longer clip only helps where a longer one can come.
                shot.clipTrim ? "Play more of the clip (clipTrim), or shorten the line and read it again."
                    : (shot.clipSec ?? 0) < shot.durationSec - 0.5 ? `The clip is shorter than the ${shot.durationSec} s of the shot: shorten the line and read it again, use a longer video${isAppStoryId(story.id) ? "" : ", or delete_asset the clip to hold its still for as long as the line"}.`
                        : "Shorten the line and read it again, or make the shot longer and its clip again."}`] : []),
    ].join(" ") || undefined;
}

function viewShot(story: StoryRecord, shot: Shot, { long = false, takes = false } = {}) {
    const names = new Map(story.cast.map((item) => [item.id, item.name]));
    return filled({
        id: shot.id, description: cut(shot.description, long), camera: shot.camera, durationSec: shot.durationSec, characters: shot.characterIds.map((id) => names.get(id) ?? id),
        dialogue: cut(shot.dialogue ?? "", long), voiceover: cut(shot.voiceover ?? "", long), voice: shotVoiceLine(shot) ? shotVoice(story, shot) : undefined,
        transition: shot.transition === "cut" ? undefined : shot.transition, hidden: shot.hidden,
        keyframeAssetId: shot.keyframeAssetId, voiceAssetId: shot.voiceAssetId, voiceSec: shot.voiceSec, clipAssetId: shot.clipAssetId, clipSec: shot.clipSec, clipTrim: shot.clipTrim,
        making: [...(shot.takes.some(takeIsRunning) ? ["keyframe"] : []), ...(shot.voiceTakes.some(takeIsRunning) ? ["voice"] : []), ...(shotClipRunning(shot) ? ["clip"] : [])],
        failed: [...(failed(shot.takes) ? ["keyframe"] : []), ...(failed(shot.voiceTakes) ? ["voice"] : []), ...(failed(shot.clipTakes) ? ["clip"] : [])],
        problem: shotProblem(story, shot),
        ...(takes ? { otherKeyframes: others(shot.takes, shot.keyframeAssetId), otherClips: others(shot.clipTakes, shot.clipAssetId) } : {}),
    });
}

/** Made but not picked: shots don't follow them until they are in refAssetIds. */
const unusedSheets = (item: Character | Location) => item.takes.flatMap((take) => take.assetId && !item.refAssetIds.includes(take.assetId) ? [take.assetId] : []);

function viewPerson(item: Character | Location) {
    return filled({
        id: item.id, name: item.name, description: item.description, voice: "voiceId" in item ? item.voiceId : undefined, refAssetIds: item.refAssetIds, locked: item.locked,
        unusedSheets: unusedSheets(item),
        making: item.takes.some(takeIsRunning) ? ["sheet"] : undefined,
        failed: failed(item.takes) ? ["sheet"] : undefined,
    });
}

const viewVideo = (take: Take | undefined) => take && filled({ status: take.status, assetId: take.assetId, onUsersComputer: take.renderedOn === "device" });

/** A shot whose clip is still to be made: it has none, and none is being made. It may need its keyframe first. */
export const shotNeedsClip = (shot: Shot) => !shot.clipAssetId && !shotClipRunning(shot);

export function missingShots(story: StoryRecord) {
    const shots = storyShots(story);
    return { keyframes: shots.filter(shotNeedsKeyframe), voiceLines: shots.filter(shotNeedsVoice), clips: shots.filter(shotNeedsClip) };
}

/** What to do next, in the order that wastes the fewest credits: words first, then looks, stills, voices, and clips last. */
export function nextStep(story: StoryRecord): string {
    const problems = storyShots(story).filter((shot) => shotProblem(story, shot));
    const step = isAppStoryId(story.id) ? stepInApp(story) : plannedStep(story);
    return problems.length ? `First look at "problem" in ${problems.length === 1 ? "shot" : "shots"} ${problems.map((shot) => shot.id).join(", ")}: fix it, or ask the user. Then: ${step}` : step;
}

/** The same for a story of the user's browser: there one tool makes everything (run_app_project). */
function stepInApp(story: StoryRecord): string {
    const shots = storyShots(story), { keyframes, voiceLines, clips } = missingShots(story), run = (rest = "") => `run_app_project with id "${story.id}"${rest}`;
    if (shots.some((shot) => [...shot.takes, ...shot.voiceTakes, ...shot.clipTakes].some(takeIsRunning)) || (story.render && takeIsRunning(story.render))) return `Being made in the browser: read_app_project with id "${story.id}" and waitSeconds 45 until making is 0.`;
    if (!shots.length) return "Write the script yourself with save_story_script (free): characters, places, and scenes with their shots.";
    const looks = story.cast.filter((item) => !item.refAssetIds.length), all = keyframes.length === shots.length;
    if (all && looks.length) return `Show the user the script and the price (${run()} without maxCredits names it). So that ${looks.map((item) => item.name).join(", ")} look${looks.length > 1 ? "" : "s"} the same in every shot: generate_image one sheet each, and put its a_… id in refAssetIds with update_story_cast. Then ${run(" and make [\"pictures\"]")}, and look at them.`;
    if (keyframes.length || voiceLines.length || clips.length) return `Still to be made: ${count(keyframes.length, "picture", "pictures")}, ${count(voiceLines.length, "voice line", "voice lines")}, ${count(clips.length, "clip", "clips")}. ${run()} makes it all and joins the video; it names the price first. A shot without a clip shows its picture, slowly zooming, so make ["pictures","voices","video"] is a far cheaper video.`;
    if (!story.render?.assetId) return `Everything is made: ${run(" and make [\"video\"]")} joins it.`;
    return `There is a finished video, in the web app's Library: view_app_project with id "${story.id}" and ids ["video"] shows it. A shot whose description you changed is made again with its id in ids, and the video joined anew; after other changes, make ["video"] does.`;
}

function plannedStep(story: StoryRecord): string {
    const shots = storyShots(story);
    const missing = missingShots(story);
    const running = story.batches.find((batch) => batch.status === "running");
    if (running) return `Being made: ${running.kind}s, ${running.done} of ${running.total} done. Wait with get_generation, id "${running.id}".`;
    if (!story.scenes.length) return "Write the script: save_story_script with one you write yourself (free), or draft_story_script (a few credits).";
    const empty = story.scenes.filter((scene) => !scene.shots.length);
    if (empty.length) return `${count(empty.length, "scene has", "scenes have")} no shots: add them with save_story_script (free), or draft_story_shots for scene ${empty[0]!.id}.`;
    if (missing.keyframes.length) {
        // A sheet nobody picked: none of its sheets is in use, so the newest was made for the shots still to be drawn.
        const unused = [...story.cast, ...story.locations].filter((item) => unusedSheets(item).length && !item.takes.some((take) => take.assetId && item.refAssetIds.includes(take.assetId)));
        if (unused.length) return `${unused.map((item) => item.name).join(", ")} ${unused.length > 1 ? "have sheets" : "has a sheet"} that no shot follows yet: look with view_files, then pick with update_story_cast refAssetIds.`;
        const looks = story.cast.filter((item) => !item.refAssetIds.length && !item.takes.some(takeIsRunning));
        const { preset, palette, lighting, lens, refAssetIds } = story.style;
        const plain = !palette && !lighting && !lens && !refAssetIds.length;
        if (missing.keyframes.length === shots.length && (looks.length || plain)) return [
            "Show the user the script and what it will cost (missingCredits).",
            ...(plain ? [`Set the look before any picture is made: update_story with stylePreset (now "${preset}"), palette, lighting, lens.`] : []),
            ...(looks.length ? [`So ${looks.map((item) => item.name).join(", ")} look${looks.length > 1 ? "" : "s"} the same in every shot: make_story_sheet for each, then pick it with update_story_cast refAssetIds.`] : []),
            "Then make_story_takes kind \"keyframe\".",
        ].join(" ");
        // A shot that will play a local file (a title card, say) never gets one, so the rest is said too.
        return [
            `${missing.keyframes.length} of ${count(shots.length, "shot", "shots")} ${missing.keyframes.length === 1 ? "has" : "have"} no keyframe: make_story_takes kind "keyframe" (tell the user the price first: missingCredits), unless your own video will play there.`,
            ...(missing.voiceLines.length ? [unread(missing.voiceLines.length)] : []),
            ...(missing.clips.length ? [`${count(missing.clips.length, "clip is", "clips are")} still to be made, after the stills are agreed on.`] : []),
        ].join(" ");
    }
    if (missing.voiceLines.length) return unread(missing.voiceLines.length);
    if (missing.clips.length) return `Everything but ${count(missing.clips.length, "clip", "clips")} is made. Clips cost the most, so check the stills (view_files) or render_story_animatic with the user first, then make_story_takes kind "clip". A shot without a clip shows its still, slowly zooming, so render_story works before they are made.`;
    if (shots.some((shot) => [...shot.takes, ...shot.voiceTakes, ...shot.clipTakes].some(takeIsRunning))) return "Something is still being made (see \"making\"): wait with get_generation on its job.id (list_generations finds it).";
    if (story.render && takeIsRunning(story.render)) return "The video is being joined: wait with get_generation on the job.id render_story gave (list_generations finds it).";
    if (!story.render?.assetId && story.render?.renderedOn !== "device") return "Everything is made: render_story.";
    return `There is a finished video${story.render.assetId ? " (render.assetId; list_files with that id gives its link)" : " on the user's computer, in the web app's Library"}. After changes, render_story makes a new one.`;
}

export type StoryCredits = Record<keyof ReturnType<typeof missingShots>, number | null>;

/** The story without its people, places and shots: enough after a change to one of them. */
function viewSummary(story: StoryRecord, credits: StoryCredits) {
    const shots = storyShots(story), missing = missingShots(story);
    const { captionStyle, captions, preset, negative, ...style } = story.style;
    return {
        id: story.id, title: story.title, aspectRatio: story.aspect, contentLocale: story.contentLocale,
        targetSec: story.targetSec, lengthSec: round(shots.reduce((sum, shot) => sum + (shot.hidden ? 0 : playedSec(shot)), 0)),
        style: { preset, ...filled({ ...style, avoid: negative }), ...(captions === false ? { captions: false } : captionStyle ? { captionStyle } : {}) },
        missing: { keyframes: missing.keyframes.length, voiceLines: missing.voiceLines.length, clips: missing.clips.length },
        ...(Object.values(credits).some((value) => value !== 0) ? { missingCredits: credits } : {}),
        ...filled({ animatic: viewVideo(story.animatic), render: viewVideo(story.render) }),
        spentCredits: story.spentCredits,
        next: nextStep(story),
    };
}

export function viewStory(story: StoryRecord, { credits, sceneId, takes = false }: { credits: StoryCredits; sceneId?: string; takes?: boolean }) {
    const long = !sceneId && storyShots(story).length > LONG_STORY_SHOTS;
    const { id, title, ...rest } = viewSummary(story, credits);
    return {
        id, title, idea: cut(story.idea, long), ...filled({ logline: story.logline }),
        cast: story.cast.map(viewPerson), locations: story.locations.map(viewPerson),
        ...(long ? { note: "Long story: shot texts are shortened here. Read a scene in full with get_story sceneId." } : {}),
        scenes: story.scenes.map((scene) => sceneId && scene.id !== sceneId
            ? { id: scene.id, title: scene.title, shots: `${scene.shots.length} shots, not shown` }
            : { id: scene.id, title: scene.title, ...filled({ summary: cut(scene.summary, long), locationId: scene.locationId }), shots: scene.shots.map((shot) => viewShot(story, shot, { long, takes })) }),
        ...rest,
    };
}

/** After a change to one thing: that thing as it is now, and where the story stands. */
export function viewChange(story: StoryRecord, credits: StoryCredits, changed: { shotId?: string; person?: (item: Character | Location) => boolean } = {}) {
    const shot = changed.shotId ? storyShots(story).find((item) => item.id === changed.shotId) : undefined;
    const person = changed.person ? [...story.cast, ...story.locations].find(changed.person) : undefined;
    return { ...(shot ? { shot: viewShot(story, shot) } : {}), ...(person ? { person: viewPerson(person) } : {}), story: viewSummary(story, credits) };
}
