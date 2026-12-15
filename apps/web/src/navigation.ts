import { Clapperboard, FileText, Images, Maximize2, MessageSquare } from "lucide-react";
import { cloudEnabled } from "./cloud/config";

export const navigationTools = [
    {
        slug: "canvas",
        label: "Canvas",
        labelKey: "nav.canvas",
        icon: Maximize2,
    },
    {
        slug: "create",
        label: "Create",
        labelKey: "nav.create",
        icon: MessageSquare,
    },
    ...(cloudEnabled ? [{
        slug: "stories",
        label: "Stories",
        labelKey: "cloud.stories.title",
        icon: Clapperboard,
    }] as const : []),
    {
        slug: "assets",
        label: "Assets",
        labelKey: "nav.assets",
        icon: Images,
    },
    {
        slug: "prompts",
        label: "Inspiration",
        labelKey: "nav.prompts",
        icon: FileText,
    },
] as const;
