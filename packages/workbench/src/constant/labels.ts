import { t } from "@workbench/lib/i18n";

// 标签在读取时翻译，跟随界面语言切换。
export const modelCapabilityLabels: Record<string, string> = {
    get image() { return t("workbench:labels.capability.image"); },
    get video() { return t("workbench:labels.capability.video"); },
    get text() { return t("workbench:labels.capability.text"); },
    get audio() { return t("workbench:labels.capability.audio"); },
};

export const assetKindLabels: Record<string, string> = {
    get text() { return t("workbench:labels.kind.text"); },
    get image() { return t("workbench:labels.kind.image"); },
    get video() { return t("workbench:labels.kind.video"); },
    get audio() { return t("workbench:labels.kind.audio"); },
};

export const generationLevelLabels: Record<string, string> = {
    get auto() { return t("workbench:labels.level.auto"); },
    get low() { return t("workbench:labels.level.low"); },
    get medium() { return t("workbench:labels.level.medium"); },
    get high() { return t("workbench:labels.level.high"); },
    get xhigh() { return t("workbench:labels.level.xhigh"); },
    get max() { return t("workbench:labels.level.max"); },
};
