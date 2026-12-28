/** `fast` suits clear speech and long videos; `accurate` hears names, accents and other languages better, at less than half the speed. */
export const SPEECH_QUALITIES = ["fast", "accurate"] as const;
export type SpeechQuality = (typeof SPEECH_QUALITIES)[number];

export type SpeechFile = { path: string; bytes: number; sha256: string };
export type SpeechModel = { id: string; url: string; files: readonly SpeechFile[] };

/** Exact versions: a changed file is refused by its hash. OpenAI's Whisper (Apache-2.0) in ONNX form. */
export const SPEECH_MODELS: Record<SpeechQuality, SpeechModel> = {
    fast: {
        id: "whisper-base",
        url: "https://huggingface.co/onnx-community/whisper-base_timestamped/resolve/608c49e61301901684bc36cac8f74b95ff6b5a8e/",
        files: [
            { path: "config.json", bytes: 2243, sha256: "f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b" },
            { path: "generation_config.json", bytes: 3832, sha256: "61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0" },
            { path: "preprocessor_config.json", bytes: 339, sha256: "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d" },
            { path: "tokenizer.json", bytes: 2480466, sha256: "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566" },
            { path: "tokenizer_config.json", bytes: 282682, sha256: "2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573" },
            { path: "onnx/encoder_model_quantized.onnx", bytes: 23159167, sha256: "2714484ebe1bae7c1646e8eadb768bb9d415cf11763466d21f23039a29c62e6f" },
            { path: "onnx/decoder_model_merged_quantized.onnx", bytes: 53712708, sha256: "cf9a8d5bcddc0917a0078135b484cedcaf44f28909cd91910abd29dced9171db" },
        ],
    },
    accurate: {
        id: "whisper-small",
        url: "https://huggingface.co/onnx-community/whisper-small_timestamped/resolve/65caa70f294b46e1c33ff820aae6b16d048ab818/",
        files: [
            { path: "config.json", bytes: 2227, sha256: "457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18" },
            { path: "generation_config.json", bytes: 3893, sha256: "f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0" },
            { path: "preprocessor_config.json", bytes: 339, sha256: "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d" },
            { path: "tokenizer.json", bytes: 2480466, sha256: "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566" },
            { path: "tokenizer_config.json", bytes: 282683, sha256: "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce" },
            { path: "onnx/encoder_model_quantized.onnx", bytes: 92240498, sha256: "9f5635b596e6084045c7426ca6f6f99db8ce606ea895397c3b4a3c0aa3f9b070" },
            { path: "onnx/decoder_model_merged_quantized.onnx", bytes: 156795750, sha256: "c831996a6d5a535cf17447b0d7ecc36da6b72696e6fb906852ba6136b9199abb" },
        ],
    },
};

export const modelBytes = (quality: SpeechQuality) => SPEECH_MODELS[quality].files.reduce((sum, file) => sum + file.bytes, 0);

const hosted = (model: SpeechModel, host?: string) => (host ? `${host.replace(/\/+$/, "")}/${model.id}/` : model.url);

/** Where a model's files are: at their source, or copied to `<host>/<model id>/` on a server of our own. */
export function modelUrl(quality: SpeechQuality, host?: string): string {
    return hosted(SPEECH_MODELS[quality], host);
}

/** Finds faces: Google's BlazeFace, as published for MediaPipe (Apache-2.0). */
export const FACE_MODEL: SpeechModel = {
    id: "blaze-face",
    url: "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/",
    files: [{ path: "blaze_face_short_range.tflite", bytes: 229746, sha256: "b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f" }],
};
export const faceModelUrl = (host?: string) => hosted(FACE_MODEL, host);

/** Knows 521 everyday sounds: Google's YAMNet, as published for MediaPipe (Apache-2.0). */
export const SOUND_MODEL: SpeechModel = {
    id: "yamnet",
    url: "https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/",
    files: [{ path: "yamnet.tflite", bytes: 4126810, sha256: "4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf" }],
};
export const soundModelUrl = (host?: string) => hosted(SOUND_MODEL, host);

/** Languages Whisper can write down (its codes). Chinese is offered in both scripts, as `zh-Hans` and `zh-Hant`. */
export const SPEECH_LANGUAGES = [
    "en", "es", "pt", "ja", "zh-Hans", "zh-Hant",
    "af", "ar", "az", "be", "bg", "bn", "bs", "ca", "cs", "cy", "da", "de", "el", "et", "fa", "fi", "fr", "gl", "gu", "he", "hi", "hr", "hu", "hy",
    "id", "is", "it", "ka", "kk", "km", "kn", "ko", "lt", "lv", "mk", "ml", "mr", "ms", "ne", "nl", "no", "pa", "pl", "ro", "ru", "sk", "sl", "sq", "sr", "sv", "sw", "ta", "te", "th", "tl", "tr", "uk", "ur", "vi",
] as const;
export type SpeechLanguage = (typeof SPEECH_LANGUAGES)[number];
/** The language of a code as other tools write it: "pt-BR" is heard as Portuguese, "zh" or "zh-CN" as Mandarin written in simplified characters. */
export function speechLanguage(code: string): SpeechLanguage | undefined {
    const wanted = code.trim().toLowerCase(), exact = SPEECH_LANGUAGES.find((language) => language.toLowerCase() === wanted);
    if (exact) return exact;
    if (/^zh\b/.test(wanted)) return /hant|tw|hk|mo/.test(wanted) ? "zh-Hant" : "zh-Hans";
    return SPEECH_LANGUAGES.find((language) => language === wanted.split(/[-_]/)[0]);
}
export const isSpeechLanguage = (value: string): value is SpeechLanguage => (SPEECH_LANGUAGES as readonly string[]).includes(value);
