import { sharedText } from "../../messages.js";

const messages: Record<string, string> = {
    CANVAS_DISCONNECTED: "The target page disconnected. Reconnect, then continue.",
    CANVAS_NOT_OPEN: "Open a specific canvas first, then try this again.",
    CANVAS_CHANGED: "The canvas was switched. Read the target canvas again, then continue.",
    CANVAS_TIMEOUT: "The canvas hasn't returned a result yet. Check the actual state first, and don't resubmit the generation.",
    UNKNOWN_TOOL: "That tool doesn't exist. Reload the tool list.",
    TOOL_CANCELLED: "This tool call was stopped.",
    INVALID_ARGUMENTS: "The arguments don't match what the tool expects. Fix them as the tool description says.",
    INVALID_PATH: "Provide a page path on this site.",
    NODE_NOT_FOUND: "Some nodes no longer exist. Read the canvas again and use existing node IDs.",
    STORAGE_UNAVAILABLE: "The canvas hasn't been saved. Make sure the storage location is available and try again.",
    CONNECTION_ID_EXISTS: "That connection ID already exists. Use a new ID.",
    NODE_ID_EXISTS: "That node ID already exists. Use a new ID.",
    GROUP_NOT_FOUND: "The group doesn't exist, or the selected nodes aren't grouped.",
    GROUP_REQUIRES_MEMBERS: "A group needs at least two members. Add more nodes.",
    GROUP_MEMBER_INVALID: "Members must be regular nodes on the current canvas, not groups.",
    GROUP_CONNECTION_TARGET: "A group can only be the source of a connection. Connect it to the node that should generate.",
    ASSET_NOT_FOUND: "That asset doesn't exist. Look up the asset list again.",
    REFERENCE_IMAGE_MISSING: "This reference image can't be found in the current project. Choose or upload it again.",
    CANVAS_TOOL_FAILED: "The action didn't finish. Check the current canvas and arguments, then try again.",
};

export function canvasToolError(error: unknown) {
    const value = error instanceof Error ? error.name === "ZodError" ? "INVALID_ARGUMENTS" : "code" in error && typeof error.code === "string" ? error.code : error.message : "CANVAS_TOOL_FAILED";
    const code = Object.hasOwn(messages, value) ? value : "CANVAS_TOOL_FAILED";
    return { code, message: sharedText(`canvasErrors.${code}`, messages[code]) };
}
