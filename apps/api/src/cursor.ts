import { ApiError } from "./errors";

/** Where a page of a list ended: the time and id of its last row, as an opaque string clients send back. */
export type Cursor = { createdAt: string; id: string };

const TIMESTAMP = /^[12]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const encodeCursor = (createdAt: string, id: string) => Buffer.from(`${createdAt}|${id}`).toString("base64url");

/** Anything but a cursor this API made is refused here, since the database would answer it with an error of its own. */
export function decodeCursor(cursor: string | undefined): Cursor | undefined {
    if (!cursor) return undefined;
    const [createdAt, id] = Buffer.from(cursor, "base64url").toString().split("|");
    if (!createdAt || !id || !TIMESTAMP.test(createdAt) || Number.isNaN(Date.parse(createdAt)) || !/^[\w:.-]+$/.test(id)) {
        throw new ApiError("VALIDATION_FAILED", { cursor: ["invalid"] });
    }
    return { createdAt, id };
}

/** A cursor whose rows are numbered (the credit ledger). */
export function decodeSeqCursor(cursor: string | undefined): { createdAt: string; seq: number } | undefined {
    const decoded = decodeCursor(cursor);
    if (!decoded) return undefined;
    const seq = Number(decoded.id);
    if (!Number.isSafeInteger(seq) || seq < 0) throw new ApiError("VALIDATION_FAILED", { cursor: ["invalid"] });
    return { createdAt: decoded.createdAt, seq };
}
