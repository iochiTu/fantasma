import { callScripts } from "@infinite-canvas/plugin-sdk/builtin";
import { builtinPlugin } from "@workbench/lib/plugins/registry";
import { t } from "@workbench/lib/i18n";
import { CLOUD_SCRIPT_IDS } from "./channels";

/** Never run: the cloud model adapter handles every call from the Fantasmai channel before scripts are used. */
const SOURCE = `throw new Error("Fantasmai models run on the Fantasmai API, not in the browser.");`;

/**
 * The call scripts the Fantasmai channel's models select. The workbench requires every model to have one
 * before it will generate; these are read-only and shown as "Fantasmai" in the channel settings.
 */
export function registerCloudScripts() {
    for (const capability of ["image", "video"] as const) {
        builtinPlugin.extensions.contribute(callScripts, {
            id: CLOUD_SCRIPT_IDS[capability],
            value: { name: t(`workbench:cloud.models.scripts.${capability}`), description: t("workbench:cloud.models.scripts.description"), capability, source: SOURCE },
        });
    }
}
