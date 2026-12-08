// Starts the app's main Android activity as singleTop instead of Expo's singleTask: with singleTask, a store purchase
// can be cancelled while the user confirms the payment in another app (a bank app). RevenueCat's install guide
// asks for standard or singleTop; singleTop still delivers deep links to the running app.
const { withAndroidManifest } = require("expo/config-plugins");

module.exports = function withSingleTopLaunchMode(config) {
    return withAndroidManifest(config, (mod) => {
        const application = mod.modResults.manifest.application?.[0];
        const main = application?.activity?.find((activity) => activity.$["android:name"] === ".MainActivity");
        if (main) main.$["android:launchMode"] = "singleTop";
        return mod;
    });
};
