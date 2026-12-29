import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { Plus, Trash2 } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import type { ComponentType } from "react";
import type { ModelChannel } from "@infinite-canvas/shared/channels";
import { createModelChannel, createModelGroup, normalizeChannelModels, updateChannels, useConfigStore } from "@workbench/stores/use-config-store";
import { FadeContent, MOTION_TAB_SPRING } from "@workbench/components/ui/react-bits";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useHostFeatures } from "@workbench/services/host-features";
import { ChannelEditorPanel } from "./channel-editor-panel";
import { ChannelRemoveConfirmation } from "./channel-remove-confirmation";
import styles from "./app-config-modal.module.css";
import "./config-network.css";

let hostSettings: ComponentType<{ signal: AbortSignal }> | null = null;

/** Lets the host show its own page here instead of channel editing (e.g. when it serves every model itself). */
export function provideChannelSettings(component: ComponentType<{ signal: AbortSignal }> | null) {
    hostSettings = component;
}

export function ConfigChannels({ signal }: { signal: AbortSignal }) {
    const Host = hostSettings;
    return Host ? <Host signal={signal} /> : <ChannelSettings signal={signal} />;
}

function ChannelSettings({ signal }: { signal: AbortSignal }) {
    const { t } = useTranslation(["workbench", "common"]);
    const config = useConfigStore((state) => state.config);
    const requestedSelection = useConfigStore((state) => state.configSelection);
    const { hiddenChannels } = useHostFeatures();
    const channels = config.channels.filter((channel) => !hiddenChannels?.includes(channel.id));
    const selectedChannel = channels.find((channel) => channel.id === requestedSelection.channelId) ?? channels[0];
    const groupId = selectedChannel?.groups.find((group) => group.id === requestedSelection.groupId)?.id ?? selectedChannel?.groups[0]?.id;
    // 只有当前渠道真正有了模型才切到分组与模型列表；名称、地址、密钥的变化都留在新建渠道视图。
    const newChannel = Boolean(selectedChannel && !selectedChannel.groups.some((group) => group.models.length));
    const saveChannels = (next: ModelChannel[]) => {
        if (signal.aborted) return;
        void updateChannels(next).catch(() => {
            if (!signal.aborted) toast.error(t("channels.saveFailed"), { ...workbenchMessageOptions.error, id: "channel-save" });
        });
    };
    const updateChannel = (channel: ModelChannel) => {
        const next = { ...channel, groups: channel.groups.map((group) => ({ ...group, models: normalizeChannelModels(group.models) })) };
        saveChannels(useConfigStore.getState().config.channels.map((item) => item.id === channel.id ? next : item));
    };
    const addChannel = () => {
        const channel = createModelChannel({ name: t("channels.numbered", { number: channels.length + 1 }) });
        saveChannels([...channels, channel]);
        useConfigStore.setState({ configSelection: { tab: "builtin:channels", channelId: channel.id, groupId: channel.groups[0]?.id } });
    };
    const addGroup = (channel: ModelChannel) => {
        const group = createModelGroup({ name: t("channels.groupNumbered", { number: channel.groups.length + 1 }) });
        updateChannel({ ...channel, groups: [...channel.groups, group] });
        useConfigStore.setState({ configSelection: { tab: "builtin:channels", channelId: channel.id, groupId: group.id } });
    };
    const deleteChannel = (id: string) => {
        if (channels.length <= 1 && channels.some((channel) => channel.id === id)) {
            toast.warning(t("channels.keepOne"), workbenchMessageOptions.warning);
            return;
        }
        saveChannels(channels.filter((channel) => channel.id !== id));
        if (selectedChannel?.id === id) useConfigStore.setState({ configSelection: { tab: "builtin:channels" } });
    };
    const deleteGroup = (channel: ModelChannel, id: string) => {
        const groups = channel.groups.filter((group) => group.id !== id);
        updateChannel({ ...channel, groups });
        if (selectedChannel?.id === channel.id && groupId === id) useConfigStore.setState({ configSelection: { tab: "builtin:channels", channelId: channel.id, groupId: groups[0]?.id } });
    };

    const chooseChannel = (id: string) => useConfigStore.setState({ configSelection: { tab: "builtin:channels", channelId: id, groupId: channels.find((channel) => channel.id === id)!.groups[0]?.id } });
    const chooseGroup = (id: string) => useConfigStore.setState({ configSelection: { tab: "builtin:channels", channelId: selectedChannel!.id, groupId: id } });
    const [hoveredChannelId, setHoveredChannelId] = useState<string | null>(null);
    const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null);
    return <div className={`${styles.channels} flex min-h-0 flex-1 flex-col`}>
        <div data-channel-navigation className="settings-network generation-workspace-controls shrink-0 border-b border-(--channel-line) p-3 lg:hidden">
            <div className="mb-2 flex items-center justify-between text-xs"><span>{t("channels.channels")}</span><Button type="button" variant="ghost" size="xs" aria-label={t("channels.addChannel")} className="w-6 px-0!" onClick={addChannel}><Plus aria-hidden className="size-3.5" /></Button></div>
            <div className="flex items-center gap-2">
                <Select value={selectedChannel?.id} onValueChange={chooseChannel}>
                    <SelectTrigger aria-label={t("channels.selectChannel")} className={styles.channelSelect}><SelectValue placeholder={t("channels.selectChannel")} /></SelectTrigger>
                    <SelectContent>{channels.map((channel) => <SelectItem key={channel.id} value={channel.id}>{channel.name}</SelectItem>)}</SelectContent>
                </Select>
                {selectedChannel && <RemoveNavigationItem key={selectedChannel.id} title={t("channels.deleteChannel")} label={t("channels.deleteChannelNamed", { name: selectedChannel.name })} question={t("channels.deleteChannelQuestion", { name: selectedChannel.name })} onConfirm={() => deleteChannel(selectedChannel.id)} />}
            </div>
        </div>
        <div className="flex min-h-0 flex-1">
            <div data-channel-navigation className="settings-network generation-workspace-controls hidden w-44 shrink-0 flex-col border-r border-(--channel-line) lg:flex">
                <div className="flex h-14 shrink-0 items-center justify-between px-4"><h2 className="m-0 text-sm font-semibold">{t("channels.channels")}</h2><Button type="button" variant="ghost" size="xs" className="w-6 px-0!" aria-label={t("channels.addChannel")} title={t("channels.addChannel")} onClick={addChannel}><Plus aria-hidden className="size-4" /></Button></div>
                <LayoutGroup id="config-channels-list">
                    <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-2 pb-3" onMouseLeave={() => setHoveredChannelId(null)}>
                        {channels.map((channel) => {
                            const active = selectedChannel?.id === channel.id;
                            return <div key={channel.id} className={styles.channelOption} data-active={active} onMouseEnter={() => setHoveredChannelId(channel.id)}>
                                <AnimatePresence>
                                    {hoveredChannelId === channel.id && !active ? (
                                        <motion.span layoutId="config-channel-hover" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ layout: MOTION_TAB_SPRING, opacity: { duration: 0.14 } }} aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-lg bg-foreground/[0.04]" />
                                    ) : null}
                                </AnimatePresence>
                                {active ? <motion.span layoutId="config-channel-active" transition={MOTION_TAB_SPRING} aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-lg bg-(--settings-hover)" /> : null}
                                <button type="button" className={`${styles.channelName} relative z-10 cursor-pointer py-2 text-left text-sm font-medium`} aria-current={active} title={channel.name} onClick={() => chooseChannel(channel.id)}>{channel.name}</button>
                                <span className="relative z-10"><RemoveNavigationItem compact title={t("channels.deleteChannel")} label={t("channels.deleteChannelNamed", { name: channel.name })} question={t("channels.deleteChannelQuestion", { name: channel.name })} onConfirm={() => deleteChannel(channel.id)} /></span>
                            </div>;
                        })}
                    </div>
                </LayoutGroup>
            </div>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {selectedChannel ? <div className="settings-network generation-workspace-controls shrink-0 border-b border-(--channel-line) p-4">
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                        <label className="grid min-w-0 gap-1.5 text-xs font-medium">{t("channels.channelName")}<Input className="settings-network-field text-sm! font-normal!" value={selectedChannel.name} onChange={(event) => updateChannel({ ...selectedChannel, name: event.target.value })} /></label>
                        <label className="grid min-w-0 gap-1.5 text-xs font-medium">{t("channels.baseUrl")}<Input className="settings-network-field text-sm! font-normal!" value={selectedChannel.baseUrl} onChange={(event) => updateChannel({ ...selectedChannel, baseUrl: event.target.value })} placeholder="https://api.example.com" /></label>
                    </div>
                </div> : null}
                {!newChannel ? <div data-channel-navigation className="settings-network generation-workspace-controls shrink-0 border-b border-(--channel-line) p-3 lg:hidden">
                    <div className="mb-2 flex items-center justify-between text-xs"><span>{t("channels.groups")}</span><Button type="button" variant="ghost" size="xs" className="w-6 px-0!" aria-label={t("channels.addGroup")} disabled={!selectedChannel} onClick={() => addGroup(selectedChannel!)}><Plus aria-hidden className="size-3.5" /></Button></div>
                    <div className="flex items-center gap-2">
                        <Select value={groupId} onValueChange={chooseGroup} disabled={!selectedChannel}>
                            <SelectTrigger aria-label={t("channels.selectGroupLabel")} className={styles.channelSelect}><SelectValue placeholder={t("channels.selectGroup")} /></SelectTrigger>
                            <SelectContent>{(selectedChannel?.groups ?? []).map((group) => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}</SelectContent>
                        </Select>
                        {selectedChannel && groupId && <RemoveNavigationItem key={groupId} title={t("channels.deleteGroup")} label={t("channels.deleteCurrentGroup")} question={t("channels.deleteCurrentGroupQuestion")} onConfirm={() => deleteGroup(selectedChannel, groupId)} />}
                    </div>
                </div> : null}
                <div className="flex min-h-0 flex-1">
                    {!newChannel ? <div data-channel-navigation className="settings-network generation-workspace-controls hidden w-40 shrink-0 flex-col border-r border-(--channel-line) lg:flex">
                        <div className="flex h-14 shrink-0 items-center justify-between px-4"><h2 className="m-0 text-sm font-semibold">{t("channels.groups")}</h2><Button type="button" variant="ghost" size="xs" className="w-6 px-0!" aria-label={t("channels.addGroup")} title={t("channels.addGroup")} disabled={!selectedChannel} onClick={() => addGroup(selectedChannel!)}><Plus aria-hidden className="size-4" /></Button></div>
                        <LayoutGroup id={`config-groups-list-${selectedChannel?.id ?? "none"}`}>
                            <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-2 pb-3" onMouseLeave={() => setHoveredGroupId(null)}>
                                {selectedChannel ? <>
                                    {selectedChannel.groups.map((group) => {
                                        const active = groupId === group.id;
                                        return <div key={group.id} className={styles.channelOption} data-active={active} onMouseEnter={() => setHoveredGroupId(group.id)}>
                                            <AnimatePresence>
                                                {hoveredGroupId === group.id && !active ? (
                                                    <motion.span layoutId="config-group-hover" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ layout: MOTION_TAB_SPRING, opacity: { duration: 0.14 } }} aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-lg bg-foreground/[0.04]" />
                                                ) : null}
                                            </AnimatePresence>
                                            {active ? <motion.span layoutId="config-group-active" transition={MOTION_TAB_SPRING} aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-lg bg-(--settings-hover)" /> : null}
                                            <button type="button" className={`${styles.channelName} relative z-10 cursor-pointer py-2 text-left text-sm`} aria-current={active} title={group.name} onClick={() => chooseGroup(group.id)}>{group.name}</button>
                                            <span className="relative z-10"><RemoveNavigationItem compact title={t("channels.deleteGroup")} label={t("channels.deleteGroupNamed", { name: group.name })} question={t("channels.deleteGroupQuestion", { name: group.name })} onConfirm={() => deleteGroup(selectedChannel, group.id)} /></span>
                                        </div>;
                                    })}
                                    {!selectedChannel.groups.length ? <p className="px-2 text-xs text-muted-foreground">{t("channels.addGroupHint")}</p> : null}
                                </> : <p className="px-2 text-xs text-muted-foreground">{t("channels.selectChannelFirst")}</p>}
                            </div>
                        </LayoutGroup>
                    </div> : null}
                    <div className="min-h-0 min-w-0 flex-1">
                        {/* 新建渠道填写密钥时会创建分组；key 不跟随分组变化，避免表单重建而丢失焦点和点击。 */}
                        {selectedChannel ? <FadeContent key={`${selectedChannel.id}:${newChannel ? "" : groupId ?? ""}`} y={5} duration={0.18} className="h-full min-h-0">
                            <ChannelEditorPanel channel={selectedChannel} groupId={groupId} onChange={updateChannel} newChannel={newChannel} />
                        </FadeContent> : <div className="flex h-full flex-col">
                            <h2 className="m-0 flex h-14 shrink-0 items-center border-b border-(--channel-line) px-4 text-sm font-semibold">{t("channels.models")}</h2>
                            <div className="flex flex-1 items-center justify-center px-6 text-sm text-muted-foreground">{t("channels.emptyHint")}</div>
                        </div>}
                    </div>
                </div>
            </div>
        </div>
    </div>;
}


function RemoveNavigationItem({ title, label, question, compact, onConfirm }: { title: string; label: string; question: string; compact?: boolean; onConfirm: () => void }) {
    return <ChannelRemoveConfirmation question={question} onConfirm={onConfirm}>
        <Button type="button" variant="ghost" size={compact ? "xs" : "default"} aria-label={label} title={title}
            className={`${styles.channelDelete} ${compact ? "w-6" : "w-8"} px-0!`}><Trash2 aria-hidden className={compact ? "size-3.5" : "size-4"} /></Button>
    </ChannelRemoveConfirmation>;
}
