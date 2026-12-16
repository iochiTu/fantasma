import { useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api, errorCode } from "../../api";
import { useAuth } from "../../auth";
import { AiConsentGate } from "../../components/aiConsent";
import { DEFAULT_IDEA, IdeaFields, StepHeader, type IdeaValues } from "../../components/story";
import { Card, ErrorBanner, PrimaryButton, Screen } from "../../components/ui";
import { useStudioDraft } from "../../studioDraft";
import { storyChanged } from "../../queries";

/** A new story (PLAN.md §6.3): the Idea step. Next saves it on the server and opens it at the Script step. */
export default function NewStoryScreen() {
    const initial = useStudioDraft("story");
    return <AiConsentGate><NewStory initial={initial?.text} /></AiConsentGate>;
}

function NewStory({ initial }: { initial?: string }) {
    const { t } = useTranslation(["mobile", "story", "common", "errors"]);
    const router = useRouter();
    const auth = useAuth();
    const [values, setValues] = useState<IdeaValues>(() => ({ ...DEFAULT_IDEA, idea: initial ?? "" }));
    const create = useMutation({
        mutationFn: () => api.createStory({ idea: values.idea.trim(), targetSec: values.targetSec, aspect: values.aspect, style: { preset: values.preset } }),
        onSuccess: ({ story }) => {
            storyChanged(story);
            router.replace({ pathname: "/story/[id]", params: { id: story.id } });
        },
    });
    return <Screen banner={create.error ? <ErrorBanner>{t(`errors:${errorCode(create.error)}`)}</ErrorBanner> : null}
        footer={auth.status === "signedOut"
            ? <PrimaryButton label={t("auth.signInToGenerate")} onPress={() => router.push("/sign-in")} />
            : <PrimaryButton loading={create.isPending} label={create.isPending ? t("story.creating") : t("common:actions.next")} disabled={!values.idea.trim() || create.isPending || auth.status !== "signedIn"} onPress={() => create.mutate()} />}>
        <StepHeader step={0} />
        <Card><IdeaFields value={values} onChange={setValues} editable={!create.isPending} /></Card>
    </Screen>;
}
