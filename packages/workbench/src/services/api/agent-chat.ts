import { nanoid } from "nanoid";
import type { ModelMessage } from "ai";
import { formatChatImagePrompt } from "@infinite-canvas/shared/chat";
import { PluginError } from "@infinite-canvas/shared/plugins";

import { useAgentStore } from "@workbench/stores/use-agent-store";
import { useCanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import { agentHistoryReady, confirmChatSubmission, useAgentChatStore, type AgentChatImage, type AgentChatItem, type ChatSubmission } from "@workbench/stores/use-agent-chat-store";
import { channelWrites, resolveModelRequestConfig, useConfigStore } from "@workbench/stores/use-config-store";
import { callScriptsReady } from "@workbench/stores/use-call-script-store";
import { createCanvasTools } from "@workbench/lib/agent/canvas-tools";
import { runModelCall } from "./model-plugin";
import type { TextAgentResult } from "./text-agent";
import { currentLocale, t } from "@workbench/lib/i18n";

const instructions = () => "You are the infinite canvas assistant. Start with canvas_get_state for a compact overview, and use canvas_get_nodes by ID when you need full content; use selectedOnly for the selection and canvas_apply_ops for batch changes. Write operations return only what changed, so there is no need to reread the whole canvas each time. Use canvas_list_models to look up models instead of guessing model names; always generate with canvas_create_generation_flow, where autoRun=true submits the generation and false only creates the flow. Work only in the current project, and respect each node's original content and image aspect ratio. To group nodes, create a real group with group_nodes in canvas_apply_ops rather than using a text heading; adjust members with set_group_members and dissolve with ungroup_nodes. Moving a group moves its members; deleting a group keeps its members. You can look at reference images the user uploaded directly; to place an original image or an item from My assets on the canvas, use canvas_insert_media (storageKey for reference images, assetId for assets), and never redraw images or invent image URLs or encodings. Use canvas_list_references for earlier reference images and canvas_view_image to inspect image content or generation results; node IDs returned after inserting can be used as referenceNodeIds in a generation flow. After submitting a generation, check the result with generation_get_status and never describe a submitted job as finished. After a tool failure or interruption, check the actual canvas state first and don't resubmit paid generations. Never reveal keys, internal errors or raw tool responses to the user. " + `Reply in the user's language; the app is set to ${currentLocale()}.`;

type AgentMessageOptions = { images?: AgentChatImage[]; compact?: boolean; submission?: ChatSubmission; signal?: AbortSignal; onSaved?: (state: "current" | "advanced" | "previous") => void; onSaveError?: (error: unknown) => void };

export function createChatSubmission(projectId: string, prompt: string, images?: AgentChatImage[], reservedThread?: string, previous?: ChatSubmission): ChatSubmission {
    const selected = useAgentChatStore.getState().activeThreadIds[projectId];
    return {
        projectId, selected, threadId: selected ?? reservedThread ?? nanoid(), item: { id: previous?.item.id ?? nanoid(), role: "user", text: prompt, images: images?.map((image) => ({ ...image })) },
        previous: previous?.item, base: previous?.write?.before,
        message: { role: "user", content: images?.length ? [
            { type: "text", text: formatChatImagePrompt(prompt, images) },
            ...images.map((image) => ({ type: "file" as const, data: image.storageKey, mediaType: image.mimeType })),
        ] : prompt },
    };
}

export async function stopAgentMessage(projectIds: readonly string[]) {
    const run = useAgentChatStore.getState().run;
    if (!run || !projectIds.includes(run.projectId)) return;
    run.controller.abort();
    await run.done;
}

export async function sendAgentMessage(projectId: string, prompt: string, options: AgentMessageOptions = {}) {
    const agent = useAgentStore.getState();
    const context = agent.canvasContext;
    const history = useAgentChatStore.getState();
    const selected = history.activeThreadIds[projectId];
    if ((!prompt && !options.images?.length && !options.compact) || history.run || agent.runningThreadId || history.receiving.has(selected) || history.deletions.has(selected) || !useCanvasStore.getState().openProject(projectId)) return;
    if (!context || context.snapshot.projectId !== projectId || context.signal.aborted || options.signal?.aborted) return;
    const submission = options.compact ? undefined : options.submission ?? createChatSubmission(projectId, prompt, options.images);
    if (submission && (submission.started || submission.projectId !== projectId || submission.selected !== selected)) return;
    const controller = new AbortController();
    let finish!: () => void;
    const run = { projectId, threadId: submission?.threadId ?? selected, controller, done: new Promise<void>((resolve) => { finish = resolve; }) };
    useAgentChatStore.setState({ run });
    const stop = () => controller.abort(context.signal.reason);
    const leave = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener("abort", leave, { once: true });
    context.signal.addEventListener("abort", stop, { once: true });
    const unsubscribe = useAgentStore.subscribe((state) => {
        if (state.canvasContext?.signal !== context.signal || state.canvasContext.snapshot.projectId !== projectId) controller.abort();
    });
    const watchThread = useAgentChatStore.subscribe((state, old) => {
        const next = state.activeThreadIds[projectId];
        if (next !== old.activeThreadIds[projectId] && !(submission?.started && !selected && next === submission.threadId)) controller.abort();
    });
    agent.setAgentState({ controller });
    try {
        await Promise.all([agentHistoryReady, callScriptsReady]);
        controller.signal.throwIfAborted();
        const current = useAgentChatStore.getState();
        if (!useCanvasStore.getState().openProject(projectId) || current.activeThreadIds[projectId] !== selected) return;
        if (selected && !current.threads.some((thread) => thread.id === selected && thread.projectId === projectId)) return;
        if (submission) {
            const state = await confirmChatSubmission(submission, controller.signal);
            controller.signal.throwIfAborted();
            if (useAgentChatStore.getState().activeThreadIds[projectId] !== selected) return;
            submission.started = true;
            options.signal?.removeEventListener("abort", leave);
            options.onSaved?.(state);
            if (!selected) current.selectThread(projectId, submission.threadId);
            if (state !== "current") return;
        }
        if (!run.threadId) return;
        await runAgentMessage(projectId, run.threadId, options, controller);
    } catch (error) {
        if (!controller.signal.aborted) {
            console.error("[agent] message failed", error);
            if (submission && !submission.started) {
                options.onSaveError?.(error);
                const current = useAgentChatStore.getState();
                if (error instanceof PluginError && error.code === "PLUGIN_CONFLICT" && !selected && !current.activeThreadIds[projectId] && current.threads.some((row) => row.id === submission.threadId && row.projectId === projectId)) current.selectThread(projectId, submission.threadId);
            }
        }
    } finally {
        context.signal.removeEventListener("abort", stop);
        options.signal?.removeEventListener("abort", leave);
        unsubscribe();
        watchThread();
        if (useAgentChatStore.getState().run === run) {
            useAgentChatStore.setState({ run: null });
            if (useAgentStore.getState().controller === controller) agent.setAgentState({ runningThreadId: "", controller: null, liveItems: [], compacting: false });
        }
        finish();
    }
}

async function runAgentMessage(projectId: string, threadId: string, options: AgentMessageOptions, controller: AbortController) {
    const agent = useAgentStore.getState();
    const history = useAgentChatStore.getState();
    const thread = useAgentChatStore.getState().threads.find((item) => item.id === threadId)!;
    let items: AgentChatItem[] = [...thread.items];
    const messages: ModelMessage[] = [...thread.messages];
    let contextMessages = [...(thread.contextMessages ?? thread.messages)];
    let contextTokens = thread.contextTokens;
    const { signal } = controller;
    const toolItemIds = new Map<string, string>();
    let assistantId = "";
    let compacted = false;
    let failureMessage = t("workbench:agentChat.noTextModel");
    agent.setAgentState({ runningThreadId: threadId, controller, liveItems: items, activeTab: "chat" });
    const updateItem = (id: string, patch: Partial<AgentChatItem>) => {
        items = items.map((item) => item.id === id ? { ...item, ...patch } : item);
        agent.setAgentState({ liveItems: items });
    };
    try {
        await channelWrites.flush();
        signal.throwIfAborted();
        const config = useConfigStore.getState().config;
        const requestConfig = resolveModelRequestConfig(config, config.textModel);
        requestConfig.reasoningEffort = requestConfig.agentSettings?.reasoningEffort ?? config.reasoningEffort;
        failureMessage = t("workbench:agentChat.replyIncomplete");
        const result = await runModelCall<TextAgentResult>({
            capability: "text",
            script: requestConfig.script,
            config: requestConfig,
            tools: await createCanvasTools(projectId, signal),
            messages: [{ role: "system", content: `${instructions()}\nCurrent project: ${projectId}\n${config.systemPrompt}` }, ...contextMessages],
            signal,
            contextTokens,
            compactContext: options.compact,
            onAgentCompacting: (compacting) => agent.setAgentState({ compacting }),
            onAgentContextCompacted: (compactedMessages, usage) => {
                signal.throwIfAborted();
                compacted = true;
                contextMessages = compactedMessages.slice(1);
                contextTokens = undefined;
                items = [...items, { id: nanoid(), role: "notice", text: t("workbench:agentChat.compacted"), usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, reasoningTokens: usage.outputTokenDetails.reasoningTokens, cacheReadTokens: usage.inputTokenDetails.cacheReadTokens } }];
                agent.setAgentState({ liveItems: items });
                history.updateThread(threadId, { items, contextMessages: [...contextMessages], contextTokens });
            },
            onAgentStepStart: () => {
                signal.throwIfAborted();
                if (useAgentStore.getState().canvasContext?.snapshot.projectId !== projectId) { controller.abort(); signal.throwIfAborted(); }
                if (useAgentChatStore.getState().storageError) {
                    failureMessage = t("workbench:agentChat.saveFailed");
                    throw new Error("CHAT_STORAGE_UNAVAILABLE");
                }
            },
            onAgentEvent: (event) => {
                if (event.type === "start-step") {
                    assistantId = nanoid();
                    items = [...items, { id: assistantId, role: "assistant", text: "", status: "running" }];
                    agent.setAgentState({ liveItems: items });
                } else if (event.type === "finish-step") {
                    contextTokens = event.usage.inputTokens !== undefined && event.usage.outputTokens !== undefined ? event.usage.inputTokens + event.usage.outputTokens : undefined;
                    updateItem(assistantId, {
                        status: "done",
                        outputTokensPerSecond: event.usage.outputTokens !== undefined && event.performance.timeToFirstOutputMs !== undefined && event.performance.responseTimeMs > event.performance.timeToFirstOutputMs
                            ? event.performance.outputTokensPerSecond : undefined,
                        usage: {
                            inputTokens: event.usage.inputTokens,
                            outputTokens: event.usage.outputTokens,
                            reasoningTokens: event.usage.outputTokenDetails.reasoningTokens,
                            cacheReadTokens: event.usage.inputTokenDetails.cacheReadTokens,
                        },
                    });
                    history.updateThread(threadId, { items, messages: [...messages], contextMessages: [...contextMessages], contextTokens });
                } else if (event.type === "text-delta") {
                    const item = items.find((item) => item.id === assistantId)!;
                    updateItem(assistantId, { text: item.text + event.text });
                } else if (event.type === "tool-call") {
                    const id = nanoid();
                    toolItemIds.set(event.toolCallId, id);
                    items = [...items, { id, role: "tool", text: t("workbench:agentChat.toolRunning"), toolName: event.toolName, status: "running" }];
                    agent.setAgentState({ liveItems: items });
                } else if (event.type === "tool-result") {
                    const failed = (event.output as { ok: boolean }).ok === false;
                    updateItem(toolItemIds.get(event.toolCallId)!, { status: failed ? "failed" : "done", text: failed ? t("workbench:agentChat.toolFailed") : t("workbench:agentChat.toolDone") });
                } else if (event.type === "tool-error") {
                    updateItem(toolItemIds.get(event.toolCallId)!, { status: "failed", text: t("workbench:agentChat.toolFailed") });
                }
            },
            onAgentStepEnd: (step) => { messages.push(...step.response.messages); contextMessages.push(...step.response.messages); },
        });
        if (options.compact) {
            if (!compacted) throw new Error("CHAT_COMPACTION_FAILED");
            return;
        }
        if (typeof result === "string" || !result.messages || !assistantId) {
            failureMessage = t("workbench:agentChat.toolsUnsupported");
            throw new Error("TEXT_TOOLS_UNSUPPORTED");
        }
        signal.throwIfAborted();
        if (!result.text) throw new Error("TEXT_EMPTY");
    } catch (error) {
        if (error instanceof Error && error.message === "TEXT_PROXY_FAILED") failureMessage = t("workbench:agentChat.proxyFailed");
        if (error instanceof Error && error.message === "TEXT_NETWORK_FAILED") failureMessage = t("workbench:agentChat.networkFailed");
        if (error instanceof Error && error.message === "CHAT_COMPACTION_FAILED") failureMessage = t("workbench:agentChat.compactionFailed");
        if (error instanceof Error && error.message === "CHAT_CONTEXT_TOO_RECENT") failureMessage = t("workbench:agentChat.contextTooRecent");
        if (error instanceof Error && error.message === "CHAT_REFERENCE_MISSING") failureMessage = t("workbench:agentChat.referenceMissing");
        if (error instanceof Error && error.message === "TEXT_REASONING_UNSUPPORTED") failureMessage = t("workbench:agentChat.reasoningUnsupported");
        const text = signal.aborted ? t("workbench:agentChat.stopped") : failureMessage;
        items = items.map((item) => item.status === "running" ? { ...item, status: "failed" } : item);
        items.push({ id: nanoid(), role: "error", text });
        history.updateThread(threadId, { items, messages: [...messages], contextMessages: [...contextMessages], contextTokens });
    }
}
