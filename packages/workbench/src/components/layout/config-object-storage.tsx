import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { useTranslation } from "react-i18next";
import type { ObjectStorageConfig } from "@infinite-canvas/shared/object-storage";
import { useWorkspaceConfigStore } from "@workbench/stores/use-workspace-config-store";
import { SettingsNetworkSwitch, SettingsPasswordInput } from "./settings-network-controls";
import "./config-network.css";

const fields: { key: Exclude<keyof ObjectStorageConfig, "forcePathStyle">; placeholder?: string; passwordAutoComplete?: string }[] = [
    { key: "endpoint", placeholder: "https://s3.example.com" },
    { key: "region", placeholder: "cn-beijing" },
    { key: "bucket" },
    { key: "publicBaseUrl", placeholder: "https://media.example.com" },
    { key: "accessKeyId", passwordAutoComplete: "off" },
    { key: "secretAccessKey", passwordAutoComplete: "new-password" },
];

export function ConfigObjectStorage() {
    const { t } = useTranslation(["workbench", "common"]);
    const storage = useWorkspaceConfigStore((state) => state.objectStorage);
    const update = useWorkspaceConfigStore((state) => state.updateObjectStorage);
    return (
        <div className="settings-network generation-workspace-controls">
            <p className="mb-4 text-sm opacity-65">{t("objectStorage.intro")}</p>
            <div className="grid gap-x-4 md:grid-cols-2">
                {fields.map(({ key, placeholder, passwordAutoComplete }) => {
                    const id = `object-storage-${key}`;
                    const label = t(`objectStorage.fields.${key}`);
                    return <div key={key} className="mb-6 min-w-0">
                        <label htmlFor={id} className="mb-2 block w-fit">{label}</label>
                        {passwordAutoComplete ? <SettingsPasswordInput id={id} label={label} value={storage[key]} autoComplete={passwordAutoComplete} onChange={(event) => void update(key, event.target.value)} />
                            : <Input id={id} className="settings-network-field" value={storage[key]} placeholder={placeholder} onChange={(event) => void update(key, event.target.value)} />}
                    </div>;
                })}
            </div>
            <label htmlFor="object-storage-path-style" className="mb-2 block w-fit">{t("objectStorage.pathStyle")}</label>
            <div className="flex min-h-8 items-center">
                <SettingsNetworkSwitch id="object-storage-path-style" aria-describedby="object-storage-path-hint" checked={storage.forcePathStyle} onCheckedChange={(checked) => void update("forcePathStyle", checked)} />
            </div>
            <p id="object-storage-path-hint" className="mb-6 min-h-6 text-muted-foreground">{t("objectStorage.pathStyleHint")}</p>
            <p className="text-sm opacity-65">{t("objectStorage.footer")}</p>
        </div>
    );
}
