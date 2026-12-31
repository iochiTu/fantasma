import { PluginPageView } from "@infinite-canvas/workbench/components/plugins/plugin-contributions";
import { createBrowserRouter, Outlet } from "react-router-dom";

import { AnalyticsTracker } from "@/components/layout/analytics-tracker";
import { cloudEnabled } from "@/cloud/config";
import { OpenedTracker } from "@/cloud/shell/opened";
import UserLayout from "@infinite-canvas/workbench/layouts/user-layout";
import AssetsPage from "@infinite-canvas/workbench/pages/assets";
import CanvasPage from "@infinite-canvas/workbench/pages/canvas";
import CanvasProjectPage from "@infinite-canvas/workbench/pages/canvas/project";
import CreatePage from "@infinite-canvas/workbench/pages/create";
import CreateHistoryPage from "@infinite-canvas/workbench/pages/create/history";
import HomePage from "@infinite-canvas/workbench/pages/home";
import NotFound from "@infinite-canvas/workbench/pages/not-found";
import PromptsPage from "@infinite-canvas/workbench/pages/prompts";

export const router = createBrowserRouter([
    {
        element: (
            <UserLayout>
                <AnalyticsTracker />
                {cloudEnabled ? <OpenedTracker /> : null}
                <Outlet />
            </UserLayout>
        ),
        children: [
            { path: "/extensions/:pageId", element: <PluginPageView /> },
            { path: "/", ...(cloudEnabled ? { lazy: async () => ({ Component: (await import("@/cloud/create/page")).CreateRoute }) } : { element: <HomePage /> }) },
            { path: "/create/history", element: <CreateHistoryPage /> },
            { path: "/create", element: <CreatePage /> },
            { path: "/shorts/:id?", lazy: async () => ({ Component: (await import("@/cloud/shorts/page")).ShortsRoute }) },
            { path: "/clipping/:id?", lazy: async () => ({ Component: (await import("@/cloud/clipping/page")).ClippingRoute }) },
            { path: "/transcripts/:id?", lazy: async () => ({ Component: (await import("@/cloud/transcripts/page")).TranscriptsRoute }) },
            { path: "/assets", ...(cloudEnabled ? { lazy: async () => ({ Component: (await import("@/cloud/shell/library")).LibraryRoute }) } : { element: <AssetsPage /> }) },
            { path: "/prompts", element: <PromptsPage /> },
            { path: "/canvas", element: <CanvasPage /> },
            { path: "/canvas/:id", element: <CanvasProjectPage /> },
            ...(cloudEnabled ? [
                { path: "/stories/:id?", lazy: async () => ({ Component: (await import("@/cloud/stories/page")).StoriesRoute }) },
                { path: "/recipes/:id?", lazy: async () => ({ Component: (await import("@/cloud/recipes/page")).RecipesRoute }) },
                { path: "/projects", lazy: async () => ({ Component: (await import("@/cloud/projects/page")).ProjectsRoute }) },
                { path: "/assistants", lazy: async () => ({ Component: (await import("@/cloud/assistants/page")).AssistantsRoute }) },
                { path: "/learn", lazy: async () => ({ Component: (await import("@/cloud/learn/page")).LearnRoute }) },
                { path: "/tools", lazy: async () => ({ Component: (await import("@/cloud/shell/tools")).ToolsRoute }) },
                { path: "/looks", lazy: async () => ({ Component: (await import("@/cloud/looks/page")).LooksRoute }) },
                { path: "/profile", lazy: async () => ({ Component: (await import("@/cloud/shell/profile")).ProfileRoute }) },
                { path: "/made/:id", lazy: async () => ({ Component: (await import("@/cloud/made/page")).MadeRoute }) },
            ] : []),
            { path: "*", element: <NotFound /> },
        ],
    },
]);
