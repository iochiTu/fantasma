import { useTranslation } from "react-i18next";
import { EmptyState, Screen } from "../../components/ui";

export default function ProjectsScreen() {
    const { t } = useTranslation("mobile");
    return <Screen>
        <EmptyState icon="albums-outline" title={t("projects.empty")} hint={t("projects.emptyHint")} />
    </Screen>;
}
