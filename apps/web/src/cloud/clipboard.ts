import copy from "copy-to-clipboard";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { t } from "@workbench/lib/i18n";

/**
 * Copies text from a click, and says so when it can't. Some browsers refuse navigator.clipboard (in-app browsers such as
 * the Claude app's, embedded pages, a permission the user blocked), so copy-to-clipboard falls back to the copy command there.
 */
export async function copyText(value: string): Promise<boolean> {
    const copied = await copy(value).catch(() => false);
    if (!copied) toast.error(t("workbench:copyFailed"), workbenchMessageOptions.error);
    return copied;
}
