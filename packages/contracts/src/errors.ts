import { z } from "zod";

/**
 * Error codes the API returns. Each code has a message in packages/i18n/locales/<locale>/errors.json,
 * so clients can show it in the user's language even when the server message is in another one.
 */
export const API_ERROR_CODES = [
    "UNAUTHENTICATED",
    "ACCOUNT_SUSPENDED",
    "FORBIDDEN",
    "NOT_FOUND",
    "VALIDATION_FAILED",
    "INSUFFICIENT_CREDITS",
    "API_KEY_LIMIT_REACHED",
    "VIDEO_LIMIT_REACHED",
    "API_KEY_EXPIRED",
    "RATE_LIMITED",
    "MODERATION_BLOCKED",
    "MODEL_UNAVAILABLE",
    "PROVIDER_FAILED",
    "RENDER_FAILED",
    "IDEMPOTENCY_KEY_REUSED",
    "SYNC_CONFLICT",
    "ASSET_IN_USE",
    "STORY_CHANGED",
    "PROJECT_CHANGED",
    "STORAGE_QUOTA_EXCEEDED",
    "STORAGE_NEEDS_CREDITS",
    "REFERRAL_CODE_INVALID",
    "REFERRAL_NOT_ELIGIBLE",
    "PAYMENTS_UNAVAILABLE",
    "SOCIAL_NOT_CONNECTED",
    "SOCIAL_REFUSED",
    "SOCIAL_UNAVAILABLE",
    "NOT_IMPLEMENTED",
    "INTERNAL",
] as const;
export const apiErrorCodeSchema = z.enum(API_ERROR_CODES);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

/** HTTP status for each code, so every handler maps errors the same way. */
export const API_ERROR_STATUS: Record<ApiErrorCode, number> = {
    UNAUTHENTICATED: 401,
    ACCOUNT_SUSPENDED: 403,
    FORBIDDEN: 403,
    NOT_FOUND: 404,
    VALIDATION_FAILED: 422,
    INSUFFICIENT_CREDITS: 402,
    API_KEY_LIMIT_REACHED: 402,
    VIDEO_LIMIT_REACHED: 402,
    API_KEY_EXPIRED: 401,
    RATE_LIMITED: 429,
    MODERATION_BLOCKED: 422,
    MODEL_UNAVAILABLE: 503,
    PROVIDER_FAILED: 502,
    RENDER_FAILED: 500,
    IDEMPOTENCY_KEY_REUSED: 409,
    SYNC_CONFLICT: 412,
    ASSET_IN_USE: 409,
    STORY_CHANGED: 409,
    PROJECT_CHANGED: 409,
    STORAGE_QUOTA_EXCEEDED: 413,
    STORAGE_NEEDS_CREDITS: 402,
    REFERRAL_CODE_INVALID: 422,
    REFERRAL_NOT_ELIGIBLE: 409,
    PAYMENTS_UNAVAILABLE: 503,
    SOCIAL_NOT_CONNECTED: 409,
    SOCIAL_REFUSED: 422,
    SOCIAL_UNAVAILABLE: 502,
    NOT_IMPLEMENTED: 501,
    INTERNAL: 500,
};

export const apiErrorSchema = z.object({
    error: z.object({
        code: apiErrorCodeSchema,
        /** Already localized for the request's locale. */
        message: z.string(),
        /** Field problems for VALIDATION_FAILED: path → issue codes. */
        fields: z.record(z.array(z.string())).optional(),
        requestId: z.string().optional(),
    }),
});
export type ApiErrorBody = z.infer<typeof apiErrorSchema>;
