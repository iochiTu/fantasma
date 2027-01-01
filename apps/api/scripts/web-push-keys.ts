import { newWebPushKeys } from "../src/web-push";

/** `pnpm --filter @fantasmai/api web-push-keys`: a key pair for WEB_PUSH_PUBLIC_KEY and WEB_PUSH_PRIVATE_KEY. Browsers that said yes belong to the pair: a new one asks everybody again. */
const { publicKey, privateKey } = newWebPushKeys();
console.log(`WEB_PUSH_PUBLIC_KEY=${publicKey}\nWEB_PUSH_PRIVATE_KEY=${privateKey}`);
