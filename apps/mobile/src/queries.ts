import { isFinishedStatus, storyHasRunningTakes, type Asset, type AssetKind, type ClippingEdits, type ClippingProject, type GenerationJob, type GenerationRequest, type ShortBatch, type StoryRecord } from "@fantasmai/contracts";
import { QueryClient, useInfiniteQuery, useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ApiClientError, api, errorCode } from "./api";
import { onAccountChange, useAuth } from "./auth";
import { forgetDeletedAsset } from "./shortStory";

const defaultOptions = {
    queries: {
        staleTime: 10_000,
        // Retry network blips only; API errors (auth, validation, …) won't fix themselves.
        retry: (count: number, error: Error) => error instanceof ApiClientError && error.code === "NETWORK" && count < 2,
    },
};

/**
 * One client for the app's whole life. Fast Refresh runs this module again when it changes, but mounted screens
 * keep their `useQuery` observers (React state) on the client they started with: a new client would split the cache,
 * so saves (`storyChanged`, …) would invalidate one the screens no longer watch until the app restarted.
 */
const saved = globalThis as typeof globalThis & { fantasmaiQueryClient?: QueryClient };
export const queryClient = (saved.fantasmaiQueryClient ??= new QueryClient({ defaultOptions }));
queryClient.setDefaultOptions(defaultOptions);

// A different account must never see the previous one's balance or library. (After Fast Refresh this may be
// registered twice; removing the same queries twice is harmless.)
onAccountChange(() => queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "models" }));

export const queryKeys = {
    models: ["models"] as const,
    me: ["me"] as const,
    storage: ["storage"] as const,
    feed: ["feed"] as const,
    referral: ["referral"] as const,
    activeJobs: ["activeJobs"] as const,
    job: (id: string) => ["job", id] as const,
    shortBatch: (id: string) => ["shortBatch", id] as const,
    assets: ["assets"] as const,
    asset: (id: string) => ["asset", id] as const,
    stories: ["stories"] as const,
    story: (id: string) => ["story", id] as const,
    clippingProjects: ["clippingProjects"] as const,
    clippingProject: (id: string) => ["clippingProject", id] as const,
};

export function useModels(enabled = true) {
    return useQuery({ enabled, queryKey: queryKeys.models, queryFn: api.models, staleTime: 5 * 60_000 });
}

/** True once the user is signed in, so account queries don't fire (and fail) before that. */
function useSignedIn() {
    return useAuth().status === "signedIn";
}

export function useMe() {
    return useQuery({ queryKey: queryKeys.me, queryFn: api.me, enabled: useSignedIn() });
}

export function useStorage() {
    return useQuery({ queryKey: queryKeys.storage, queryFn: api.storage, enabled: useSignedIn() });
}

export function useFeed() {
    return useQuery({ queryKey: queryKeys.feed, queryFn: api.feed, enabled: useSignedIn(), staleTime: 5 * 60_000 });
}

export function useReferral() {
    return useQuery({ queryKey: queryKeys.referral, queryFn: api.referral, enabled: useSignedIn() });
}

/** Currently queued/running jobs across all screens and devices; polls quickly while active. */
export function useActiveJobs() {
    return useQuery({
        queryKey: queryKeys.activeJobs,
        queryFn: api.activeGenerations,
        enabled: useSignedIn(),
        refetchInterval: (query) => ((query.state.data?.jobs.length ?? 0) > 0 ? 4_000 : 30_000),
    });
}

/** Enter someone's invite code: adds the bonus to the balance shown everywhere. */
export function useRedeemReferral() {
    return useMutation({
        mutationFn: api.redeemReferral,
        onSuccess: (result) => {
            queryClient.setQueryData(queryKeys.referral, { referral: result.referral });
            void queryClient.invalidateQueries({ queryKey: queryKeys.me });
        },
    });
}

const jobQuery = (id: string) => ({
    queryKey: queryKeys.job(id),
    queryFn: () => api.generation(id),
    refetchInterval: (query: { state: { data?: { job: GenerationJob } } }) => {
        const job = query.state.data?.job;
        return job && isFinishedStatus(job.status) ? false : 2000;
    },
});

/** A generation job, polled until it finishes. */
export function useJob(id: string | undefined) {
    return useQuery({ ...jobQuery(id ?? ""), enabled: Boolean(id) });
}

/**
 * A short's clip batches on the server, by id, each polled while it is still starting clips. A batch the server no
 * longer has (NOT_FOUND) comes back as null, so its shots can be handed over again: their own keys keep any clip
 * that did start from starting twice.
 */
export function useShortBatches(ids: string[]): Map<string, ShortBatch | null> {
    const results = useQueries({
        queries: ids.map((id) => ({
            queryKey: queryKeys.shortBatch(id),
            queryFn: (): Promise<ShortBatch | null> => api.shortBatch(id).then((result) => result.batch).catch((error: unknown) => {
                if (error instanceof ApiClientError && error.code === "NOT_FOUND") return null;
                throw error;
            }),
            refetchInterval: (query: { state: { data?: ShortBatch | null } }) => {
                const batch = query.state.data;
                return batch === null || (batch && batch.status !== "running") ? false : 3000;
            },
        })),
    });
    const batches = new Map<string, ShortBatch | null>();
    results.forEach((result, index) => { if (result.data !== undefined) batches.set(ids[index]!, result.data); });
    return batches;
}

/** Several jobs, each polled until it finishes; by id. The balance and library refresh as each one ends. */
export function useJobs(ids: string[]): Map<string, GenerationJob> {
    const results = useQueries({ queries: ids.map((id) => jobQuery(id)) });
    const jobs = new Map<string, GenerationJob>();
    results.forEach((result) => { if (result.data) jobs.set(result.data.job.id, result.data.job); });
    const finished = [...jobs.values()].filter((job) => isFinishedStatus(job.status)).map((job) => job.id).sort().join(",");
    useEffect(() => {
        if (!finished) return;
        void queryClient.invalidateQueries({ queryKey: queryKeys.me });
        void queryClient.invalidateQueries({ queryKey: queryKeys.assets });
        void queryClient.invalidateQueries({ queryKey: queryKeys.storage });
    }, [finished]);
    return jobs;
}

/**
 * Start a generation, follow its job until it ends, and stop it. When the job ends the balance and the
 * library are refreshed; `failure` is an error code to translate under errors:.
 */
export function useGeneration() {
    const [jobId, setJobId] = useState<string>();
    const start = useMutation({
        mutationFn: (request: GenerationRequest) => api.createGeneration(request),
        onSuccess: ({ job }) => {
            setJobId(job.id);
            void queryClient.invalidateQueries({ queryKey: queryKeys.me });
            void queryClient.invalidateQueries({ queryKey: queryKeys.activeJobs });
        },
    });
    const stop = useMutation({
        mutationFn: api.cancelGeneration,
        onSuccess: (result) => {
            queryClient.setQueryData(queryKeys.job(result.job.id), result);
            void queryClient.invalidateQueries({ queryKey: queryKeys.activeJobs });
        },
    });
    const lookup = useJob(jobId);
    const job = lookup.data?.job;
    const finished = job !== undefined && isFinishedStatus(job.status);
    useEffect(() => {
        if (!finished) return;
        void queryClient.invalidateQueries({ queryKey: queryKeys.me });
        void queryClient.invalidateQueries({ queryKey: queryKeys.assets });
        void queryClient.invalidateQueries({ queryKey: queryKeys.storage });
    }, [finished]);
    const failure = start.error ? errorCode(start.error) : lookup.error ? errorCode(lookup.error)
        : job?.status === "failed" ? job.errorCode ?? "PROVIDER_FAILED"
            : stop.error ? errorCode(stop.error) : undefined;
    return {
        job,
        running: start.isPending || (Boolean(jobId) && !lookup.isError && !finished),
        stopping: stop.isPending,
        failure,
        start: (request: GenerationRequest) => { stop.reset(); start.mutate(request); },
        stop: () => { if (jobId) stop.mutate(jobId); },
    };
}

/**
 * One library item. Its signed link expires, so it's fetched again rather than trusted forever; the
 * library's copy (`placeholder`) shows meanwhile.
 */
export function useAsset(id: string, placeholder?: Asset) {
    return useQuery({
        queryKey: queryKeys.asset(id),
        queryFn: () => api.asset(id),
        enabled: useSignedIn() && Boolean(id),
        staleTime: (query) => {
            const expiry = query.state.data?.asset.urlExpiresAt;
            return expiry ? Math.max(0, Date.parse(expiry) - query.state.dataUpdatedAt) : 0;
        },
        placeholderData: placeholder ? { asset: placeholder } : undefined,
    });
}

/**
 * Deletes a library item. Afterwards the library, the item and jobs (whose results drop the file) are
 * fetched again, and a Short Story that used it as music forgets it.
 */
export function useDeleteAsset(id: string) {
    return useMutation({
        mutationFn: () => api.deleteAsset(id),
        onSuccess: () => assetsDeleted([id]),
    });
}

export function assetsDeleted(ids: string[]) {
    for (const id of ids) {
        forgetDeletedAsset(id);
        queryClient.removeQueries({ queryKey: queryKeys.asset(id) });
    }
    for (const key of ["assets", "job", "story", "stories"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
    }
}

export function useAssets(kind?: AssetKind, search = "", hideIntermediates = false) {
    return useInfiniteQuery({
        queryKey: [...queryKeys.assets, kind, search, hideIntermediates],
        queryFn: ({ pageParam }) => api.assets(pageParam, kind, search, hideIntermediates),
        enabled: useSignedIn(),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (page) => page.nextCursor ?? undefined,
    });
}

export function useStories(search = "") {
    return useInfiniteQuery({
        queryKey: [...queryKeys.stories, search],
        queryFn: ({ pageParam }) => api.stories(pageParam, search),
        enabled: useSignedIn(),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (page) => page.nextCursor ?? undefined,
    });
}

/** Seeds the individual asset query cache from a Story's embedded `assets` map, eliminating N+1 fetches. */
function primeStoryAssets(story: StoryRecord) {
    if (!story.assets) return;
    for (const [id, asset] of Object.entries(story.assets)) {
        queryClient.setQueryData(queryKeys.asset(id), { asset });
    }
}

/** A story, polled while it has sheets being made; when the last one ends, the balance and the library refresh. */
export function useStory(id: string) {
    const query = useQuery({
        queryKey: queryKeys.story(id),
        queryFn: async () => {
            const result = await api.story(id);
            primeStoryAssets(result.story);
            return result;
        },
        enabled: useSignedIn() && Boolean(id),
        refetchInterval: (state) => (state.state.data && storyHasRunningTakes(state.state.data.story) ? 2500 : false),
    });
    const running = query.data ? storyHasRunningTakes(query.data.story) : false;
    const wasRunning = useRef(running);
    useEffect(() => {
        if (wasRunning.current && !running) {
            void queryClient.invalidateQueries({ queryKey: queryKeys.me });
            void queryClient.invalidateQueries({ queryKey: queryKeys.assets });
            void queryClient.invalidateQueries({ queryKey: queryKeys.storage });
        }
        wasRunning.current = running;
    }, [running]);
    return query;
}

/** A story the server just returned: shown at once, and the list (titles, sizes, order) is fetched again. */
export function storyChanged(story: StoryRecord, { charged = false }: { charged?: boolean } = {}) {
    primeStoryAssets(story);
    queryClient.setQueryData(queryKeys.story(story.id), { story });
    void queryClient.invalidateQueries({ queryKey: queryKeys.stories });
    if (charged) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.me });
        void queryClient.invalidateQueries({ queryKey: queryKeys.activeJobs });
    }
}

export function forgetStory(id: string) {
    queryClient.removeQueries({ queryKey: queryKeys.story(id) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.stories });
}

export function useClippingProjects() {
    return useQuery({ queryKey: queryKeys.clippingProjects, queryFn: api.clippingProjects, enabled: useSignedIn() });
}

/** A long video's words and clips, read again now and then: an assistant or the web app may be working on them too. */
export function useClippingProject(id: string) {
    return useQuery({ queryKey: queryKeys.clippingProject(id), queryFn: () => api.clippingProject(id), enabled: useSignedIn() && Boolean(id), refetchInterval: 20_000 });
}

/** Changes to it, one after the other. When it was changed elsewhere first, the newer one is shown and the user can try again. */
export function useClippingEdit(id: string) {
    const show = (result: { project: ClippingProject }) => {
        queryClient.setQueryData(queryKeys.clippingProject(id), result);
        void queryClient.invalidateQueries({ queryKey: queryKeys.clippingProjects });
    };
    const edit = useMutation({
        scope: { id: `clipping ${id}` },
        mutationFn: async (change: Omit<ClippingEdits, "version"> | "undo") => {
            // A read under way would bring back what was there before.
            await queryClient.cancelQueries({ queryKey: queryKeys.clippingProject(id) });
            if (change === "undo") return api.undoClipping(id);
            const { project } = queryClient.getQueryData<{ project: ClippingProject }>(queryKeys.clippingProject(id)) ?? await api.clippingProject(id);
            return api.editClipping(id, { version: project.version, ...change });
        },
        onSuccess: show,
        onError: () => void queryClient.invalidateQueries({ queryKey: queryKeys.clippingProject(id) }),
    });
    const remove = useMutation({
        mutationFn: () => api.deleteClipping(id),
        onSuccess: () => {
            queryClient.removeQueries({ queryKey: queryKeys.clippingProject(id) });
            void queryClient.invalidateQueries({ queryKey: queryKeys.clippingProjects });
        },
    });
    return { edit, remove };
}

/**
 * Pull-to-refresh state that follows only the user's pull. Background refetches (a save invalidating the list)
 * must not drive `RefreshControl`: on iOS a spinner turned on while the list is off screen can stay stuck.
 */
export function usePullToRefresh(refetch: () => Promise<unknown>) {
    const [refreshing, setRefreshing] = useState(false);
    const onRefresh = () => {
        setRefreshing(true);
        void refetch().finally(() => setRefreshing(false));
    };
    return { refreshing, onRefresh };
}
