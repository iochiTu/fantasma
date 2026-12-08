import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { TextButton } from "./ui";

/** Shown where the balance is too low for what the user is about to make. */
export function BuyCreditsLink() {
    const { t } = useTranslation(["mobile"]);
    const router = useRouter();
    return <TextButton label={t("buyCredits.title")} onPress={() => router.push("/buy-credits")} />;
}
