# Releasing the phone apps

How the iOS and Android apps get from this repo to TestFlight and Google Play internal testing, and later to the
stores. The repo side is done (build profiles, privacy manifest, legal pages, AI consent and labels); the steps
below are the ones that need your accounts. Run commands from `apps/mobile` unless they say otherwise.

## 1. Accounts (once)

- [ ] **Expo**: `npm i -g eas-cli`, `eas login`, then `eas init` here. It writes `extra.eas.projectId` and `owner`
      to `app.json`: commit that. Push notifications start working in builds once it's there.
- [ ] **Apple Developer Program** (paid, yearly). In App Store Connect create the app with bundle ID
      `com.fantasmai.app`. EAS creates the certificates, profiles and the push key for you on the first build.
- [ ] **Google Play Console** (one-time fee). Create the app with package `com.fantasmai.app`.
- [ ] **Firebase** (for push on Android): create a project, add the Android app `com.fantasmai.app`, download
      `google-services.json` into `apps/mobile/`, add `"googleServicesFile": "./google-services.json"` under
      `android` in `app.json`, and upload an FCM V1 service-account key with `eas credentials` (Android → Push).
- [ ] **RevenueCat**: see the in-app purchase setup in `PLAN.md` (Phase 2). Put the public SDK keys (`appl_…`,
      `goog_…`) in `eas.json` under `build.base.env` as `EXPO_PUBLIC_REVENUECAT_IOS_KEY` / `_ANDROID_KEY`.

## 2. Before the first submission

- [ ] **Legal details**: confirm the operator name, contact address and minimum age in
      `packages/contracts/src/legal.ts` (`LEGAL_DETAILS`; the address is a placeholder), and have counsel review the
      privacy policy and terms in `packages/i18n/locales/*/legal.json`. The governing-law question is open on purpose.
- [ ] **Icon and splash**: `assets/icon.png` and friends are an interim sparkle mark. Replace them with the final art
      at the same sizes: `icon.png` 1024² opaque; `android-icon-foreground.png` / `-background.png` 512²,
      `-monochrome.png` 432² (mark inside the middle 66%); `splash-icon.png` 1024² transparent, shown on `#4F46E5`.
- [ ] **App Review sign-in**: reviewers can't read the emailed code, so one account signs in with a password. Typing
      its address (`EXPO_PUBLIC_REVIEW_EMAIL` in `eas.json`, `appreview@fantasmai.com`; it never needs to receive
      mail) on the sign-in screen shows a password field instead of sending a code. Set the account up against the
      Supabase project and database the build uses (staging today), from `apps/api`:
      `SUPABASE_URL=… SUPABASE_SECRET_KEY=sb_secret_… DATABASE_URL=… pnpm --filter @fantasmai/api review-account appreview@fantasmai.com 300`.
      It creates the sign-in (or sets a new password), tops the credits up to 300 and prints the password once. Put the
      address and password in App Store Connect (App Review Information → Sign-in required) and Play Console (App
      access), with a note: "Enter the email, then the password field appears." Run it again before each submission
      (credits spent in a review come back) and if a reviewer deleted the account. A new password each run means the
      one in the store forms must be updated too; set `REVIEW_PASSWORD` to keep one.
- [ ] **Production servers**: `eas.json` points every build at staging (`build.base.env`). Change the URLs and the
      Supabase key there when production exists.

## 3. Builds

| Profile | What it is | Command |
| --- | --- | --- |
| `development` | Dev client for a real phone; loads JS from Metro (`pnpm --filter @fantasmai/mobile start`), so `apps/mobile/.env` applies | `eas build -p ios --profile development` |
| `development-simulator` | The same for the iOS Simulator | `eas build -p ios --profile development-simulator` |
| `preview` | Standalone app on staging for testers (Android: an APK to install directly) | `eas build -p android --profile preview` |
| `production` | Store build; build numbers count up on EAS (`appVersionSource: remote`) | `eas build -p all --profile production` |

Real store purchases and Android push need a development or store build; Expo Go can't do either.

## 4. Submitting

- **TestFlight**: `eas submit -p ios --latest`. Internal testers get it after processing; external testers need a
  short Beta App Review.
- **Play internal testing**: the very first upload must be done by hand in Play Console (download the `.aab` from
  EAS). After that: `eas submit -p android --latest` (goes to the `internal` track, `eas.json` → `submit`).

## 5. Store forms

Answers that match what the app does (see the privacy policy and `ios.privacyManifests` in `app.json`):

- **Privacy policy URL**: `https://fantasmai-api-staging.fly.dev/legal/privacy` (the production API's
  `/legal/privacy` later). Terms: `/legal/terms` (App Store Connect → custom EULA, or keep Apple's standard EULA).
- **Apple App Privacy / Google Data safety**: collected and linked to the user, for app functionality only, no
  tracking, no ads: email address, user ID, photos or videos, audio, other user content (prompts), purchase history.
  Data is encrypted in transit. Users can delete their account in the app (Profile → Delete account); Google also
  asks for a web link, which is the web app (sign in → account menu → Delete account).
- **Export compliance**: answered in the build (`ITSAppUsesNonExemptEncryption` is false: HTTPS only).
- **Age rating**: fill in Apple's questionnaire and Google's IARC form. The terms require users to be 13 or older
  (`minAge`); generated media is moderated but the rating is your call.
- **AI**: generated media is labeled in the app and in rendered videos' metadata; users can report it (Library item →
  Report this), as Google Play's AI-generated content policy asks. The app asks before it first sends anything to
  third-party AI services (App Store Review Guideline 5.1.2(i)).
