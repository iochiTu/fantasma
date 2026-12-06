import { sharedText } from "./messages.js";
export type StorageCategory = {
    /**
     * 分类的稳定标识，与实际目录或表名无关。
     */
    id: string;
    /**
     * 面向用户的分类名称。
     */
    label: string;
    /**
     * 内容展示方式；summary 仅展示占用，不提供内容读取。
     */
    kind: "records" | "images" | "media" | "summary";
};

export type StorageCategoryUsage = StorageCategory & {
    /**
     * 可浏览内容的数量；汇总分类为实际文件或记录数量。
     */
    records: number;
    /**
     * 分类占用的字节数。
     */
    bytes: number;
};

export type StorageUsage = {
    /**
     * 统计范围，用于区分浏览器额度和工作区所在磁盘。
     */
    scope: "browser" | "workspace";
    /**
     * 所有分类占用之和；不等同于所在磁盘已用空间。
     */
    contentBytes: number;
    /**
     * 浏览器站点或所在磁盘的已用空间，无法获取时为 null。
     */
    usedBytes: number | null;
    /**
     * 浏览器站点额度或所在磁盘容量，无法获取时为 null。
     */
    totalBytes: number | null;
    /**
     * 当前用户可用的空间，无法获取时为 null。
     */
    availableBytes: number | null;
    /**
     * 分类占用和可浏览内容。
     */
    categories: StorageCategoryUsage[];
};

export type StorageEntry = {
    /**
     * 内容在分类中的标识。
     */
    key: string;
    /**
     * 文件原名或内容标识。
     */
    name: string;
    /**
     * 文件正文或记录的字节数。
     */
    bytes: number;
    /**
     * 文件的媒体类型，普通记录为 null。
     */
    mimeType: string | null;
};

const category = <K extends StorageCategory["kind"]>(id: string, label: string, kind: K) => ({ get label() { return sharedText(`storageCategories.${id}`, label); }, kind });

export const storageCategoryInfo = {
    state: category("state", "App data", "records"),
    projects: category("projects", "Canvas projects", "records"),
    works: category("works", "Standalone works", "records"),
    preferences: category("preferences", "Display preferences", "records"),
    images: category("images", "Image files", "images"),
    previews: category("previews", "Image thumbnails", "images"),
    media: category("media", "Audio and video files", "media"),
    imageRecords: category("imageRecords", "Image records", "records"),
    videoRecords: category("videoRecords", "Video records", "records"),
    audioRecords: category("audioRecords", "Audio records", "records"),
    agentRecords: category("agentRecords", "Agent records", "records"),
    chats: category("chats", "Assistant messages", "records"),
    promptCache: category("promptCache", "Prompt cache", "records"),
    library: category("library", "Asset library", "records"),
    scripts: category("scripts", "Call scripts", "records"),
    pluginPackages: category("pluginPackages", "Installed plugins", "summary"),
    pluginData: category("pluginData", "Plugin data", "summary"),
    private: category("private", "Private settings and tasks", "summary"),
    other: category("other", "Other files", "summary"),
} satisfies Record<string, Pick<StorageCategory, "label" | "kind">>;
