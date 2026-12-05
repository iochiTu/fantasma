/// <reference types="vite/client" />

interface ImportMetaEnv {
    readonly VITE_ANALYTICS_GA4_ID?: string;
    readonly VITE_ANALYTICS_BAIDU_ID?: string;
    /** Fantasmai Cloud: Supabase project and API (see apps/web/.env.example). */
    readonly VITE_SUPABASE_URL?: string;
    readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
    readonly VITE_API_URL?: string;
}
