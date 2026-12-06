import { defineCommand } from "@infinite-canvas/plugin-sdk";
import type { PluginAgentTool } from "@infinite-canvas/plugin-sdk";
import { z } from "zod";
import { applySceneLayout, sceneTargets } from "../api/camera-layouts";
import { orbitParameters } from "../layouts/orbit";

export const targetsTool: PluginAgentTool = { command: sceneTargets, readOnly: true, description: "List the IDs and names of objects in the open Director Desk scene that cameras can focus on." };

export const orbitTool: PluginAgentTool = {
    description: "Add orbiting camera shots around an object in the open Director Desk scene. Read the camera targets first to get the scene and object IDs.",
    command: defineCommand({ ...applySceneLayout, input: z.object({
        sceneId: z.string(), layoutId: z.literal("director-desk:orbit"), parameters: orbitParameters,
    }).strict() }),
};
