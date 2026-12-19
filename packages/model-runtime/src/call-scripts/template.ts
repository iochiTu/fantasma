import type { ModelCapability } from "@infinite-canvas/shared/models";

const optionDocs: Record<ModelCapability, string[]> = {
    image: [
        "@param {string|undefined} params.options.size Image size in pixels, such as 1024x1024; unset when automatic",
        "@param {string|undefined} params.options.ratio Original image ratio, such as 16:9 or 1024:768; the script converts it to ratios the protocol supports",
        "@param {string|undefined} params.options.resolution Preset image resolution tier, such as 1K, 2K or 4K; unset for custom sizes, which the script derives as needed",
        "@param {string|undefined} params.options.quality Image quality",
        "@param {number} params.options.count Number of images to generate",
        "@param {string|undefined} params.options.background transparent means a transparent background",
    ],
    video: [
        "@param {string} params.options.mode frames for first/last frame; reference for multi-media reference",
        "@param {string} [params.options.operation] lip-sync for explicit audio-driven video dubbing on Vidu",
        "@param {string} params.options.seconds Video length in seconds",
        "@param {string|null} params.options.size Video size in pixels; null when automatic",
        "@param {string} params.options.resolution Video resolution, such as 720p or 1080p",
        "@param {string} params.options.ratio Video aspect ratio, such as 16:9",
        "@param {boolean} params.options.generateAudio Whether to generate audio",
        "@param {boolean} params.options.watermark Whether to add a watermark",
    ],
    text: [
        "@param {object|undefined} params.tools Canvas tools used by chat; when present, messages use the AI SDK ModelMessage format",
        "@param {function(string, object=):Promise<object>} params.utils.runTextAgent returns {text,messages} using the responses / chat-completions / anthropic / gemini protocol and keeps the tool call context; the second argument provides protocol-specific providerOptions and maxOutputTokens",
    ],
    audio: [
        "@param {string} params.options.voice Voice",
        "@param {string} params.options.format Audio format",
        "@param {string} params.options.speed Speech speed",
        "@param {string} params.options.instructions Reading style instructions",
    ],
};

const results: Record<ModelCapability, string> = {
    image: "@returns {Promise<Array<string|{url:string}|{b64_json:string}>>} An array of image URLs / data URLs, or of objects with url / b64_json",
    video: "@returns {Promise<object|string|Blob>} Creating returns {id}; checking returns {status:'pending'|'failed'} or {status:'completed',result:{url}}; a synchronous result may also return a URL / Blob",
    text: "@returns {Promise<string|{text:string,messages:Array<object>}>} Plain text returns a string; tool mode returns the runTextAgent result",
    audio: "@returns {Promise<Blob|string|object>} An audio Blob, URL, data URL, Base64 or {url} / {b64_json}",
};

const destructuring: Record<ModelCapability, string> = {
    image: `const { model, prompt, images, options, utils } = params;
const {
    size,
    ratio,
    resolution,
    quality,
    count,
    background,
} = options;`,
    video: `const {
    model,
    prompt,
    images,
    videos,
    audios,
    taskId,
    options,
    utils,
} = params;
const {
    mode,
    seconds,
    size,
    resolution,
    ratio,
    generateAudio,
    watermark,
} = options;`,
    text: `const {
    model,
    messages,
    systemPrompt,
    reasoningEffort,
    utils,
} = params;`,
    audio: `const { model, prompt, options, utils } = params;
const {
    voice,
    format,
    speed,
    instructions,
} = options;`,
};

/**
 * 内置源码与新建模板使用同一份参数注释，扩展参数时只维护这里。
 */
export function createCallScriptSource(capability: ModelCapability, body = `${destructuring[capability]}\n\n// Call the service here and return the result; helpers are available as utils.xxx.\nthrow new Error("SCRIPT_NOT_IMPLEMENTED");`) {
    const lines = [
        "The app calls main(params), so don't call it yourself; destructure params as needed, and new parameters won't break existing code.",
        "Put each field of request config and bodies on its own line and indent nested objects; split long conditions, loops and call chains across lines.",
        "@param {object} params All parameters for this call",
        "@param {'image'|'video'|'text'|'audio'} params.capability Current purpose",
        "@param {string} params.model Model name, without the channel prefix",
        "@param {string} params.baseUrl Channel base URL",
        "@param {string} params.apiKey Channel key; never hard-code it in the source",
        "@param {string} params.prompt This call's prompt; for images it already includes the system prompt",
        "@param {string} params.systemPrompt Original system prompt",
        "@param {string} params.reasoningEffort Text reasoning effort; auto means automatic",
        "@param {string[]} params.images Original links of reference images (http / blob / data URL), in input order",
        "@param {string[]} params.videos Original links of reference videos (http / blob / data URL), in input order",
        "@param {string[]} params.audios Original links of reference audio (http / blob / data URL), in input order",
        "Media isn't downloaded or converted in advance; when you need a file or Base64, call utils.toBlob / utils.toDataUrl in the script.",
        "@param {Array<{role:string,content:string|Array<object>}>} params.messages Text conversation messages, including system messages",
        "@param {string|undefined} params.taskId Unset when creating a video; when checking, the id returned at creation",
        "@param {AbortSignal|undefined} params.signal Abort signal; requests made through utils carry it automatically",
        "@param {object} params.options Generation settings for the current purpose; empty when checking a video task",
        ...optionDocs[capability],
        "@param {object} params.utils Helpers; every request automatically uses the channel proxy and abort signal",
        "@param {object} params.utils.http Request methods that automatically use the channel key",
        "@param {function(string, object=, object=):Promise<unknown>} params.utils.http.post post(path, body, {headers,params,responseType}), with automatic Bearer auth; paths get /v1 unless the base URL already ends in a version",
        "@param {function(string, object=):Promise<unknown>} params.utils.http.get get(path, {headers,params,responseType}), with automatic Bearer auth; paths get /v1 unless the base URL already ends in a version",
        "@param {function(string):string} params.utils.http.url url(path), builds a request URL, adding /v1 unless the base URL already ends in a version",
        "@param {function(object):Promise<unknown>} params.utils.request request({method,url,headers,data,params,responseType,timeout}); set auth yourself; relative URLs don't get /v1",
        "@param {function(object, function):Promise<void>} params.utils.stream stream({url,headers,data}, onEvent), reads SSE / JSON events one by one; set auth yourself",
        "@param {(function(string):void)|undefined} params.utils.onDelta For text; pass the full text so far",
        "@param {function(function, function, object=):Promise<unknown>} params.utils.poll poll(request, extract, {intervalMs,timeoutMs}); keeps polling while extract returns null / undefined / false; defaults to a 2500ms interval and a 300000ms timeout",
        "@param {function(number):Promise<void>} params.utils.sleep sleep(ms), an abortable wait",
        "@param {function(string|Blob):Promise<Blob>} params.utils.toBlob Converts a URL / data URL / File to a Blob",
        "@param {function(string|Blob):Promise<string>} params.utils.toDataUrl Converts a URL / Blob / File to a data URL",
        "@param {function(string|Blob):Promise<string>} params.utils.toPublicUrl Returns existing public URLs as is; other media is uploaded to the S3-compatible object storage in settings and a public link is returned; asks you to complete the settings when it isn't configured",
        "@param {function(string):Promise<string[]>} params.utils.markdownImages Extracts image links from Markdown (including reference-style images)",
        "@param {function(string):Promise<string[]>} params.utils.markdownLinks Extracts plain links from Markdown (including reference-style links and autolinks)",
        results[capability],
    ];
    return ["/**", ...lines.map((line) => ` * ${line}`), " */", "async function main(params) {", ...body.split("\n").map((line) => line ? `    ${line}` : ""), "}"].join("\n");
}
