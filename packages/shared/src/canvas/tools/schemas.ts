import { z } from "zod";

const recordSchema = z.record(z.unknown());
const positionSchema = z.object({ x: z.number(), y: z.number() });
const viewportSchema = z.object({ x: z.number(), y: z.number(), k: z.number() });
const nodeTypeSchema = z.enum(["image", "text", "video", "audio", "group"]);
const nodePatchSchema = z.object({ title: z.string().optional(), position: positionSchema.optional(), width: z.number().optional(), height: z.number().optional(), metadata: recordSchema.optional() }).strict();
const generationModeSchema = z.enum(["text", "image", "video", "audio"]);
const moveNodesSchema = z.object({ items: z.array(z.object({ id: z.string(), x: z.number().optional(), y: z.number().optional(), dx: z.number().optional(), dy: z.number().optional() })).min(1) });
const groupNodesSchema = z.object({ ids: z.array(z.string()).min(1), title: z.string().optional() });
const ungroupNodesSchema = z.object({ ids: z.array(z.string()).min(1) });
const groupMembersSchema = z.object({ groupId: z.string(), nodeIds: z.array(z.string()) });

/** Canvas Agent 对外提供的工具名称。 */
export const toolNames = [
    "canvas_get_state",
    "canvas_get_nodes",
    "canvas_list_models",
    "canvas_apply_ops",
    "canvas_list_references",
    "canvas_insert_media",
    "canvas_view_image",
    "canvas_create_text_nodes",
    "canvas_create_generation_flow",
    "generation_get_status",
    "prompts_search",
    "assets_list",
    "assets_add",
] as const;
export type ToolName = (typeof toolNames)[number];

export const canvasOpSchema = z.discriminatedUnion("type", [
    z.object({ type: z.literal("add_node"), nodeType: nodeTypeSchema.optional(), id: z.string().optional(), title: z.string().optional(), x: z.number().optional(), y: z.number().optional(), width: z.number().optional(), height: z.number().optional(), position: positionSchema.optional(), metadata: recordSchema.optional() }).passthrough(),
    z.object({ type: z.literal("update_node"), id: z.string(), patch: nodePatchSchema.optional(), metadata: recordSchema.optional() }).passthrough(),
    moveNodesSchema.extend({ type: z.literal("move_nodes") }),
    groupNodesSchema.extend({ type: z.literal("group_nodes"), id: z.string().optional() }),
    ungroupNodesSchema.extend({ type: z.literal("ungroup_nodes") }),
    groupMembersSchema.extend({ type: z.literal("set_group_members") }),
    z.object({ type: z.literal("delete_node"), id: z.string().optional(), ids: z.array(z.string()).optional() }).passthrough(),
    z.object({ type: z.literal("delete_connections"), id: z.string().optional(), ids: z.array(z.string()).optional(), all: z.boolean().optional() }).passthrough(),
    z.object({ type: z.literal("connect_nodes"), id: z.string().optional(), fromNodeId: z.string(), toNodeId: z.string() }).passthrough(),
    z.object({ type: z.literal("set_viewport"), viewport: viewportSchema }).passthrough(),
    z.object({ type: z.literal("select_nodes"), ids: z.array(z.string()) }).passthrough(),
    z.object({ type: z.literal("run_generation"), nodeId: z.string(), mode: generationModeSchema.optional(), prompt: z.string().optional() }).passthrough(),
]);

const textNodeSchema = z.object({
    text: z.string(),
    title: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
});

const generationOptionsSchema = z.object({
    model: z.string().optional(),
    size: z.string().optional(),
    quality: z.string().optional(),
    count: z.number().optional(),
    seconds: z.string().optional(),
    vquality: z.string().optional(),
    generateAudio: z.string().optional(),
    watermark: z.string().optional(),
    videoMode: z.string().optional(),
    audioVoice: z.string().optional(),
    audioFormat: z.string().optional(),
    audioSpeed: z.string().optional(),
    audioInstructions: z.string().optional(),
});

const generationFlowSchema = z.object({
    prompt: z.string(),
    title: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    referenceNodeIds: z.array(z.string()).optional().describe("IDs of existing reference nodes or group nodes. Groups expand to the valid text, images, video and audio inside them, and the same media is never used twice."),
});

export const toolInputSchemas = {
    canvas_get_state: z.object({ ids: z.array(z.string()).optional(), types: z.array(nodeTypeSchema).optional(), selectedOnly: z.boolean().optional(), groupId: z.string().optional(), keyword: z.string().optional(), includeConnections: z.boolean().optional(), offset: z.number().int().min(0).optional() }),
    canvas_get_nodes: z.object({ ids: z.array(z.string()).min(1).max(50) }),
    canvas_list_models: z.object({ capability: generationModeSchema.optional(), keyword: z.string().optional() }),
    canvas_apply_ops: z.object({ ops: z.array(canvasOpSchema).max(200) }),
    canvas_list_references: z.object({}),
    canvas_insert_media: z.object({ assetId: z.string().optional(), storageKey: z.string().optional(), title: z.string().optional(), x: z.number().optional(), y: z.number().optional() }),
    canvas_view_image: z.object({ nodeId: z.string().optional(), storageKey: z.string().optional() }),
    canvas_create_text_nodes: z.object({ items: z.array(textNodeSchema).min(1), x: z.number().optional(), y: z.number().optional(), gap: z.number().optional(), direction: z.enum(["row", "column"]).optional() }),
    canvas_create_generation_flow: generationFlowSchema.extend({ mode: generationModeSchema.optional(), autoRun: z.boolean().optional() }).merge(generationOptionsSchema),
    generation_get_status: z.object({ scope: z.enum(["all", "canvas", "image", "video"]).optional(), taskId: z.string().optional(), nodeIds: z.array(z.string()).optional(), limit: z.number().optional() }),
    prompts_search: z.object({ keyword: z.string().optional(), category: z.string().optional(), tags: z.array(z.string()).optional(), page: z.number().optional(), pageSize: z.number().optional() }),
    assets_list: z.object({ ids: z.array(z.string()).optional(), includeContent: z.boolean().optional(), kind: z.enum(["all", "text", "image", "video"]).optional(), keyword: z.string().optional(), page: z.number().optional(), pageSize: z.number().optional() }),
    assets_add: z.object({ kind: z.enum(["text", "image"]), title: z.string(), content: z.string().optional(), imageUrl: z.string().optional(), source: z.string().optional(), note: z.string().optional() }),
} satisfies Record<ToolName, z.AnyZodObject>;

export const toolDescriptions: Record<ToolName, string> = {
    canvas_get_state: "Read a compact canvas overview: node IDs, types, titles, positions, sizes, status, group members and text previews. Filter by any combination of ids, types, selectedOnly, groupId and keyword; includeConnections=false leaves out connections, otherwise related connections are returned. At most 200 nodes are returned at once; when there are more, truncated is true, so page with offset or narrow the filter. Read full text and generation settings by ID with canvas_get_nodes. All positions are absolute canvas coordinates.",
    canvas_get_nodes: "Read the full text, generation settings, media sizes and group members of nodes by ids (up to 50). Media encodings, past image content and internal fields aren't returned; IDs that don't exist are listed in missingIds.",
    canvas_list_models: "Look up available model IDs, what they're for and the current default models; filter by capability and keyword. Pass the returned id when generating, and don't guess model names.",
    canvas_apply_ops: "Apply batch operations to the canvas; returns only what changed and the IDs of nodes whose generation was submitted. Up to 200 ops at once. Supported types: add_node, update_node (title/position/width/height/metadata; text goes in metadata.content and prompts in metadata.prompt), move_nodes (absolute coordinates or dx/dy), group_nodes, ungroup_nodes, set_group_members, delete_node, delete_connections, connect_nodes, set_viewport, select_nodes, run_generation (submittedNodeIds only means submitted). New nodes may specify an id so later ops in the same batch can refer to them; a new node that overlaps existing ones is moved to the right automatically, so trust the returned position. Groups are real groups: group_nodes groups existing nodes, so don't use a text heading instead. Nested groups aren't supported, and a group can be the source of a connection but not the target. Moving a group moves its members, unless the same batch sets member positions explicitly. ungroup_nodes dissolves a group or moves members out of it; set_group_members replaces the full member list with nodeIds. Deleting a group keeps its members; to delete members, list their IDs explicitly.",
    canvas_list_references: "List the 50 most recent reference images uploaded in the current project's chat, with storageKey, name and original size; image data isn't returned.",
    canvas_insert_media: "Place media on the current canvas at its original aspect ratio and return the new node ID. assetId comes from assets_list and supports text, images, video and audio; storageKey comes from canvas_list_references and inserts the original of an image uploaded in chat. Optional x and y set the position; by default it goes to the right of existing content. The node can then be used in referenceNodeIds of a generation flow. Don't use empty placeholder nodes or invent image URLs.",
    canvas_view_image: "View image content: nodeId reads an image node (for image sets, the first successful image), or storageKey reads an image from assets, reference images or node details. Returns the image scaled so its long side is 1024, for judging generation results or understanding reference images; to handle several images, view them one at a time.",
    canvas_create_text_nodes: "Create one or more text nodes; fill items with text, title and an optional position, and lay them out together.",
    canvas_create_generation_flow: "Create a generation flow. mode picks text/image/video/audio, and referenceNodeIds reuses existing media. autoRun=true submits the generation; leaving it out or false only creates the flow. Returns createdNodeIds, the changed nodes and submittedNodeIds; after submitting, check results with generation_get_status.",
    generation_get_status: "Check generation records for the current canvas and workbench. scope filters by source, taskId looks up a record number returned by the workbench, and nodeIds looks up canvas nodes. Batch results include success and failure counts and the local call IDs in taskIds.",
    prompts_search: "Search the prompt library (a third-party prompt collection), filtering by keyword, category and tags with page/pageSize paging. Returns titles, prompts, categories and tags.",
    assets_list: "List the user's My assets, filtering by ids, kind and keyword, with paging. By default only IDs and summaries are returned; includeContent=true reads the original text (up to 20 per page then) or image storage keys and sizes. Media encodings aren't returned.",
    assets_add: "Add an item to My assets. For kind=text pass the text in content; for kind=image pass an image URL or data URL in imageUrl. title, source and note are optional.",
};
