import { isFinishedStatus } from "@fantasmai/contracts";
import { QueryClient, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ApiClientError, api } from "./api";
import { onAccountChange, useAuth } from "./auth";

export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 10_000,
            // Retry network blips only; API errors (auth, validation, …) won't fix themselves.
            retry: (count, error) => error instanceof ApiClientError && error.code === "NETWORK" && count < 2,
        },
    },
});

// A different account must never see the previous one's balance or library.
onAccountChange(() => queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "models" }));

export const queryKeys = {
    models: ["models"] as const,
    me: ["me"] as const,
    job: (id: string) => ["job", id] as const,
    assets: ["assets"] as const,
};

export function useModels() {
    return useQuery({ queryKey: queryKeys.models, queryFn: api.models, staleTime: 5 * 60_000 });
}

/** True once the user is signed in, so account queries don't fire (and fail) before that. */
function useSignedIn() {
    return useAuth().status === "signedIn";
}

export function useMe() {
    return useQuery({ queryKey: queryKeys.me, queryFn: api.me, enabled: useSignedIn() });
}

/** A generation job, polled until it finishes. */
export function useJob(id: string | undefined) {
    return useQuery({
        queryKey: queryKeys.job(id ?? ""),
        queryFn: () => api.generation(id!),
        enabled: Boolean(id),
        refetchInterval: (query) => {
            const job = query.state.data?.job;
            return job && isFinishedStatus(job.status) ? false : 1500;
        },
    });
}

export function useAssets() {
    return useInfiniteQuery({
        queryKey: queryKeys.assets,
        queryFn: ({ pageParam }) => api.assets(pageParam),
        enabled: useSignedIn(),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (page) => page.nextCursor ?? undefined,
    });
}
