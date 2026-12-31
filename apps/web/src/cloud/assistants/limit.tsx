import { useId } from "react";
import { useTranslation } from "react-i18next";
import "../video/fm.css";
import { LIMIT_CHOICES, limitOf, type Limit } from "./state";

/** "How much may Claude spend?", when it is allowed (consent.tsx) and later on its card. */
export function LimitPicker({ name, value, onChange, disabled }: { name: string; value: Limit; onChange: (value: Limit) => void; disabled?: boolean }) {
    const { t } = useTranslation(["workbench", "common"]);
    const group = useId(), wrong = value.choice === "other" && value.other !== "" && limitOf(value) === undefined;
    return <fieldset className="fm-stack" disabled={disabled}>
        <legend className="mb-2 text-xl font-bold">{t("cloud.connect.limit.question", { name })}</legend>
        <div className="fm-options">{LIMIT_CHOICES.map((choice) => <label key={choice}>
            <input type="radio" name={group} checked={value.choice === choice} onChange={() => onChange({ ...value, choice })} />
            {choice === "other" ? t("cloud.connect.limit.other") : choice === "none" ? t("cloud.connect.limit.none") : t("common:credits.amount", { count: Number(choice) })}
        </label>)}</div>
        {value.choice === "other" ? <label className="fm-label">{t("cloud.connect.limit.amount")}
            <input className="fm-field" style={{ maxWidth: 200 }} inputMode="numeric" autoComplete="off" autoFocus value={value.other} aria-invalid={wrong || undefined} onChange={({ target }) => onChange({ ...value, other: target.value.replace(/[^\d]/g, "").slice(0, 8) })} />
        </label> : null}
        <p className="fm-quiet fm-small">{t("cloud.connect.limit.total")}</p>
    </fieldset>;
}
