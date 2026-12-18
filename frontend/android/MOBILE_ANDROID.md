# Android Maintenance Guide

This project uses Capacitor with:

- web app source: `frontend/src/`
- native Android shell: `frontend/android/`
- Capacitor config/scripts: `frontend/capacitor.config.ts`, `frontend/package.json`

## 1. Prerequisites

- Android SDK + platform tools (`adb`)
- Java 21 for Gradle builds
- Node/npm dependencies installed

Use Java 21 in the current shell:

```bash
jenv shell 21
java -version
```

## 2. Day-to-day workflow

For an offline debug APK and an emulator check, run from the repository root:

```bash
npm run android:offline:build
npm run android:offline:install
npm run android:offline:test
```

The build needs Java 21, the Android SDK and installed npm dependencies. It
ignores Vite environment files and inherited `VITE_` settings, and claims no App Links
host. The APK is at
`frontend/android/app/build/outputs/apk/debug/anycard-debug.apk`.

Debug builds are "Anycard Local", package `io.github.jphd3v.anycard.local`, so
they install next to the release app `io.github.jphd3v.anycard` (the Play
build) and keep their own games and settings. The label comes from
`app/src/debug/res/values/strings.xml`.

The test requires a running emulator, `adb` and the debug APK. Set
`ANDROID_SERIAL` when more than one device is connected. It uses the debug
WebView's DevTools interface with Playwright, turns on airplane mode, checks
that there is no default network, and restores the prior airplane-mode setting.
It starts a bot game, plays a card, force-stops the app, uses Continue and
compares the hand and deck count. It creates a saved game and keeps existing
app data. Screenshots are written to `test-artifacts/android-offline/`.

With Maestro installed, `npm run android:offline:maestro` checks the game
selection and table menu through Android accessibility selectors. It creates a
bot game. `npm run android:offline:maestro:action` starts a Bridge bot game and
checks a bid. The debug WebView test above also checks card play and resume.

1. Edit web app code in `frontend/src/*`.
2. If needed, edit native Android files in `frontend/android/*`.
3. Sync web build into Android project (secure/hardened default):

```bash
npm --prefix frontend run android:sync
```

4. Build debug APK:

```bash
npm --prefix frontend run android:apk:debug
```

5. Build optimized release APK:

```bash
npm --prefix frontend run android:apk:release
```

6. Install to phone:

```bash
# Debug
adb install -r frontend/android/app/build/outputs/apk/debug/anycard-debug.apk

# Release (unsigned unless signing is configured)
adb install -r frontend/android/app/build/outputs/apk/release/anycard-release.apk
```

## 3. Backend URL for device testing

Hardened builds are the default.  
Insecure local mode requires explicit opt-in.

For insecure local testing against a Convex backend running over plain HTTP,
set `MOBILE_INSECURE=true`. The emulator reaches the host's local backend
(`npx convex dev --local`, port 3210) at `http://10.0.2.2:3210`, the default
`VITE_CONVEX_URL` of this script:

```bash
MOBILE_INSECURE=true npm --prefix frontend run android:apk:debug:insecure
```

For a phone on the same Wi-Fi, set `VITE_CONVEX_URL=http://<your-lan-ip>:3210`
as well; the local backend must accept connections on that address.

Without `MOBILE_INSECURE=true`, HTTP endpoints are rejected (the deployment override field under Settings, Advanced options is still available).

## 4. Where to put Android customizations

- Activity/app behavior (fullscreen, lifecycle):  
  `frontend/android/app/src/main/java/io/github/jphd3v/anycard/MainActivity.java`
- Manifest permissions/network/security:  
  `frontend/android/app/src/main/AndroidManifest.xml`
- Styles/themes/resources:  
  `frontend/android/app/src/main/res/*`

## 5. What is generated vs maintained

Maintain manually:

- `frontend/android/app/src/main/*` (manifest, Java, resources)
- Gradle files in `frontend/android/` and `frontend/android/app/`

Generated/overwritten by sync/build:

- `frontend/android/app/src/main/assets/*`
- `frontend/android/**/build/*`

Do not hand-edit generated assets.

## 6. Release builds

Debug APK:

```bash
cd frontend/android
./gradlew assembleDebug
```

Insecure debug APK (explicit local testing only):

```bash
MOBILE_INSECURE=true npm --prefix frontend run android:apk:debug:insecure
```

Release APK/AAB:

```bash
npm --prefix frontend run android:apk:release
npm --prefix frontend run android:aab:release
```

Without `ANYCARD_KEYSTORE_FILE` a release build is signed with the debug key,
which only suits local testing. Set `ANYCARD_KEYSTORE_FILE`,
`ANYCARD_KEYSTORE_PASSWORD`, `ANYCARD_KEY_ALIAS` and `ANYCARD_KEY_PASSWORD` to
sign with the release key. `ORG_GRADLE_PROJECT_appVersionCode` and
`ORG_GRADLE_PROJECT_appVersionName` set the version (default 1 and 1.0).

### Google Play (internal testing)

This section is for the owner's releases. The Fastlane files it uses
(`fastlane/`, `Gemfile`, `Gemfile.lock`) and the release settings stay in the
private repository and are not published, so `npm run release:play` does not
run from a public checkout.

The app is `io.github.jphd3v.anycard`. `npm run release:play` builds the signed
bundle from `HEAD`, checks that it carries the release key, and uploads it with
Fastlane Supply to the `internal` track as a completed release. The package and the track are fixed in
the Fastfile. The version code is the commit count; the script refuses
uncommitted changes and a `HEAD` that is not on `origin/main`, and Play
refuses a version code it has seen. `-- --upload-only` sends the bundle already
built. Run it yourself, not from an agent.

Settings live outside the repository, in `~/.config/anycard/release.env`
(override with `ANYCARD_RELEASE_ENV`), readable only by you:

```
ANYCARD_KEYSTORE_FILE=~/.config/anycard/anycard-release.keystore
ANYCARD_KEYSTORE_PASSWORD=
ANYCARD_KEY_ALIAS=anycard
ANYCARD_KEY_PASSWORD=
PLAY_SERVICE_ACCOUNT_FILE=~/.config/anycard/play-service-account.json
# For online play on the production deployment (docs/deploy.md):
VITE_CONVEX_URL=https://<name>.convex.cloud
VITE_CONVEX_SITE_URL=https://<name>.convex.site
```

Both must be `https://`; the release script refuses anything else.
`VITE_CONVEX_URL` is the API the app talks to. The host of
`VITE_CONVEX_SITE_URL` is the App Links host, the one serving
`assetlinks.json`. A build carries its deployment for good: phones keep using
it until they update, so a new deployment means a new release.

Without `VITE_CONVEX_URL` the app plays on the phone only, against bots.
Without `VITE_CONVEX_SITE_URL` it claims no App Links host. The release
carries only the `VITE_` settings in this file, not those in
`~/.config/anycard/frontend.env`.

It also needs `JAVA_HOME` (Java 21), the Android SDK, and Ruby 3 first on
`PATH` with `bundle config set --local path vendor/bundle` and
`bundle install` done once in this repository: the gems go into its own
`vendor/bundle`, so another project's install doesn't count. macOS's own Ruby
is 2.6; Homebrew's is keg-only, so put it first for the command:

```bash
PATH="/opt/homebrew/opt/ruby@3.3/bin:$PATH" bundle install
PATH="/opt/homebrew/opt/ruby@3.3/bin:$PATH" JAVA_HOME="$(brew --prefix openjdk@21)/libexec/openjdk.jdk/Contents/Home" npm run release:play
```

Before uploading, the script checks that the bundle's certificate is the
keystore's (both SHA-256 from `keytool`), so a bundle Gradle signed with the
debug key never reaches Play.

One-time setup, in this order:

1. **Make the key.** Keep it and its password in the password manager, never in
   the repository:
   `keytool -genkeypair -v -storetype PKCS12 -keystore ~/.config/anycard/anycard-release.keystore -alias anycard -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Anycard"`
2. **Create the app** in Play Console with the package
   `io.github.jphd3v.anycard`. Before the first upload, give Play App Signing
   your own key: under App signing, Change key, upload it from a Java keystore
   with Google's PEPK tool. The same key stays the upload key, so the App
   signing and Upload key SHA-256 in Play Console both match
   `keytool -list -v` on the keystore. Google can't reset a key it didn't make:
   the password-manager backup is the only copy.
3. **Make the first internal release by hand.** Play does not let the API
   upload an app that has never had a release. Build the bundle with
   `npm --prefix frontend run android:aab:release` and the settings above
   exported (and `ORG_GRADLE_PROJECT_appVersionCode` set to the commit count),
   upload `frontend/android/app/build/outputs/bundle/release/anycard-release.aab`
   under Testing, Internal testing, add the testers' Google accounts and roll it
   out.
4. **Create the service account.** In a Google Cloud project, enable the Google
   Play Android Developer API and create a service account with no roles and a
   JSON key. In Play Console, under Users and permissions, invite its e-mail
   with this app only and "Release apps to testing tracks". Nothing for
   production.
5. **Store the key** at `PLAY_SERVICE_ACCOUNT_FILE`, backed up like the signing
   key, then release from a newer commit with `npm run release:play`.

## 7. Quick troubleshooting

- Stuck on loading screen:
  - Check the deployment address (`VITE_CONVEX_URL`, or Settings, Advanced
    options) and that the phone has a network.
  - For a local backend, check it runs and the phone can reach its port 3210.
  - Rebuild + reinstall APK.
- `Unsupported class file major version 69`:
  - You are on Java 25 for Gradle; switch to Java 21 (`jenv shell 21`).
- Android cannot call a `http://` backend:
  - Use explicit insecure mode:
    - `MOBILE_INSECURE=true`
    - `android:apk:debug:insecure` / `android:insecure` scripts
- Port issues:
  - A local Convex backend listens on port 3210. The app
    connects with a WebSocket, so there is no CORS setting.

## 8. Android App Links (open game links in the app)

Android App Links host is derived from:

- `VITE_CONVEX_SITE_URL`

Example:

```bash
VITE_CONVEX_SITE_URL=https://<name>.convex.site
```

The Android scripts extract the hostname from that URL and pass it to Gradle as
`appLinkHost`. Without it the build leaves the App Links intent filter out.

Files involved:

- Intent filter: `frontend/android/app/src/appLinks/AndroidManifest.xml`,
  merged by `app/build.gradle` only when `appLinkHost` is set
- Verification file served from web root:
  `frontend/public/.well-known/assetlinks.json`

Notes:

- `assetlinks.json` names `io.github.jphd3v.anycard` and lists the local
  debug-keystore fingerprints and the release key's.
- For Play builds, add the release key's SHA-256. Play App Signing holds our
  own key, so the app signing certificate Play Console shows under App signing
  is the same one, and it is what phones see.
- Re-sync after changes:
  `npm --prefix frontend run android:sync`

Checking a Play build's App Links:

- What Google sees for the host:
  `https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://<host>&relation=delegate_permission/common.handle_all_urls`
  lists one statement per fingerprint in `assetlinks.json`.
- On the phone, after installing from Play:
  `adb shell pm get-app-links io.github.jphd3v.anycard` shows the host as
  `verified` (it can take a minute after install). A game link
  (`https://<host>/<rulesId>/<gameId>`) sent to the phone then opens the app,
  not the browser.
