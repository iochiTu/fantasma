import npa from "npm-package-arg";
import { VERSION } from "@infinite-canvas/server/config";
import { PluginManager } from "@infinite-canvas/server/plugins/manager";
import { FsStorage } from "@infinite-canvas/server/storage/fs-storage";
import { getPluginErrorMessage } from "@infinite-canvas/shared/plugins";

/**
 * 停止本地工作台后管理插件；工作区目录独占由既有存储锁负责。
 */
export async function runPluginCommand(args: string[], directory: string, registry?: string) {
    const storage = await FsStorage.open(directory);
    const manager = new PluginManager(storage);
    try {
        if (registry) await manager.configure({ registry });
        const [command, value] = args;
        if (command === "add" || command === "update") {
            if (!value) throw new Error("PLUGIN_SPEC_REQUIRED");
            const spec = npa(value);
            if (!spec.name) throw new Error("PLUGIN_SPEC_REQUIRED");
            const record = await manager.install({ name: spec.name, version: spec.rawSpec === "*" ? "latest" : spec.rawSpec, host: VERSION });
            console.log(`Installed ${record.package.infiniteCanvas.name} (${record.package.name}@${record.package.version})`);
        } else if (command === "remove" && value) {
            await manager.remove(value);
            console.log("Plugin removed; existing content was kept.");
        } else if ((command === "enable" || command === "disable") && value) {
            await manager.enable(value, command === "enable");
            console.log(command === "enable" ? "Plugin enabled." : "Plugin disabled.");
        } else if (command === "registry") {
            if (value) await manager.configure({ registry: value });
            console.log((await manager.config()).registry);
        } else if (command === "list") {
            for (const record of await manager.list()) console.log(`${record.enabled ? "enabled" : "disabled"}\t${record.package.infiniteCanvas.id}\t${record.package.name}@${record.package.version}`);
        } else {
            console.log("Usage: infinite-canvas plugin add <package[@version]> [--registry <registry>] [--data-dir <workspace>]\n       infinite-canvas plugin update <package[@version]>\n       infinite-canvas plugin remove|enable|disable <plugin-id>\n       infinite-canvas plugin list\n       infinite-canvas plugin registry [registry]\nTo manage a running workbench, use the plugin settings in the page; stop that workspace's service before changing it from the command line.");
        }
    } catch (error) {
        console.error(getPluginErrorMessage(error));
        process.exitCode = 1;
    } finally {
        await manager.close();
        await storage.close();
    }
}
