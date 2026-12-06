import type { CameraLayoutParametersProps } from "../api/camera-layouts";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import type { OrbitOptions } from "./orbit";
import { useT } from "../i18n";

export function OrbitParameters({ scene, value, onChange }: CameraLayoutParametersProps<OrbitOptions>) {
    const t = useT();
    return <div className="space-y-3 text-sm">
        <label className="grid gap-1">{t("orbit.target")}
            <Select value={value.targetObjectId ?? ""} onValueChange={targetObjectId => onChange({ ...value, targetObjectId })}>
                <SelectTrigger className="w-full" aria-label={t("orbit.target")}><SelectValue placeholder={t("orbit.chooseTarget")} /></SelectTrigger>
                <SelectContent>{scene.objects.filter(object => object.visible && object.focusTarget).map(object => <SelectItem key={object.id} value={object.id}>{object.name}</SelectItem>)}</SelectContent>
            </Select>
        </label>
        {(["distance", "height", "count"] as const).map((field) => <label key={field} className="grid gap-1">{t(`orbit.${field}`)}
            <Input type="number" step={field === "count" ? 1 : "any"} value={value[field] ?? ""} onChange={event => onChange({ ...value, [field]: event.currentTarget.value === "" ? undefined : event.currentTarget.valueAsNumber })} />
        </label>)}
    </div>;
}
