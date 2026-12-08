// Sets up the account App Review and Google Play sign in with (see apps/mobile/RELEASE.md):
//   SUPABASE_SECRET_KEY=sb_secret_… pnpm --filter @fantasmai/api review-account <email> [credits]
// It uses SUPABASE_URL and DATABASE_URL from the environment (apps/api/.env locally), so point both at the
// environment the reviewed build talks to. Every run sets a new password (REVIEW_PASSWORD, or a generated one)
// and tops the credits up to [credits] (default 300). Run it again if a reviewer deleted the account.
import { openDatabase } from "../src/db.ts";
import { reviewPassword, setUpReviewAccount, supabaseUserAdmin } from "../src/review.ts";
import { Store } from "../src/store.ts";

const [email, creditsArg = "300"] = process.argv.slice(2);
const credits = Number(creditsArg);
const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: secretKey, DATABASE_URL: databaseUrl } = process.env;
const fail = (message: string): never => {
    console.error(message);
    process.exit(1);
};
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("Usage: pnpm --filter @fantasmai/api review-account <email> [credits]");
if (!Number.isInteger(credits) || credits < 0) fail(`Credits must be a whole number, not "${creditsArg}".`);
if (!url || !secretKey) fail("Set SUPABASE_URL and SUPABASE_SECRET_KEY (local: SECRET_KEY from `supabase status -o env`).");
if (!databaseUrl) fail("Set DATABASE_URL to the database of the API the reviewed build uses.");

const database = await openDatabase({ url: databaseUrl, ca: process.env.DATABASE_CA_CERT?.replaceAll("\\n", "\n").trim() || undefined, dataDir: null });
try {
    const password = process.env.REVIEW_PASSWORD || reviewPassword();
    const signupCredits = Number(process.env.SIGNUP_CREDITS ?? 200) || 0;
    const account = await setUpReviewAccount({ admin: supabaseUserAdmin({ url: url!, secretKey: secretKey! }), store: new Store(database), email, password, credits, signupCredits });
    console.log(`Review account ${email.trim().toLowerCase()} (${account.userId}) at ${new URL(url!).host}`);
    if (account.replacedDeleted) console.log("  The account had been deleted; it was made again.");
    console.log(`  Sign-in ${account.createdSignIn ? "created" : "updated"} with a new password.`);
    console.log(`  Credits: ${account.available} available${account.added ? ` (${account.added} added)` : ""}.`);
    if (!process.env.REVIEW_PASSWORD) console.log(`  Password: ${password}\n  Put it in App Store Connect and Play Console; it isn't shown again.`);
} finally {
    await database.close();
}
