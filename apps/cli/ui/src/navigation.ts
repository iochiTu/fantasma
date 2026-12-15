import { FileText, Images, Maximize2, MessageSquare } from "lucide-react";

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
