import { z } from "zod";

/** Why someone reports generated content. */
export const REPORT_REASONS = ["sexual", "violence", "hate", "harassment", "self_harm", "illegal", "copyright", "other"] as const;
export const reportReasonSchema = z.enum(REPORT_REASONS);
export type ReportReason = z.infer<typeof reportReasonSchema>;
export const REPORT_DETAILS_MAX = 1000;

/** POST /v1/reports: flags one of the user's assets for review. Reporting it again replaces the reason. */
export const contentReportRequestSchema = z.object({
    assetId: z.string().min(1).max(100),
    reason: reportReasonSchema,
    details: z.string().trim().max(REPORT_DETAILS_MAX).default(""),
});
export type ContentReportRequest = z.infer<typeof contentReportRequestSchema>;
export type ContentReportRequestInput = z.input<typeof contentReportRequestSchema>;

export const contentReportSchema = z.object({
    id: z.string(),
    assetId: z.string(),
    reason: reportReasonSchema,
    createdAt: z.string(),
});
export type ContentReport = z.infer<typeof contentReportSchema>;
export const contentReportResponseSchema = z.object({ report: contentReportSchema });
