import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { AtSign } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AssetImage } from "../../stories/media";
import { mentionable, SCRIPT_CHARS, SHOT_PROMPT_CHARS, visualScriptLine } from "../script";
import type { ShortCharacter } from "../store";

export function MentionTextarea({ value, cast, disabled, manual = false, onChange }: {
    value: string;
    cast?: ShortCharacter[];
    disabled: boolean;
    manual?: boolean;
    onChange: (text: string) => void;
}) {
    const { t } = useTranslation("workbench");
    const id = useId();
    const input = useRef<HTMLTextAreaElement>(null);
    const [cursor, setCursor] = useState<number>();
    const [active, setActive] = useState(0);
    const max = manual ? SCRIPT_CHARS : SHOT_PROMPT_CHARS;
    const members = cast?.filter(mentionable) ?? [];
    const before = value.slice(0, cursor);
    const line = before.slice(before.lastIndexOf("\n") + 1);
    const query = cursor !== undefined && cast && !disabled && (!manual || visualScriptLine(line))
        ? /(?:^|[^\w@])@([^@\]\n]*)$/u.exec(line)?.[1]?.toLowerCase() : undefined;
    const results = query === undefined ? [] : members.filter((member) => {
        const kind = member.kind ?? "character";
        return [member.name, kind, t(`cloud.shorts.library.${kind}`)].some((item) => item.toLowerCase().includes(query));
    }).sort((a, b) => Number(b.name.toLowerCase() === query) - Number(a.name.toLowerCase() === query));
    const index = active < results.length ? active : 0;
    const selected = results[index];

    function search(target: HTMLTextAreaElement) {
        setCursor(target.selectionStart === target.selectionEnd ? target.selectionStart : undefined);
        setActive(0);
    }

    function insert(member: ShortCharacter) {
        const start = before.lastIndexOf("@");
        const bracketed = before[start - 1] === "[";
        const prefix = before.slice(0, bracketed ? start - 1 : start);
        const token = "[@" + member.name + "]";
        const suffix = bracketed ? value.slice(cursor).replace(/^\]/, "") : value.slice(cursor);
        const next = prefix + token + suffix;
        if (next.length > max) {
            toast.warning(t("cloud.shorts.mentions.limit"), workbenchMessageOptions.warning);
            return;
        }
        onChange(next);
        setCursor(undefined);
        const caret = prefix.length + token.length;
        requestAnimationFrame(() => input.current?.setSelectionRange(caret, caret));
    }

    return <div className="relative flex min-w-0 flex-col gap-1">
        <label htmlFor={id} className="text-[11px] font-medium text-muted-foreground">
            {t(manual ? "cloud.shorts.script.manualLabel" : "cloud.shorts.shots.promptLabel")}
        </label>
        <Textarea id={id} ref={input} rows={manual ? 8 : 2} disabled={disabled} maxLength={max} value={value}
            placeholder={t(manual ? "cloud.shorts.script.manualPlaceholder" : "cloud.shorts.shots.promptPlaceholder")}
            className={manual ? "max-h-96 min-h-44 overflow-y-auto" : "min-h-[60px] text-xs md:text-xs"}
            aria-autocomplete="list" aria-controls={selected ? id + "-list" : undefined}
            aria-activedescendant={selected ? id + "-" + index : undefined}
            onChange={(event) => { onChange(event.target.value); search(event.target); }}
            onClick={() => setCursor(undefined)}
            onBlur={() => setCursor(undefined)}
            onKeyDown={(event) => {
                if (query === undefined || event.nativeEvent.isComposing) return;
                if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setCursor(undefined);
                } else if (selected && event.key === "Enter") {
                    event.preventDefault();
                    insert(selected);
                } else if (selected && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                    event.preventDefault();
                    const next = (index + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
                    setActive(next);
                    document.getElementById(id + "-" + next)?.scrollIntoView({ block: "nearest" });
                } else if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) setCursor(undefined);
            }} />
        {query === "" && !members.length && <p role="status" className="text-xs text-muted-foreground">{t("cloud.shorts.mentions.empty")}</p>}
        {members.length > 0 && <p className="flex gap-1 text-[11px] text-muted-foreground">
            <AtSign className="mt-0.5 size-3 shrink-0" aria-hidden />
            {t(manual ? "cloud.shorts.mentions.script" : "cloud.shorts.mentions.hint")}
        </p>}
        {selected && <div role="listbox" id={id + "-list"} aria-label={t("cloud.shorts.library.project")}
            className="max-h-52 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground">
            {results.map((member, i) => <button key={member.id} type="button" tabIndex={-1} role="option"
                id={id + "-" + i} aria-selected={i === index}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-accent aria-selected:bg-accent"
                onMouseDown={(event) => event.preventDefault()} onClick={() => insert(member)}>
                <AssetImage assetId={member.refAssetIds[0]!} aspect="1:1" alt="" thumb className="size-7 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{member.name}</span>
                <span className="text-muted-foreground">{t(`cloud.shorts.library.${member.kind ?? "character"}`)}</span>
            </button>)}
        </div>}
    </div>;
}
