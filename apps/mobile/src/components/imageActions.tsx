import type { Asset } from "@fantasmai/contracts";
import { setStringAsync } from "expo-clipboard";
import { Image } from "expo-image";
import { openStudio } from "../studioDraft";
import { useState } from "react";
import { FlatList, Modal, Text, View, useWindowDimensions } from "react-native";
import { GestureDetector, GestureHandlerRootView, usePinchGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { space, useTheme } from "../theme";
import { assetLabel, MediaActions } from "./media";
import { Chip, Row, TextButton } from "./ui";

type Reuse = (asset: Asset, withPrompt: boolean) => void;

export function CopyPrompt({ prompt }: { prompt: string }) {
    const { t } = useTranslation("mobile");
    const [result, setResult] = useState<boolean>();
    return <Chip icon={result ? "checkmark" : "copy-outline"}
        label={t(result === undefined ? "lineage.copyPrompt" : result ? "lineage.copied" : "lineage.copyFailed")}
        onPress={() => void setStringAsync(prompt).then(setResult, () => setResult(false))} />;
}

export function LineageActions({ asset, onReuse, onClose }: { asset: Asset; onReuse?: Reuse; onClose?: () => void }) {
    const { t } = useTranslation("mobile");
    const prompt = asset.prompt;
    const reuse = (withPrompt: boolean) => {
        onClose?.();
        if (onReuse) onReuse(asset, withPrompt);
        else openStudio("image", withPrompt ? prompt ?? "" : "", [asset.id]);
    };
    return <Row style={{ justifyContent: "center" }}>
        {asset.kind === "image" ? <>
            <Chip icon="film-outline" label={t("lineage.animate")} onPress={() => {
                onClose?.();
                openStudio("short", prompt ?? "", [asset.id]);
            }} />
            <Chip icon="images-outline" label={t("lineage.useAsRef")} onPress={() => reuse(false)} />
            <Chip icon="sparkles-outline" label={t("lineage.variations")} onPress={() => reuse(true)} />
        </> : null}
        {prompt && (asset.kind === "image" || asset.kind === "video") ? <Chip icon="create-outline" label={t("create.editPrompt")} onPress={() => {
            onClose?.();
            openStudio(asset.kind === "image" ? "image" : "short", prompt);
        }} /> : null}
        {prompt ? <CopyPrompt key={asset.id} prompt={prompt} /> : null}
    </Row>;
}

/** Magnify around the fingers while pinching, then return to page swiping on release. */
function ZoomImage({ asset, width }: { asset: Asset; width: number }) {
    const { t } = useTranslation("mobile");
    const scale = useSharedValue(1);
    const x = useSharedValue(0);
    const y = useSharedValue(0);
    const height = useSharedValue(0);
    const pinch = usePinchGesture({
        onUpdate: (event) => {
            scale.value = Math.max(1, event.scale);
            x.value = (width / 2 - event.focalX) * (scale.value - 1);
            y.value = (height.value / 2 - event.focalY) * (scale.value - 1);
        },
        onFinalize: () => {
            scale.value = 1;
            x.value = y.value = 0;
        },
    });
    const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }] }));
    return <GestureDetector gesture={pinch}>
        <View style={{ width, height: "100%", overflow: "hidden" }} onLayout={(event) => { height.value = event.nativeEvent.layout.height; }}>
            <Animated.View style={[{ flex: 1 }, style]}>
                <Image source={asset.url} accessibilityLabel={assetLabel(t, asset)} contentFit="contain" style={{ flex: 1 }} />
            </Animated.View>
        </View>
    </GestureDetector>;
}

export function ImageLightbox({ items, initialIndex, onClose, onReuse }: {
    items: Asset[]; initialIndex: number; onClose: () => void; onReuse?: Reuse;
}) {
    const { t } = useTranslation("common");
    const theme = useTheme();
    const insets = useSafeAreaInsets();
    const { width } = useWindowDimensions();
    const [index, setIndex] = useState(initialIndex);
    const active = items[index]!;
    return <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
        <GestureHandlerRootView style={{ flex: 1, backgroundColor: theme.background, paddingTop: insets.top, paddingBottom: insets.bottom + space.md }}>
            <Row style={{ justifyContent: "space-between", alignItems: "center", paddingHorizontal: space.lg }}>
                <Text style={{ color: theme.textMuted, fontVariant: ["tabular-nums"] }}>{index + 1} / {items.length}</Text>
                <TextButton label={t("actions.close")} onPress={onClose} />
            </Row>
            <FlatList key={width} data={items} horizontal pagingEnabled initialScrollIndex={index}
                getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
                showsHorizontalScrollIndicator={false}
                keyExtractor={(item) => item.id}
                onScroll={({ nativeEvent }) => setIndex(Math.max(0, Math.min(items.length - 1, Math.round(nativeEvent.contentOffset.x / width))))}
                renderItem={({ item }) => <ZoomImage asset={item} width={width} />}
            />
            <View style={{ paddingHorizontal: space.lg, gap: space.sm, paddingTop: space.sm }}>
                <MediaActions key={active.id} asset={active} />
                <LineageActions asset={active} onClose={onClose} onReuse={onReuse} />
            </View>
        </GestureHandlerRootView>
    </Modal>;
}
