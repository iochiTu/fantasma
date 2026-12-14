import { callScripts } from "@infinite-canvas/plugin-sdk/builtin";
import { builtinPlugin } from "@workbench/lib/plugins/registry";
import { t } from "@workbench/lib/i18n";
import { CLOUD_SCRIPT_IDS } from "./channels";

/** Never run: the cloud model adapter handles every call from the Fantasmai channel before scripts are used. */
const SOURCE = `throw new Error("Fantasmai models run on the Fantasmai API, not in the browser.");`;

/**
 * Chat and the create agent run their tool loop in the browser (upstream's runTextAgent, AI SDK) against
 * the API's OpenAI-compatible /v1/chat/completions; the cloud adapter's fetchText signs those requests.
 * Plain text calls never reach the script: the cloud adapter's generateText handles them.
 */
const TEXT_SOURCE = `async function main(params) {
    if (!params.tools) throw new Error("Fantasmai text models run on the Fantasmai API, not in the browser.");
    return params.utils.runTextAgent("chat-completions");
}`;

/**
 * The call scripts the Fantasmai channel's models select. The workbench requires every model to have one
 * before it will generate; these are read-only and shown as "Fantasmai" in the channel settings.
 */
export function registerCloudScripts() {
    for (const capability of ["image", "video", "audio", "text"] as const) {
        builtinPlugin.extensions.contribute(callScripts, {
            id: CLOUD_SCRIPT_IDS[capability],
            value: { name: t(`workbench:cloud.models.scripts.${capability}`), description: t("workbench:cloud.models.scripts.description"), capability, source: capability === "text" ? TEXT_SOURCE : SOURCE },
        });
    }
}
