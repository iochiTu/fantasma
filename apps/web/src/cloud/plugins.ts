import { PluginError, type PluginAdapter } from "@infinite-canvas/shared/plugins";

/**
 * Plugins run as ordinary code in the page, so in Fantasmai Cloud they could read the signed-in session.
 * Installing and updating are turned off, and plugins installed earlier in this browser start only when
 * the user starts them (upstream's recovery mode). Uninstalling, enabling and disabling still work.
 */
export function cloudPlugins(browser: PluginAdapter): PluginAdapter {
    const refuse = () => Promise.reject(new PluginError("PLUGIN_INSTALL_FAILED"));
    return {
        ...browser,
        installsDisabled: true,
        async config() {
            return { ...await browser.config(), skipThirdPartyPlugins: true };
        },
        install: refuse,
        inspectPackage: refuse,
        installPackage: refuse,
    };
}
