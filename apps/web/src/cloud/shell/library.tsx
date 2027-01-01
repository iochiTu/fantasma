import AssetsPage from "@workbench/pages/assets";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { Archive, Cloud, HardDrive } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { CloudFiles } from "../cloud-files";
import { isOwnKeyMode } from "../mode";
import { openAccountDialog } from "./account-state";
import "../video/fm.css";
import "./shell.css";

const LIBRARY_PLACES = [["here", HardDrive], ["account", Cloud]] as const;

/** Library: the files in this browser, and those in the account (`?place=account`). With the user's own keys there is only this browser. */
export function LibraryRoute() {
    return isOwnKeyMode() ? <AssetsPage /> : <Library />;
}

function Library() {
    const { t } = useTranslation(["workbench", "common"]);
    const [params, setParams] = useSearchParams(), place = params.get("place") === "account" ? "account" : "here";
    const files = useAssetStore((state) => state.assets.length);
    const note = place === "account" ? t("cloud.library.accountNote") : files ? t("cloud.library.hereNote", { count: files }) : t("cloud.library.browserHint");
    return <div className="fm-library">
        <div className="fm">
            <div className="fm-title">
                <h1>{t("nav.assets")}</h1>
                {place === "here" && files > 0 ? <button className="fm-link fm-small gap-2" type="button" onClick={() => openAccountDialog("backup")}><Archive className="size-4" aria-hidden />{t("cloud.account.backup")}</button> : null}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex" role="group" aria-label={t("nav.assets")}>{LIBRARY_PLACES.map(([item, Icon]) => <button key={item} type="button" className="fm-chip flex items-center justify-center gap-2" aria-pressed={place === item} onClick={() => setParams(item === "account" ? { place: item } : {}, { replace: true })}><Icon className="size-4 shrink-0" aria-hidden />{t(`cloud.library.${item}`)}</button>)}</div>
            <p className="fm-quiet fm-small" aria-live="polite">{note}</p>
        </div>
        <div>{place === "here" ? <AssetsPage embedded /> : <CloudFiles />}</div>
    </div>;
}
