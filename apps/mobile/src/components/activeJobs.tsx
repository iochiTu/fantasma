import Ionicons from "@expo/vector-icons/Ionicons";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, errorCode } from "../api";
import { ErrorBanner } from "./ui";
import { queryClient, queryKeys, useActiveJobs } from "../queries";
import { radius, space, useTheme } from "../theme";

/** Persistent collapsible bar showing queued/running jobs across all screens with one-tap Stop/Cancel. */
export function ActiveJobsBar() {
    const { t } = useTranslation(["common", "story", "errors"]);
    const theme = useTheme();
    const active = useActiveJobs();
    const insets = useSafeAreaInsets();
    const [expanded, setExpanded] = useState(false);
    const [stoppingId, setStoppingId] = useState<string>();
    const cancel = useMutation({
        mutationFn: (id: string) => api.cancelGeneration(id),
        onMutate: (id) => setStoppingId(id),
        onSuccess: ({ job }) => queryClient.setQueryData(queryKeys.job(job.id), { job }),
        onSettled: () => {
            setStoppingId(undefined);
            void queryClient.invalidateQueries({ queryKey: queryKeys.activeJobs });
            void queryClient.invalidateQueries({ queryKey: queryKeys.me });
        },
    });
    const jobs = active.data?.jobs ?? [];
    if (!jobs.length) return null;

    return (
        <View style={{ paddingBottom: insets.bottom, backgroundColor: theme.surface, borderTopWidth: 1, borderTopColor: theme.border }}>
            <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                onPress={() => setExpanded((open) => !open)}
                style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, minHeight: 44 }}
            >
                <ActivityIndicator size="small" color={theme.primary} />
                <Text style={{ flex: 1, color: theme.text, fontSize: 13, fontWeight: "600" }}>
                    {t("jobs.active", { count: jobs.length })}
                </Text>
                <Ionicons name={expanded ? "chevron-down" : "chevron-up"} size={18} color={theme.textMuted} />
            </Pressable>
            {expanded ? (
                <ScrollView style={{ maxHeight: 200, borderTopWidth: 1, borderTopColor: theme.border }}>
                    {cancel.error ? <ErrorBanner>{t(`errors:${errorCode(cancel.error)}`)}</ErrorBanner> : null}
                    {jobs.map((job) => {
                        const stopping = stoppingId === job.id && cancel.isPending;
                        return (
                            <View key={job.id} style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: theme.border }}>
                                <View style={{ flex: 1 }}>
                                    <Text style={{ color: theme.text, fontSize: 13, fontWeight: "600" }}>
                                        {t(`jobs.kinds.${job.kind}`)} · {t(`story:status.${job.status}`)}
                                    </Text>
                                    {job.prompt ? <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 12 }}>{job.prompt}</Text> : null}
                                </View>
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityState={{ disabled: cancel.isPending }}
                                    disabled={cancel.isPending}
                                    onPress={() => cancel.mutate(job.id)}
                                    style={({ pressed }) => ({
                                        paddingHorizontal: space.sm,
                                        minHeight: 44,
                                        minWidth: 44,
                                        alignItems: "center",
                                        justifyContent: "center",
                                        borderRadius: radius.sm,
                                        borderWidth: 1,
                                        borderColor: theme.border,
                                        opacity: stopping ? 0.5 : pressed ? 0.7 : 1,
                                    })}
                                >
                                    <Text style={{ color: theme.danger, fontSize: 12, fontWeight: "600" }}>
                                        {stopping ? t("jobs.stopping") : t("jobs.stop")}
                                    </Text>
                                </Pressable>
                            </View>
                        );
                    })}
                </ScrollView>
            ) : null}
        </View>
    );
}
