import { Bot, Captions, ChefHat, Clapperboard, FileText, Film, FolderOpen, GraduationCap, Images, Maximize2, MessageSquare, Scissors } from "lucide-react";
import { cloudEnabled } from "./cloud/config";

export const navigationTools = [
    {
        slug: "shorts",
        label: "Shorts",
        labelKey: "nav.shorts",
        icon: Film,
    },
    ...(cloudEnabled ? [{
        slug: "stories",
        label: "Stories",
        labelKey: "cloud.stories.title",
        icon: Clapperboard,
    }] as const : []),
    {
        slug: "clipping",
        label: "Clipping",
        labelKey: "cloud.clipping.title",
        icon: Scissors,
    },
    {
        slug: "transcripts",
        label: "Transcripts",
        labelKey: "cloud.transcripts.title",
        icon: Captions,
    },
    ...(cloudEnabled ? [{
        slug: "recipes",
        label: "Recipes",
        labelKey: "cloud.recipes.title",
        icon: ChefHat,
    }] as const : []),
    ...(cloudEnabled ? [{
        slug: "projects",
        label: "Projects",
        labelKey: "cloud.projects.title",
        icon: FolderOpen,
    }, {
        slug: "assistants",
        label: "Assistants",
        labelKey: "cloud.agents.title",
        icon: Bot,
    }] as const : []),
    {
        slug: "create",
        label: "Create",
        labelKey: "nav.create",
        icon: MessageSquare,
    },
    {
        slug: "assets",
        label: "Assets",
        labelKey: "nav.assets",
        icon: Images,
    },
    {
        slug: "canvas",
        label: "Canvas",
        labelKey: "nav.canvas",
        icon: Maximize2,
    },
    {
        slug: "prompts",
        label: "Inspiration",
        labelKey: "nav.prompts",
        icon: FileText,
    },
    ...(cloudEnabled ? [{
        slug: "learn",
        label: "Learn",
        labelKey: "cloud.learn.title",
        icon: GraduationCap,
    }] as const : []),
] as const;
