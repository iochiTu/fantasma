import { useTranslation } from "react-i18next";
import { EmptyState, Screen } from "../../components/ui";

export default function LibraryScreen() {
    const { t } = useTranslation("mobile");
    return <Screen>
        <EmptyState icon="images-outline" title={t("library.empty")} hint={t("library.emptyHint")} />
    </Screen>;
}
