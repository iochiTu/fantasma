import type { VideoPost } from "@fantasmai/contracts";

/** What is pasted into the platform's page. */
export const postText = ({ title, description, tags, sayAi }: VideoPost, aiNote: string): string => [title, description, tags, sayAi ? aiNote : ""].map((part) => part.trim()).filter(Boolean).join("\n\n");
