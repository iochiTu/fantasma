import type { SpeechVoice } from "@fantasmai/contracts";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { storage } from "@workbench/services/storage/runtime";
import { BookmarkPlus, Trash2 } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { ShortCharacter, ShortProject, VoiceProfile } from "../store";
import type { Question } from "./ask-dialog";

export const VOICE_KEYS = {
    "calm-woman": "cloud.stories.voices.calmWoman",
    "wise-woman": "cloud.stories.voices.wiseWoman",
    "friendly-man": "cloud.stories.voices.friendlyMan",
    "deep-man": "cloud.stories.voices.deepMan",
    "patient-man": "cloud.stories.voices.patientMan",
} as const satisfies Record<SpeechVoice, string>;

const libraryKey = "fantasmai:shorts:voices";
const VoiceLibrary = createContext<{
    profiles: VoiceProfile[];
    pending: boolean;
    write: (items: VoiceProfile[]) => Promise<boolean>;
} | null>(null);

export function VoiceLibraryProvider({ children }: { children: ReactNode }) {
    const { t } = useTranslation("workbench");
    const [profiles, setProfiles] = useState<VoiceProfile[]>();
    const [saving, setSaving] = useState(false);
    useEffect(() => {
        let active = true;
        storage.state.getItem<VoiceProfile[]>(libraryKey).then((items) => {
            if (active) setProfiles(items ?? []);
        }).catch(() => {
            if (active) toast.error(t("cloud.shorts.voiceProfiles.failed"), workbenchMessageOptions.error);
        });
        return () => { active = false; };
    }, [t]);

    async function write(items: VoiceProfile[]) {
        setSaving(true);
        try {
            await storage.state.setItem(libraryKey, items);
            setProfiles(items);
            return true;
        } catch {
            toast.error(t("cloud.stories.saveFailed"), workbenchMessageOptions.error);
            return false;
        } finally {
            setSaving(false);
        }
    }
    return <VoiceLibrary.Provider value={{ profiles: profiles ?? [], pending: !profiles || saving, write }}>{children}</VoiceLibrary.Provider>;
}

function sameProfile(a: VoiceProfile, b?: VoiceProfile) {
    return a.name === b?.name && a.voice === b.voice && a.language === b.language;
}

export function VoiceProfileSelect({ value, cast, speakerId, disabled, onChange }: {
    value?: VoiceProfile;
    cast?: ShortCharacter[];
    speakerId?: string;
    disabled: boolean;
    onChange: (profile?: VoiceProfile, speakerId?: string) => void;
}) {
    const { t } = useTranslation("workbench");
    const { profiles } = useContext(VoiceLibrary)!;
    const speakers = cast?.filter((item) => item.voiceProfile);
    const speaker = speakers?.find((item) => item.id === speakerId);
    const choices = value && !profiles.some((item) => sameProfile(item, value)) ? [value, ...profiles] : profiles;
    const selected = speaker ? "speaker:" + speaker.id : value ? String(choices.findIndex((item) => sameProfile(item, value))) : "default";
    const label = (item: VoiceProfile) => [item.name, t(VOICE_KEYS[item.voice]), item.language].filter(Boolean).join(" · ");
    return <Select value={selected} disabled={disabled} onValueChange={(id) => {
        if (id.startsWith("speaker:")) onChange(undefined, id.slice("speaker:".length));
        else onChange(id === "default" ? undefined : choices[Number(id)]);
    }}>
        <SelectTrigger className="h-8 w-full min-w-0 text-xs" aria-label={t(cast ? "cloud.shorts.voiceProfiles.speaker" : "cloud.shorts.voiceProfiles.title")}>
            <SelectValue />
        </SelectTrigger>
        <SelectContent>
            <SelectItem value="default">{t(cast ? "cloud.shorts.voiceProfiles.narrator" : "cloud.shorts.voiceProfiles.none")}</SelectItem>
            {speakers?.map((item) => <SelectItem key={item.id} value={"speaker:" + item.id}>
                {item.name} · {item.voiceProfile!.name}
            </SelectItem>)}
            {choices.map((profile, index) => <SelectItem key={index} value={String(index)}>{label(profile)}</SelectItem>)}
        </SelectContent>
    </Select>;
}

export function ProjectVoices({ project, disabled, onChange, onAsk }: {
    project: ShortProject;
    disabled: boolean;
    onChange: (profile?: VoiceProfile) => void;
    onAsk: (question: Question) => void;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const { profiles, pending, write } = useContext(VoiceLibrary)!;
    const [name, setName] = useState("");
    const current = profiles.find((item) => sameProfile(item, project.voiceProfile));
    const save = () => {
        const profile = { name: name.trim(), voice: project.voice, language: project.voiceProfile?.language ?? project.contentLocale };
        const others = profiles.filter((item) => item.name.toLowerCase() !== profile.name.toLowerCase());
        const run = async () => {
            if (await write([profile, ...others])) {
                onChange(profile);
                setName("");
            }
        };
        if (others.length === profiles.length) return void run();
        onAsk({
            title: t("cloud.shorts.library.replace", { name: profile.name }),
            body: t("cloud.shorts.library.independent"),
            actions: [{ label: t("common:actions.save"), run }],
        });
    };
    return <div className="flex flex-col gap-2">
        <p className="text-xs font-medium">{t("cloud.shorts.voiceProfiles.title")}</p>
        <div className="flex min-w-0 items-center gap-1">
            <VoiceProfileSelect value={project.voiceProfile} disabled={disabled || pending} onChange={onChange} />
            {current && <Button type="button" variant="ghost" size="icon-sm" disabled={disabled || pending}
                aria-label={t("cloud.shorts.library.delete", { name: current.name })} onClick={() => onAsk({
                    title: t("cloud.shorts.library.delete", { name: current.name }),
                    body: t("cloud.shorts.library.independent"),
                    actions: [{ label: t("common:actions.delete"), run: () => void write(profiles.filter((item) => item !== current)) }],
                })}><Trash2 aria-hidden /></Button>}
        </div>
        <form className="flex items-center gap-2" onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && !disabled && !pending) save();
        }}>
            <Input disabled={disabled || pending} value={name} onChange={(event) => setName(event.target.value)}
                placeholder={t("cloud.shorts.voiceProfiles.name")} aria-label={t("cloud.shorts.voiceProfiles.name")} />
            <Button size="sm" variant="outline" type="submit" disabled={disabled || pending || !name.trim()}>
                <BookmarkPlus aria-hidden />{t("common:actions.save")}
            </Button>
        </form>
        <p className="text-xs text-muted-foreground">{t("cloud.shorts.voiceProfiles.hint", { language: project.voiceProfile?.language ?? project.contentLocale })}</p>
    </div>;
}
