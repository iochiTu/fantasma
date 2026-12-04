import "i18next";
import type { SourceResources } from "./resources";

// Typed translation keys: t("workbench:nav.canvas") is checked against locales/en at compile time.
declare module "i18next" {
    interface CustomTypeOptions {
        defaultNS: "common";
        resources: SourceResources;
    }
}
