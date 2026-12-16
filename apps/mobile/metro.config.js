// Expo's default Metro config, plus `.html` as an asset type: the on-device render page (assets/render-host.html,
// built from render-host/) ships with the app as a file the hidden WebView opens.
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push("html");

module.exports = config;
