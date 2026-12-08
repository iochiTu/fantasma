import { API_ERROR_STATUS, type ApiErrorBody, type ApiErrorCode } from "@fantasmai/contracts";
import type { I18n } from "@fantasmai/i18n";
import type { ZodError } from "zod";

export class ApiError extends Error {
    constructor(readonly code: ApiErrorCode, readonly fields?: Record<string, string[]>) {
        super(code);
    }

    get status() {
        return API_ERROR_STATUS[this.code];
    }
}

export function validationError(error: ZodError): ApiError {
    const fields: Record<string, string[]> = {};
    for (const issue of error.issues) {
        const path = issue.path.join(".") || "_";
        // Send codes, not English text: clients translate them, and messages from zod aren't localized.
        (fields[path] ??= []).push(issue.message.startsWith("LAST_FRAME") || issue.message === "END_BEFORE_START" ? issue.message : issue.code);
    }
    return new ApiError("VALIDATION_FAILED", fields);
}

export function errorBody(error: ApiError, i18n: I18n, requestId?: string): ApiErrorBody {
    return {
        error: {
            code: error.code,
            message: i18n.t(`errors:${error.code}`),
            ...(error.fields ? { fields: error.fields } : {}),
            ...(requestId ? { requestId } : {}),
        },
    };
}
