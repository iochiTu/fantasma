import type { AppCommandProblem } from "@fantasmai/contracts";

/** A command that can't be done, as the assistant hears of it: the server adds what to do (ISSUE_HINTS in mcp-common.ts). */
export class CommandProblem extends Error {
    constructor(readonly issue: AppCommandProblem, readonly field = "_") {
        super(`${field}: ${issue}`);
        this.name = "CommandProblem";
    }
}
