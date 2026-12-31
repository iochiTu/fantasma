import AssetsPage from "@workbench/pages/assets";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { CloudFiles } from "../cloud-files";
import { isOwnKeyMode } from "../mode";
import "../video/fm.css";
import "./shell.css";

const LIBRARY_PLACES = ["here", "account"] as const;

/** Library: the files in this browser, and those in the account (`?place=account`). With the user's own keys there is only this browser. */
export function LibraryRoute() {
    return isOwnKeyMode() ? <AssetsPage /> : <Library />;
}

function Library() {
    const { t } = useTranslation(["workbench", "common"]);
    const [params, setParams] = useSearchParams(), place = params.get("place") === "account" ? "account" : "here";
    const files = useAssetStore((state) => state.assets.length);
    const note = place === "here" ? t("cloud.library.hereNote", { count: files }) : t("cloud.library.accountNote");
    return <div className="fm-library">
        <div className="fm">
            <div className="fm-row" role="group" aria-label={t("nav.assets")}>{LIBRARY_PLACES.map((item) => <button key={item} type="button" className="fm-chip" aria-pressed={place === item} onClick={() => setParams(item === "account" ? { place: item } : {}, { replace: true })}>{t(`cloud.library.${item}`)}</button>)}</div>
            <p className="fm-quiet fm-small">{note}</p>
        </div>
        <div>{place === "here" ? <AssetsPage /> : <CloudFiles />}</div>
    </div>;
}
