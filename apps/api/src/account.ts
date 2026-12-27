import type { ContentReportRequest } from "@fantasmai/contracts";
import type { IdentityAdmin } from "./auth";
import type { BlobCleanup } from "./cleanup";
import type { JobService } from "./jobs";
import type { ContentReportRow, Store, UserRow } from "./store";

type AccountDeps = {
    store: Store;
    cleanup: Pick<BlobCleanup, "removeNow">;
    jobs: Pick<JobService, "stop">;
    /** Takes back the permission to post to the user's TikTok and YouTube accounts. */
    social: { forget(userId: string): Promise<void> };
    /** Deletes the sign-in at the identity provider; null with the dev sign-in or without SUPABASE_SECRET_KEY. */
    identities: IdentityAdmin | null;
    log: Pick<Console, "info" | "error">;
};

/** Account deletion and content reports: what the app stores need besides generating (PLAN.md §11). */
export class AccountService {
    constructor(private readonly deps: AccountDeps) {}

    /**
     * Deletes the account: stops its running jobs (renders stop at once), removes its data in one transaction,
     * then its sign-in and its files. Once the transaction has committed the account is gone for the API, so a
     * later step that fails is logged rather than reported to the user, who can't retry it anyway. Its files were
     * recorded for removal in that transaction: any that can't be removed now are retried by the cleanup sweep.
     */
    async delete(user: UserRow): Promise<void> {
        const { store, cleanup, jobs, identities, social, log } = this.deps;
        await social.forget(user.id).catch((error: unknown) => log.error("[api] an account is being deleted, but its connected accounts weren't told", { userId: user.id, error }));
        for (const jobId of await store.openJobIds(user.id)) await jobs.stop(jobId, user.id);
        const { storageKeys } = await store.deleteAccount(user.id);
        if (identities) {
            await identities.deleteIdentity(user.externalId).catch((error: unknown) => log.error("[api] account deleted, but its sign-in wasn't", { userId: user.id, error }));
        } else if (user.externalId.startsWith("supabase:")) {
            log.error("[api] account deleted, but its Supabase sign-in stays: set SUPABASE_SECRET_KEY", { userId: user.id });
        }
        const failed = await cleanup.removeNow(storageKeys).catch((error: unknown) => {
            log.error("[api] account deleted, its files are left for the cleanup sweep", { userId: user.id, error });
            return storageKeys.length;
        });
        if (failed) log.info("[api] account deleted, some of its files are left for the cleanup sweep", { userId: user.id, failed, files: storageKeys.length });
        log.info("[api] account deleted", { userId: user.id, files: storageKeys.length });
    }

    /** Files a report about one of the user's assets; undefined if they have no such asset. */
    async report(user: UserRow, input: ContentReportRequest): Promise<ContentReportRow | undefined> {
        const report = await this.deps.store.reportContent({ userId: user.id, ...input });
        if (report) this.deps.log.info("[api] content reported", { reportId: report.id, assetId: report.assetId, reason: report.reason });
        return report;
    }
}
