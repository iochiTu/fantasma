import { Moon, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "@workbench/components/layout/language-switcher";
import { useThemeStore } from "@workbench/stores/use-theme-store";

/** Theme and language buttons for the pages shown before sign-in (the app's own import stores that can't load before startup). */
export function PageControls({ buttonClassName }: { buttonClassName: string }) {
    const { t } = useTranslation("common");
    const baseTheme = useThemeStore((state) => state.baseTheme);
    const setTheme = useThemeStore((state) => state.setTheme);
    const toggleTheme = () => {
        const next = baseTheme === "dark" ? "light" : "dark";
        setTheme(next);
        document.documentElement.classList.toggle("dark", next === "dark");
        document.documentElement.style.colorScheme = next;
    };
    const label = t(baseTheme === "dark" ? "theme.toLight" : "theme.toDark");
    return <>
        <button type="button" className={buttonClassName} onClick={toggleTheme} aria-label={label} title={label}>
            {baseTheme === "dark" ? <Sun aria-hidden /> : <Moon aria-hidden />}
        </button>
        <LanguageSwitcher className={buttonClassName} />
    </>;
}
