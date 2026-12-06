import Image from "@rc-component/image";
import { useState } from "react";
import { ArrowLeftRight, ArrowUpDown, ChevronLeft, ChevronRight, RotateCcw, RotateCw, X, ZoomIn, ZoomOut } from "lucide-react";
import { useTranslation } from "react-i18next";

const previewIcons = (t: (key: "common:actions.close" | "workbench:imagePreview.previous" | "workbench:imagePreview.next" | "workbench:imagePreview.flipVertical" | "workbench:imagePreview.flipHorizontal" | "workbench:imagePreview.rotateLeft" | "workbench:imagePreview.rotateRight" | "workbench:imageEdit.zoomOut" | "workbench:imageEdit.zoomIn") => string) => ({
    close: <X role="img" aria-label={t("common:actions.close")} />,
    prev: <ChevronLeft role="img" aria-label={t("workbench:imagePreview.previous")} />,
    next: <ChevronRight role="img" aria-label={t("workbench:imagePreview.next")} />,
    flipY: <ArrowUpDown role="img" aria-label={t("workbench:imagePreview.flipVertical")} />,
    flipX: <ArrowLeftRight role="img" aria-label={t("workbench:imagePreview.flipHorizontal")} />,
    rotateLeft: <RotateCcw role="img" aria-label={t("workbench:imagePreview.rotateLeft")} />,
    rotateRight: <RotateCw role="img" aria-label={t("workbench:imagePreview.rotateRight")} />,
    zoomOut: <ZoomOut role="img" aria-label={t("workbench:imageEdit.zoomOut")} />,
    zoomIn: <ZoomIn role="img" aria-label={t("workbench:imageEdit.zoomIn")} />,
});

type ImagePreviewGroupProps = {
    items: { src?: string; alt: string }[];
    current: number;
    open: boolean;
    onChange: (index: number) => void;
    onOpenChange: (open: boolean) => void;
};

export function ImagePreviewGroup({ items, current, open, onChange, onOpenChange }: ImagePreviewGroupProps) {
    const { t } = useTranslation(["workbench", "common"]);
    const icons = previewIcons(t);
    const image = items[current];
    return <Image.PreviewGroup items={items} icons={icons} classNames={{ popup: { root: "workbench-image-preview" } }}
        preview={{ current, open, onChange, onOpenChange, alt: image?.alt,
            ...(image && image.src === undefined && {
                imageRender: () => <span role="status" className="text-sm text-(--preview-ink)">{t("imagePreview.loading")}</span>,
                actionsRender: () => null,
            }),
        }} />;
}

export function ImagePreview({ src, alt, container, onClose }: { src: string; alt: string; container?: HTMLElement; onClose: () => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const icons = previewIcons(t);
    const [open, setOpen] = useState(true);
    return <Image src={src} alt={alt} styles={{ root: { display: "none" } }} classNames={{ popup: { root: "workbench-image-preview" } }}
        preview={{ open, alt, icons, zIndex: container ? 1101 : 1080, getContainer: container, onOpenChange: setOpen, afterOpenChange: (visible) => { if (!visible) onClose(); } }} />;
}
