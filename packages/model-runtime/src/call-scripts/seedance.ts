import { createVideoProtocolScript } from "./video-template.js";

export const seedanceScripts = [createVideoProtocolScript(
    "seedance-video",
    "Seedance video",
    "/api/v3",
    "POST {root}/contents/generations/tasks\nDoubao / Volcano Ark; supports first/last frames and multi-media reference.",
    { logo: "/icons/doubao.svg" },
    {
        query: String.raw`if (taskId) {
    const endpoint = root + "/contents/generations/tasks";
    const state = await utils.request({
        method: "get",
        url: endpoint + "/" + encodeURIComponent(taskId),
        headers,
    });
    if (state.status === "succeeded" && state.content?.video_url) {
        return {
            status: "completed",
            result: { url: state.content.video_url },
        };
    }
    if (["queued", "running"].includes(state.status)) {
        return { status: "pending" };
    }
    return { status: "failed" };
}`,
        create: String.raw`const endpoint = root + "/contents/generations/tasks";
const referenceMode = options.mode === "reference" || videos.length > 0 || audios.length > 0;
// Workspace files (asset://images/... or asset://media/...) are converted before sending; any other asset:// is an Ark asset ID and is passed through as is.
const isProviderAsset = (url) => url.startsWith("asset:") && !/^asset:\/\/(images|media)\//.test(url);
const content = [{
    type: "text",
    text: prompt,
}];
for (const [index, image] of images.entries()) {
    content.push({
        type: "image_url",
        image_url: {
            url: isProviderAsset(image) ? image
                : /^https?:/.test(image) ? await utils.toPublicUrl(image) : await utils.toDataUrl(image),
        },
        role: referenceMode ? "reference_image" : index === 0 ? "first_frame" : "last_frame",
    });
}
for (const video of videos) {
    content.push({
        type: "video_url",
        video_url: {
            url: isProviderAsset(video) ? video : await utils.toPublicUrl(video),
        },
        role: "reference_video",
    });
}
for (const audio of audios) {
    content.push({
        type: "audio_url",
        audio_url: {
            url: isProviderAsset(audio) ? audio
                : /^https?:/.test(audio) ? await utils.toPublicUrl(audio) : await utils.toDataUrl(audio),
        },
        role: "reference_audio",
    });
}
const created = await utils.request({
    method: "post",
    url: endpoint,
    headers,
    data: {
        model,
        content,
        duration: Number(options.seconds),
        resolution: options.resolution,
        ratio: images.length && !referenceMode ? "adaptive" : options.ratio,
        generate_audio: options.generateAudio,
        watermark: options.watermark,
    },
});
return { id: created.id };`,
    },
)];
