import { createCallScriptSource } from "@infinite-canvas/model-runtime/call-scripts/template";
import { modelCapabilities } from "@infinite-canvas/shared/models";
import { currentLocale, t } from "@workbench/lib/i18n";

/** A prompt for the user's own AI assistant: write a single-file plugin straight into the local plugin folder. */
export function pluginAiPrompt(directory: string) {
    const language = currentLocale();
    return `Please write a plugin for the "Infinite Canvas" app and save it as ${directory}/<plugin-name>/client.js. Use only lowercase letters, digits and hyphens in the plugin name; the folder name is the plugin id.
Write every piece of user-facing text (titles, labels, descriptions, messages, plugin.json and GUIDE.md) in my language: ${language}.

1. File format and limits
- One ES module file, no build step. It is loaded as a standalone module: it can't import relative paths, npm packages or the SDK, and can't use JSX. Everything comes from the default export's contributions, the ctx passed to setup(ctx), and standard browser APIs.
- The default export may only have these fields, and any other field makes loading fail: contributions, setup, css. css is a style string; setup(ctx) may return a cleanup function that runs when the plugin is turned off.
- For UI, use React: const React = globalThis.InfiniteCanvasRuntime.React, and write React.createElement (no JSX); hooks such as React.useState work. There is no lucide-react or shadcn; draw icons with React.createElement("svg", ...) or short text, and don't use emoji as icons.
- A single-file plugin can't define commands or agentTools (they need validated schemas, which only built plugins can provide). To give the user a clickable action, use menus or nodeTools below; to react to canvas changes, use ctx.on.
- Contribution shape: { point: { id: "builtin:<extension-point>" }, id: "<plugin-name>:<name>", value }. The id must start with "<plugin-name>:". The host finds the extension point by point.id and validates value; a value with extra or wrong fields is skipped and logged in the browser console with a [plugins] prefix.
- Never put keys in the source. Trust the inputs instead of stacking defensive branches; put each field of multi-field objects on its own line and indent nested content.
- Also write plugin.json in the same folder: { "name": "Display name", "description": "One-line summary", "version": "1.0.0", "author": "Author" }. All four are required; they appear in the list and details under Settings → Plugins and are read even before the plugin is turned on.
- Also write GUIDE.md in the same folder as the user guide: what the plugin does, how to use it and any setup it needs. It appears in the plugin details.
- After changing files, click "Reload local plugins" under Settings → Plugins for the changes to take effect.

2. Extension points (point.id and value)
1. builtin:call-scripts model call scripts: { name, description, capability: "image"|"video"|"text"|"audio", source, logo?, invertInDark? }; see section 5.
2. builtin:menus menus: { id, locations: [...], transform({ ctx, canvas, target, items }) => new list }. transform must be a synchronous pure function that returns a new array; it can append, hide (hidden: true) or reorder items. Locations: canvas.projectMenu, canvas.toolbar, canvas.extensions (the bottom bar's extensions menu, the preferred entry point for plugins), canvas.zoomControls, canvas.nodeToolbar, canvas.selectionToolbar, canvas.create, canvas.connectionCreate, canvas.nodeContext, canvas.connectionContext. target.location names the location; node locations carry nodeId or nodeIds, and create and context-menu locations carry a canvas position. Menu items: { id: "<plugin-name>:xxx", type: "action", title, icon?, description?, tooltip?, disabled?, danger?, run: async () => {} }, { id, type: "separator" }, { id, type: "content", title, Content } (Content is a React component). In run, work on the canvas with canvas (canvas.transact(ops), canvas.getNodes(), canvas.getSelectedIds()).
3. builtin:node-tools buttons on the node's floating toolbar: { resolve(ctx) => null or { title, label, icon, run, active?, danger?, disabled?, defaultVisible? } }. ctx is the node context: ctx.node (id, type, title, position, width, height, metadata), ctx.transact(ops), ctx.updateMetadata(patch), ctx.updateNode({ title, width, height }), ctx.getUpstream(), ctx.getDownstream(), ctx.getNodes(), ctx.models, ctx.storage. Return null for nodes it doesn't apply to, for example text nodes only: if (ctx.node.type !== "text") return null. icon must be a React element or a string.
4. builtin:node-resources what a node outputs when it is upstream: { resolve(node, slotId) => null or { kind: "text"|"image"|"video"|"audio", text?, url?, storageKey? } }; only return content for your own custom node types.
5. builtin:nodes custom canvas nodes: { type, title, icon, defaultSize: { width, height }, Content, Panel?, defaultMetadata?, description?, showInCreateMenu?, hasSourceHandle?, hidePanel?, minimapColor?, onDoubleClick?, useBuiltinPanel? }. The contribution id must equal type and start with "<plugin-name>:". Content is a React component that receives { ctx } (the node context, including ctx.node.metadata, ctx.theme, ctx.isSelected and ctx.updateMetadata(patch)); take canvas colors from ctx.theme (ctx.theme.node.text, ctx.theme.node.muted, ctx.theme.node.stroke, ctx.theme.node.fill and so on) instead of hard-coding black and white. Panel is a component shown below the node that receives { ctx, onClose }; also set hidePanel: false and open it with ctx.openPanel(). useBuiltinPanel: { mode: "image"|"video"|"text"|"audio" } reuses a built-in generation panel.
6. builtin:panels panels opened from the canvas extensions menu: { id, title, Content }; Content receives { ctx, canvas, onClose }.
7. builtin:canvas-side-tabs tabs in the canvas's left panel: { title, icon?, Content }; Content receives { ctx, view }, and view.focusNode(nodeId) jumps to a node.
8. builtin:pages standalone pages: { id, title, icon?, navigation?: true, Content }; with navigation: true the page joins the main navigation.
9. builtin:settings plugin settings tabs: { id, title, Content }, shown under Settings → Plugins → plugin details.
10. builtin:themes color themes: { id, name, description, mode: "light"|"dark", background, panel, surface, text, muted, border, accent, accentText, canvasTheme? }. id must equal the contribution id and colors are CSS color strings; the optional canvasTheme overrides parts of the canvas colors in three groups: canvas, node and toolbar. Once registered, the user picks it under Settings → Appearance.
11. builtin:navigation rewrites the main navigation: { transform({ ctx, items }) => items }; items are { id, title, hidden? } and can be hidden or reordered.
12. builtin:application-actions rewrites the app menu: { transform({ ctx, target, items }) => items }; items are { id, title, type: "action", run }, or type route (to) or external (href).
13. builtin:sync-transports sync connections (advanced: you implement reading and writing yourself; not recommended in a single file).

3. ctx and canvas operations
- The ctx in setup(ctx): ctx.id, ctx.signal, ctx.storage.get(key) / set(key, value) / remove(key) (the plugin's private JSON data), ctx.files.read / write / remove (private files as Blobs), ctx.models (below), ctx.on(event, handler) (returns an unsubscribe function and is removed automatically when the plugin is turned off), ctx.onDispose(cleanup), ctx.emit / ctx.onMessage, ctx.appearance.select(theme id or null), ctx.images.store / preview / read, ctx.media.read. There is no current canvas during setup, so don't call ctx.canvas() there; when you need the canvas, use the canvas a menu transform receives, the node context, or the canvas a panel's Content receives.
- Events for ctx.on: document.committed ({ projectId, revision, source, operation }), document.saved, document.saveFailed, selection.changed, viewport.changed, result.applied (after a generation result is written to nodes, with kind and nodeIds), model.call.started, model.call.finished. Avoid event loops when writing to the canvas from a handler; source tells you where a change came from.
- Models through ctx.models (each method takes a single object): generateText({ prompt, system?, model?, onDelta? }) returns { text }; generateImage({ prompt, references?, count?, size?, model? }) returns { images: [dataURL] }; generateVideo / submitVideo generate video; listModels({ capability? }) returns the available models; defaultModel({ capability }) returns the default model id. They use the models and keys the host already has configured and throw when nothing is configured, so wrap them in try/catch and tell the user.
- The canvas object (PluginCanvas): getNodes(), getConnections(), getSelectedIds(), getSnapshot(), transact(ops) (returns a Promise; await it before anything that depends on the write), undo(), redo(), setSelection({ nodeIds, connectionId: null }), setViewport({ x, y, k }), on(event, handler).
- Canvas nodes are { id, type, title, position: { x, y }, width, height, metadata }, where type is text, image, video, audio, group or a plugin's custom type. A text node's content is in metadata.content; image, video and audio media live in metadata (read node.metadata and reuse existing fields; don't guess field names, and print the node structure first if unsure).
- transact ops (an array committed at once; if any fails, none take effect):
  - { type: "add_node", node: { id, type: "text", title, position: { x, y }, width: 340, height: 240, metadata: { content: "Text", status: "success", fontSize: 14 } } } (generate a unique id yourself; don't overlap existing nodes: read canvas.getNodes() first to find free space)
  - { type: "update_node", id, patch?: { title?, position?, width?, height?, metadata? }, metadata? } (metadata merges only the fields you pass)
  - { type: "move_nodes", items: [{ id, x?, y?, dx?, dy? }] } (absolute coordinates or relative offsets)
  - { type: "delete_node", ids: [...] }
  - { type: "connect_nodes", connection: { id, fromNodeId, toNodeId } }
  - { type: "delete_connections", ids: [...], all?: true }
  - { type: "group_nodes", ids, id, title }, { type: "ungroup_nodes", ids }, { type: "set_group_members", groupId, nodeIds }
- Note: apart from these interfaces, don't touch the host's internal objects, DOM structure, localStorage or network storage, and don't use eval.

4. Examples (pick what you need; don't copy them all)
Example 1: a button in the bottom bar's extensions menu that appends text to the selected text nodes
export default {
    contributions: [
        {
            point: { id: "builtin:menus" },
            id: "<plugin-name>:menu",
            value: {
                id: "<plugin-name>:menu",
                locations: ["canvas.extensions"],
                transform({ canvas, items }) {
                    return [
                        ...items,
                        {
                            id: "<plugin-name>:append",
                            type: "action",
                            title: "Append signature",
                            async run() {
                                const ids = canvas.getSelectedIds();
                                const ops = canvas.getNodes()
                                    .filter((node) => ids.includes(node.id) && node.type === "text")
                                    .map((node) => ({
                                        type: "update_node",
                                        id: node.id,
                                        metadata: { content: node.metadata.content + "\\n— Signature" },
                                    }));
                                await canvas.transact(ops);
                            },
                        },
                    ];
                },
            },
        },
    ],
};

Example 2: a floating node button that rewrites a text node with a text model
const React = globalThis.InfiniteCanvasRuntime.React;
export default {
    contributions: [
        {
            point: { id: "builtin:node-tools" },
            id: "<plugin-name>:polish",
            value: {
                resolve(ctx) {
                    if (ctx.node.type !== "text") return null;
                    return {
                        title: "Polish text",
                        label: "Polish",
                        icon: React.createElement("span", null, "P"),
                        async run() {
                            const result = await ctx.models.generateText({ prompt: "Polish the text below and return only the result:\\n" + ctx.node.metadata.content });
                            await ctx.updateMetadata({ content: result.text });
                        },
                    };
                },
            },
        },
    ],
};

Example 3: a custom node (counter) that keeps its state in metadata
const React = globalThis.InfiniteCanvasRuntime.React;
function Counter({ ctx }) {
    const count = ctx.node.metadata.count || 0;
    return React.createElement(
        "button",
        {
            style: { width: "100%", height: "100%", color: ctx.theme.node.text },
            onClick: () => ctx.updateMetadata({ count: count + 1 }),
        },
        "Clicks: " + count,
    );
}
export default {
    contributions: [
        {
            point: { id: "builtin:nodes" },
            id: "<plugin-name>:counter",
            value: {
                type: "<plugin-name>:counter",
                title: "Counter",
                icon: "+",
                defaultSize: { width: 240, height: 120 },
                hidePanel: true,
                Content: Counter,
            },
        },
    ],
};

Example 4: listen for finished generations (setup + events)
export default {
    contributions: [],
    setup(ctx) {
        return ctx.on("result.applied", (event) => {
            console.log("Generation finished", event.kind, event.nodeIds);
        });
    },
};

Example 5: a theme
export default {
    contributions: [
        {
            point: { id: "builtin:themes" },
            id: "<plugin-name>:ocean",
            value: {
                id: "<plugin-name>:ocean",
                name: "Deep sea",
                description: "Deep blue background",
                mode: "dark",
                background: "#0b1d2a",
                panel: "#102a3b",
                surface: "#16384d",
                text: "#e6f1f7",
                muted: "#8fb0c2",
                border: "#1f4660",
                accent: "#38bdf8",
                accentText: "#04202e",
            },
        },
    ],
};

5. Model call scripts (builtin:call-scripts)
One script's contribution:
{
    point: { id: "builtin:call-scripts" },
    id: "<plugin-name>:<script-name>",
    value: {
        name: "Display name",
        description: "One-line summary",
        capability: "image",
        source: "async function main(params) { ... }",
    },
}

Call script rules:
- name and description appear under Settings → Plugins.
- The contribution id must start with "<plugin-name>:".
- capability is one of image, video, text or audio, and each script serves one purpose; it is only called after the user binds it to a model with the same purpose under Settings → Channels.
- source is the script's source code as a string and must define async function main(params). Scripts run in the browser or a local service through new Function, so they can't use import, require or Node-only APIs: only standard JavaScript and what params provides.
- If you write source inside a template string, don't use backticks or \${} inside it; for line breaks use \\n with proper escaping, or build the string with plain concatenation.
- Never put keys in the source; read the key only from params.apiKey. Send requests with the utils methods, which use the channel's proxy and abort signal automatically.
- Trust the inputs instead of stacking defensive branches; put each field of multi-field objects such as request config and request bodies on its own line, and indent nested content.
- On failure, just throw new Error(...); the app turns errors into messages for the user.

Common mistakes:
- For text, params.prompt is an empty string, so don't use it. The conversation is in params.messages ([{ role, content }], where content is a string or an array of { type: "text", text } and { type: "image_url", image_url: { url } }); usually take the last user message, or forward all of messages to the model.
- For text, when params.tools is present it is a canvas chat: return the result of utils.runTextAgent(protocol, settings), { text, messages }, instead of building tool calls yourself. You can ignore this if you don't need canvas chat.
- utils.onDelta(text) takes the full text so far, not a delta; when streaming, still return the full text.
- images, videos and audios are arrays of original links and aren't downloaded in advance; use utils.toBlob / utils.toDataUrl when you need a file or Base64, and utils.toPublicUrl when you need a public link.
- Unset fields in options are undefined; when polling a video task, options is empty.

Starting templates for each purpose (the app calls main(params); the comments list every parameter and utils method available for that purpose. Write source for the purpose you need, and don't leave SCRIPT_NOT_IMPLEMENTED in):

${modelCapabilities.map((capability) => `[${capability}]\n${createCallScriptSource(capability)}`).join("\n\n")}

Return values (returning the wrong type or an empty value shows "couldn't read the generation result"):
- image: return an array of URLs, data URLs, or { url } / { b64_json }; at least one.
- text: return a non-empty string (normal calls); for canvas chat (params.tools present), return the result of utils.runTextAgent, { text, messages }.
- audio: return a Blob, URL, data URL, Base64, or { url } / { b64_json }.
- video: this is an asynchronous task that the app creates and then polls.
  - When params.taskId is empty: create the task and return { id: "task id" } (id must be a non-empty string); if the service finishes synchronously, you may return the video URL, a Blob or { url } directly.
  - When params.taskId is set: check once and return { status: "pending" }, { status: "failed", message: "reason" } or { status: "completed", result: { url } }; don't loop and wait inside the script.

When you're done, check:
1. The default export has only contributions, setup and css; plugin.json (name, description, version, author) and GUIDE.md are written; there are no imports, JSX or SDK dependencies.
2. Every contribution's point.id and value fields match the description above with no extra fields; ids start with "<plugin-name>:", node type ids equal type, and theme ids equal the contribution id.
3. Menu transforms are synchronous pure functions; node tools return null where they don't apply; every canvas write awaits transact.
4. Call scripts: capability matches the return type, text reads messages rather than prompt, and there are no keys in the source.
5. New nodes don't overlap existing ones, and colors come from ctx.theme instead of hard-coded black and white.
Tell me when you're done and I'll turn it on under Settings → Plugins. If that fails, I'll send you the browser console logs that start with [plugins]; please fix it based on them.

${t("workbench:plugins.aiPromptRequest")}`;
}
