import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { STORY_LIMITS } from "@fantasmai/contracts";
import { useMutation } from "@tanstack/react-query";
import { File as LocalFile } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import Animated, { FadeIn, LinearTransition, ReduceMotion } from "react-native-reanimated";
import { ActivityIndicator, FlatList, Modal, Platform, Pressable, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { api, errorCode } from "../api";
import { queryClient, queryKeys, useAsset, useAssets } from "../queries";
import { radius, space, useTheme } from "../theme";
import { useFieldStyle } from "./story";
import { Chip, EmptyState, Row, TextButton } from "./ui";

/** A character or a background being edited: `key` is its id once saved. */
/** `locked`: approved in Cast & look; shown, not edited. */
export type RefDraft = { key: string; id?: string; name: string; description: string; refAssetIds: string[]; locked?: boolean };

/** A reference image from the library, by id. */
export function RefThumb({ assetId, size, onRemove }: { assetId: string; size: number; onRemove?: () => void }) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const asset = useAsset(assetId).data?.asset;
    return <View style={{ width: size, height: size }}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", borderRadius: radius.sm, overflow: "hidden", backgroundColor: theme.surfaceMuted }}>
            {asset && (asset.thumbnailUrl || asset.kind === "image")
                ? <Image source={asset.thumbnailUrl ?? asset.url} style={{ width: "100%", height: "100%" }} contentFit="cover" />
                : <Ionicons name={asset?.kind === "audio" ? "musical-notes-outline" : asset?.kind === "video" ? "film-outline" : "image-outline"} size={22} color={theme.textMuted} />}
        </View>
        {onRemove ? <Pressable accessibilityRole="button" accessibilityLabel={t("story.removeImage")} onPress={onRemove}
            style={{ position: "absolute", top: 0, right: 0, width: 44, height: 44, alignItems: "flex-end" }}>
            <Ionicons name="close-circle" size={22} color={theme.text} style={{ backgroundColor: theme.background, borderRadius: 11 }} />
        </Pressable> : null}
    </View>;
}

const COLUMNS = 3;

/**
 * Picks up to `max` images from the library, or uploads photos from the phone (which then join the library).
 * Mount it only while it is open: it starts from `selected` each time.
 */
export function ImagePickerSheet({ selected, max = STORY_LIMITS.maxRefAssets, onClose, onDone }: {
    selected: string[]; max?: number; onClose: () => void; onDone: (ids: string[]) => void;
}) {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const insets = useSafeAreaInsets();
    const [width, setWidth] = useState(0);
    const images = useAssets("image");
    const [picked, setPicked] = useState(selected);
    const assets = images.data?.pages.flatMap((page) => page.assets) ?? [];
    const size = Math.max(0, Math.floor((width - space.lg * 2 - space.xs * (COLUMNS - 1)) / COLUMNS));
    const toggle = (id: string) => setPicked((current) => current.includes(id) ? current.filter((item) => item !== id) : current.length < max ? [...current, id] : current);
    const upload = useMutation({
        mutationFn: async () => {
            const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: Math.max(1, max - picked.length), quality: 0.9 });
            if (result.canceled) return [];
            const ids: string[] = [];
            for (const photo of result.assets) {
                const body = Platform.OS === "web" && photo.file ? photo.file : await new LocalFile(photo.uri).arrayBuffer();
                ids.push((await api.uploadAsset(body)).asset.id);
            }
            return ids;
        },
        onSuccess: (ids) => {
            if (!ids.length) return;
            setPicked((current) => [...current, ...ids.filter((id) => !current.includes(id))].slice(0, max));
            void queryClient.invalidateQueries({ queryKey: queryKeys.assets });
            void queryClient.invalidateQueries({ queryKey: queryKeys.storage });
        },
    });
    return <Modal visible animationType="slide" presentationStyle="pageSheet" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
        <View onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)} style={{ flex: 1, maxWidth: 640, width: "100%", alignSelf: "center", backgroundColor: theme.background, paddingTop: Platform.OS === "ios" ? space.sm : insets.top, paddingBottom: insets.bottom }}>
            <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: space.md }}>
                <View style={{ flex: 1, alignItems: "flex-start" }}><TextButton label={t("common:actions.cancel")} onPress={onClose} /></View>
                <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 17, fontWeight: "600" }}>{t("story.chooseImages")}</Text>
                <View style={{ flex: 1, alignItems: "flex-end" }}><TextButton label={t("common:actions.done")} disabled={upload.isPending} onPress={() => onDone(picked)} /></View>
            </View>
            <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.sm }}>
                <Text style={{ color: theme.textMuted, fontSize: 13 }} accessibilityLiveRegion="polite">{t("story.imagesPicked", { picked: picked.length, max })}</Text>
                <Row>
                    <Chip icon="cloud-upload-outline" label={upload.isPending ? t("story.uploading") : t("story.uploadPhoto")}
                        onPress={upload.isPending || picked.length >= max ? undefined : () => upload.mutate()} />
                    {upload.isPending ? <ActivityIndicator color={theme.text} /> : null}
                </Row>
                {upload.error ? <Text style={{ color: theme.danger, fontSize: 13 }}>{t(`errors:${errorCode(upload.error)}`)}</Text> : null}
            </View>
            <FlatList
                data={assets}
                keyExtractor={(asset) => asset.id}
                numColumns={COLUMNS}
                contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: space.lg, gap: space.xs, paddingBottom: space.xl }}
                columnWrapperStyle={{ gap: space.xs }}
                onEndReached={() => images.hasNextPage && !images.isFetchingNextPage && void images.fetchNextPage()}
                ListEmptyComponent={images.isPending ? <ActivityIndicator color={theme.text} style={{ marginTop: space.xl }} />
                    : <EmptyState icon="images-outline" title={t("story.noImages")} hint={t("story.noImagesHint")} />}
                ListFooterComponent={images.isFetchingNextPage ? <ActivityIndicator color={theme.text} /> : undefined}
                renderItem={({ item }) => {
                    const index = picked.indexOf(item.id);
                    return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: index >= 0 }} accessibilityLabel={item.prompt || t("story.libraryImage")}
                        onPress={() => toggle(item.id)}
                        style={({ pressed }) => ({ width: size, height: size, borderRadius: radius.sm, overflow: "hidden", opacity: pressed ? 0.7 : 1,
                            borderWidth: 3, borderColor: index >= 0 ? theme.accentStory : "transparent", backgroundColor: theme.surfaceMuted })}>
                        <Image source={{ uri: item.thumbnailUrl ?? item.url }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
                        {index >= 0 ? <View style={{ position: "absolute", top: space.xs, right: space.xs, minWidth: 22, height: 22, borderRadius: 11, backgroundColor: theme.accentStory, alignItems: "center", justifyContent: "center" }}>
                            <Text style={{ color: "#ffffff", fontSize: 12, fontWeight: "700" }}>{index + 1}</Text>
                        </View> : null}
                    </Pressable>;
                }}
            />
        </View>
    </Modal>;
}

/** A row of reference images with an Add tile that opens the picker. */
export function RefImages({ ids, onChange, editable }: { ids: string[]; onChange: (ids: string[]) => void; editable: boolean }) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const [picking, setPicking] = useState(false);
    const size = 64;
    return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingTop: 6 }}>
        {ids.map((id) => <RefThumb key={id} assetId={id} size={size} onRemove={editable ? () => onChange(ids.filter((item) => item !== id)) : undefined} />)}
        {editable && ids.length < STORY_LIMITS.maxRefAssets ? <Pressable accessibilityRole="button" accessibilityLabel={t("story.addImages")} onPress={() => setPicking(true)}
            style={({ pressed }) => ({ width: size, height: size, borderRadius: radius.sm, borderWidth: 1, borderStyle: "dashed", borderColor: theme.textMuted,
                alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}>
            <Ionicons name="add" size={24} color={theme.textMuted} />
        </Pressable> : null}
        {picking ? <ImagePickerSheet selected={ids} onClose={() => setPicking(false)} onDone={(next) => { onChange(next); setPicking(false); }} /> : null}
    </View>;
}

/**
 * A character or a background: collapsed, its first image, name and look; open, fields for the name, the look
 * and its reference images from the library.
 */
export function RefCard({ item, kind, editable, open, onToggle, onChange, onRemove, footnote }: {
    item: RefDraft; kind: "character" | "background"; editable: boolean; open: boolean; onToggle: () => void;
    onChange: (patch: Partial<RefDraft>) => void; onRemove: () => void; footnote?: string;
}) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const field = useFieldStyle();
    const unnamed = kind === "character" ? t("story.unnamedCharacter") : t("story.unnamedBackground");
    return <Animated.View layout={LinearTransition.reduceMotion(ReduceMotion.System)} style={{ gap: space.sm, paddingVertical: space.xs }}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={onToggle}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.md, opacity: pressed ? 0.7 : 1 })}>
            {item.refAssetIds[0] ? <RefThumb assetId={item.refAssetIds[0]} size={44} />
                : <View style={{ width: 44, height: 44, borderRadius: radius.sm, backgroundColor: theme.surfaceMuted, alignItems: "center", justifyContent: "center" }}>
                    <Ionicons name={kind === "character" ? "person-outline" : "image-outline"} size={20} color={theme.textMuted} />
                </View>}
            <View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={1} style={{ color: item.name ? theme.text : theme.textMuted, fontSize: 15, fontWeight: "600" }}>{item.name || unnamed}</Text>
                {!open && (item.description || footnote) ? <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 13 }}>
                    {item.description || footnote}
                </Text> : null}
            </View>
            {item.locked ? <Ionicons name="lock-closed" size={16} color={theme.textMuted} accessibilityLabel={t("story.locked")} /> : null}
            {item.refAssetIds.length > 1 && !open ? <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("story.imageCount", { count: item.refAssetIds.length })}</Text> : null}
            <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={theme.textMuted} />
        </Pressable>
        {open ? <Animated.View entering={FadeIn.reduceMotion(ReduceMotion.System)} style={{ gap: space.sm }}>
            <TextInput value={item.name} onChangeText={(name) => onChange({ name })} editable={editable} maxLength={60} placeholder={t("story.name")}
                placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.name")} style={[field, { fontWeight: "600" }]} />
            <TextInput value={item.description} onChangeText={(description) => onChange({ description })} editable={editable} multiline maxLength={1000}
                placeholder={kind === "character" ? t("story.characterLook") : t("story.backgroundLook")} placeholderTextColor={theme.textMuted}
                accessibilityLabel={kind === "character" ? t("story.characterLook") : t("story.backgroundLook")} style={[field, { minHeight: 60, textAlignVertical: "top" }]} />
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{kind === "character" ? t("story.characterImagesHint") : t("story.backgroundImagesHint")}</Text>
            <RefImages ids={item.refAssetIds} onChange={(refAssetIds) => onChange({ refAssetIds })} editable={editable} />
            {footnote ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{footnote}</Text> : null}
            <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
                <TextButton tone="danger" label={kind === "character" ? t("story.removeCharacter") : t("story.removeBackground")} disabled={!editable} onPress={onRemove} />
            </View>
        </Animated.View> : null}
    </Animated.View>;
}
