import { t } from "@workbench/lib/i18n";

/** Every label Streamdown shows (copy, download, fullscreen, link warnings…), in the current language. */
export function streamdownTranslations() {
    return {
        close: t("common:actions.close"),
        copied: t("workbench:markdown.copied"),
        copyCode: t("workbench:markdown.copyCode"),
        copyLink: t("workbench:markdown.copyLink"),
        copyTable: t("workbench:markdown.copyTable"),
        copyTableAsCsv: t("workbench:markdown.copyTableAs", { format: "CSV" }),
        copyTableAsMarkdown: t("workbench:markdown.copyTableAs", { format: "Markdown" }),
        copyTableAsTsv: t("workbench:markdown.copyTableAs", { format: "TSV" }),
        downloadDiagram: t("workbench:markdown.downloadDiagram"),
        downloadDiagramAsMmd: t("workbench:markdown.downloadDiagramAs", { format: "MMD" }),
        downloadDiagramAsPng: t("workbench:markdown.downloadDiagramAs", { format: "PNG" }),
        downloadDiagramAsSvg: t("workbench:markdown.downloadDiagramAs", { format: "SVG" }),
        downloadFile: t("workbench:markdown.downloadFile"),
        downloadImage: t("workbench:markdown.downloadImage"),
        downloadTable: t("workbench:markdown.downloadTable"),
        downloadTableAsCsv: t("workbench:markdown.downloadTableAs", { format: "CSV" }),
        downloadTableAsMarkdown: t("workbench:markdown.downloadTableAs", { format: "Markdown" }),
        exitFullscreen: t("workbench:markdown.exitFullscreen"),
        externalLinkWarning: t("workbench:markdown.externalLinkWarning"),
        imageNotAvailable: t("workbench:markdown.imageNotAvailable"),
        mermaidFormatMmd: "MMD",
        mermaidFormatPng: "PNG",
        mermaidFormatSvg: "SVG",
        openExternalLink: t("workbench:markdown.openExternalLink"),
        openLink: t("workbench:markdown.openLink"),
        resetView: t("workbench:markdown.resetView"),
        tableFormatCsv: "CSV",
        tableFormatMarkdown: "Markdown",
        tableFormatTsv: "TSV",
        viewFullscreen: t("workbench:markdown.viewFullscreen"),
        zoomIn: t("workbench:imageEdit.zoomIn"),
        zoomOut: t("workbench:imageEdit.zoomOut"),
    };
}
