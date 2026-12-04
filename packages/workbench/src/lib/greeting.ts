import type { ParseKeys } from "i18next";

/** Key for a time-of-day greeting; translate it where it is shown. */
export function greetingKey(hour = new Date().getHours()): ParseKeys<"workbench"> {
    if (hour < 6) return "greeting.lateNight";
    if (hour < 12) return "greeting.morning";
    if (hour < 14) return "greeting.noon";
    if (hour < 18) return "greeting.afternoon";
    return "greeting.evening";
}
