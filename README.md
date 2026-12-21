# ferome

Build and release pipeline for mobile apps. Works from any OS, runs on your own GitHub account.

```sh
npm i -g @ferome/cli
```

Requires a free account at [ferome.dev](https://ferome.dev). Sign in with GitHub, then:

```sh
ferome login
```

## Quick start

```sh
ferome login          # authenticate once
ferome init            # write the GitHub Actions workflow for this project
ferome build           # zip, upload, build, and download the signed build
```

## Platforms

| Platform | Status |
| --- | --- |
| iOS | Available |
| Android | Available |
| OTA updates | Coming soon |

Works with Expo, React Native, Flutter, Swift (native Xcode), Kotlin/Java (native Android), .NET MAUI and Kotlin Multiplatform projects.

## Commands

| Command | Description |
| --- | --- |
| `ferome login` | Authenticate with GitHub |
| `ferome init` | Detect the project type and write its GitHub Actions workflows |
| `ferome workflow` | Same as `init`. Installs the workflow files |
| `ferome build` | Trigger an iOS or Android build for the current project |
| `ferome status <buildId>` | Check the status of a specific build |
| `ferome builds` | List your recent builds |
| `ferome projects` | List your Ferome projects |
| `ferome keys add` | Save an Apple App Store Connect API key |
| `ferome keys list` | List saved Apple API keys |
| `ferome keys rename <keyId> <name>` | Rename a saved Apple API key |
| `ferome keys remove <keyId>` | Delete a saved Apple API key |
| `ferome keystore add` | Save an existing Android upload keystore |
| `ferome keystore list` | List saved Android upload keystores |
| `ferome keystore export` | Download an app's upload keystore and its passwords |
| `ferome keystore remove <appId>` | Delete an app's upload keystore from Ferome |
| `ferome env list` | Show the project's env profiles and variables |
| `ferome env set KEY=VALUE` | Set build-time environment variables |
| `ferome env unset KEY` | Remove variables |
| `ferome env import <file>` | Import a `.env` file |
| `ferome env profile list\|create\|rename\|default\|delete` | Manage env profiles |
| `ferome update` | Publish an over-the-air update of an Expo app |
| `ferome updates list` | List updates; the live one on each channel is marked `LIVE` |
| `ferome updates rollback` | Undo the live update on a channel |
| `ferome updates republish <id>` | Make an older update live again |
| `ferome expo token` | Show how to create and save the `EXPO_TOKEN` secret |
| `ferome reset` | Clear the local `.ferome/config.json` for this project |

Every command below also supports `--help`.

### `ferome login`

Opens `https://api.ferome.dev/auth/github?cli=1` in your default browser and starts a short-lived local server on `http://localhost:9898` to receive the token GitHub redirects back with. If a browser doesn't open automatically, the URL is printed so you can open it yourself. The flow times out after 2 minutes. On success, the auth token is saved to your OS's standard app-config directory (via the `conf` package) and reused by every other command. No need to log in again per project.

### `ferome init` / `ferome workflow`

Detects your project type (see [Project detection](#project-detection)) and writes one workflow to `.github/workflows/` for each platform the project has, named `<type>-<platform>-build.yml`:

```txt
.github/workflows/expo-ios-build.yml              .github/workflows/expo-android-build.yml
.github/workflows/flutter-ios-build.yml           .github/workflows/flutter-android-build.yml
.github/workflows/react-native-ios-build.yml      .github/workflows/react-native-android-build.yml
.github/workflows/maui-ios-build.yml              .github/workflows/maui-android-build.yml
.github/workflows/kmp-ios-build.yml               .github/workflows/kmp-android-build.yml
.github/workflows/xcode-ios-build.yml             .github/workflows/gradle-android-build.yml
```

| Flag | Description |
| --- | --- |
| `--force` | Overwrite existing Ferome workflow files |
| `--type <EXPO\|FLUTTER\|REACT_NATIVE\|MAUI\|KMP\|XCODE\|GRADLE>` | Skip auto-detection and set the project type explicitly |
| `--platform <ios\|android\|all>` | Write only one platform's workflow. Default: every platform the project has |

Expo projects also get `.github/workflows/expo-update.yml`, which `ferome update` runs (see [Over-the-air updates](#over-the-air-updates)).

A workflow that already exists is skipped (not overwritten) unless you pass `--force`. Commit and push the workflow files before running `ferome build`. Ferome dispatches them as GitHub Actions `workflow_dispatch` runs in your own repo.

Expo projects also need an Expo access token saved as a GitHub Actions secret. `ferome init` prints the setup steps automatically when it writes an Expo workflow; run `ferome expo token` to see them again anytime.

### `ferome build`

Zips the current directory, uploads it, and triggers a build in your own repo's GitHub Actions, then polls for the result (checks every 15s, up to 30 minutes) and prints the download URL of the signed build on success. iOS builds run on a macOS runner and produce an `.ipa`; Android builds run on a Linux runner and produce an `.aab` (or an `.apk` with `--format apk`).

| Flag | Description |
| --- | --- |
| `--platform <ios\|android>` | Platform to build. Defaults to the only platform the project has, else the one built last, else prompts |
| `--profile <name>` | Env profile to build with. Defaults to the project's default profile (see [Environment variables](#environment-variables)) |
| `--project-name <name>` | Name to use when creating/updating the Ferome project |
| `--repo <owner/repo>` | GitHub repo to run the workflow in |
| `--bundle-id <id>` | iOS bundle identifier, e.g. `com.yourco.app` |
| `--apple-key-id <id>` | iOS: Apple App Store Connect API key ID to sign with |
| `--scheme <scheme>` | iOS: Xcode scheme (Xcode, React Native, Flutter and KMP projects) |
| `--auto-submit` | iOS: submit to App Store Connect after a successful build |
| `--application-id <id>` | Android application ID, e.g. `com.yourco.app` |
| `--format <aab\|apk>` | Android output: `aab` for Google Play (default) or `apk` to install directly |

Any flag you omit is either auto-detected (bundle ID, application ID, Xcode scheme), read from the saved project config, or prompted for interactively. If you have more than one saved Apple API key and don't pass `--apple-key-id`, you're prompted to pick one; if you have exactly one, it's used automatically.

Every build gets a fresh build number. For iOS it's one more than the latest build App Store Connect has for the bundle ID. For Android it's one more than your last Ferome Android build of the app, and never lower than the `versionCode` in your project files: if Google Play already has a higher `versionCode`, raise yours locally once and Ferome counts up from there. Auto-submit to Google Play isn't available yet; upload the `.aab` in the Play Console.

Flutter builds use the same Flutter version as your machine: the version pinned in `.fvmrc` if you use FVM, otherwise the output of `flutter --version`. If neither can be read, the build uses the latest stable Flutter. Workflows written before this always use the latest stable: run `ferome init --force` to update them.

Settings used for a successful build are remembered in `.ferome/config.json` in the project directory, so subsequent `ferome build` runs in the same project need fewer flags/prompts. Files matching `node_modules/`, `.git/`, `.ferome/`, `.dart_tool/`, `.gradle/`, `.expo/`, `dist/`, `build/`, `bin/`, `obj/`, `*.ipa`, `*.aab`, `*.apk` and `*.zip` are excluded from the upload. iOS uploads also leave out `android/`, `ios/Pods/`, `ios/.symlinks/` and `ios/Flutter/ephemeral/`; Android uploads leave out `ios/`, `iosApp/` and `local.properties` (it holds your machine's SDK path).

### `ferome status <buildId>`

Prints a single build's status, type, project, creation time, a link to the GitHub Actions run (or the workflow, if it hasn't started yet), the `.ipa` URL if finished, and the last known logs if it failed.

### `ferome builds`

Lists your 20 most recent builds with their ID, status, type, date, and project name.

### `ferome projects`

Lists your Ferome projects with their most recent build status, type, name, GitHub repo, and bundle ID.

## Apple API keys

Save an App Store Connect API key before running builds:

```sh
ferome keys add \
  --name "Production team" \
  --key-id YOUR_KEY_ID \
  --issuer-id YOUR_ISSUER_ID \
  --file ~/Downloads/AuthKey_YOUR_KEY_ID.p8
```

`--name` is optional. It's a label shown in `ferome keys list`. Any flag you omit is prompted for interactively.

List, rename, or remove saved keys:

```sh
ferome keys list
ferome keys rename <keyId> "Production team"
ferome keys remove <keyId>
```

## Environment variables

`.env` files are never uploaded with your project. Instead, save build-time variables in Ferome, grouped into env profiles (`production`, `staging`, `preview`, `preproduction`, as many as you need). Each build gets:

- the project's **shared** variables, which go into every build, then
- its **profile's** variables, which win over a shared variable of the same name.

The workflow writes them to `.env` in the project root (read by Expo, `react-native-config`, `flutter_dotenv` and others) and exports them to the build's environment.

```sh
ferome env set API_URL=https://api.example.com --plain   # default profile
ferome env set SENTRY_DSN                                # prompts for the value without echoing it
ferome env set API_URL=https://staging.example.com --plain --profile staging
ferome env set APP_NAME=MyApp --plain --shared           # every profile
ferome env import .env.staging --profile staging
ferome env list
```

Variables are **secret** by default: the value is masked in build logs and never shown again by the CLI or dashboard. Pass `--plain` for values that are fine to show. Anything compiled into the app (like `EXPO_PUBLIC_*`) can be read from the finished app whichever you pick, so never put server-only secrets there.

### Profiles

Every project starts with one profile, `production`, as its default.

```sh
ferome env profile create staging --copy-from production
ferome env profile default staging     # builds without --profile now use staging
ferome env profile rename staging stage
ferome env profile delete preview
```

`ferome build` without `--profile` always uses the default profile and prints which one it used. The CLI doesn't remember the last profile you built with, so a one-off staging build never carries into the next build. An unknown `--profile` fails the build rather than falling back to the default.

For Expo, if `eas.json` has a build profile with the same name as the Ferome profile, EAS builds with it (as a store build); otherwise with `production`.

The `env` commands work on this directory's project (saved in `.ferome/config.json`). If it has none yet, the first `env` command creates it from the same type, repo and bundle or application ID `ferome build` would use, so you can set variables up before the first build and that build picks them up. If the app's iOS and Android IDs differ, Ferome keeps a project for each: you're asked which one, or pass `--platform`. Pass `--project <id>` to work on any other project (`ferome projects` lists them). Workflows written before env profiles existed don't load variables: run `ferome init --force` to update them.

## Android signing

Android builds sign with an upload keystore that Ferome keeps, encrypted, for each application ID. If you don't have one saved, the first Android build of an app creates it. Back it up straight away:

```sh
ferome keystore export --app-id com.yourco.app
```

This writes `com.yourco.app-upload.keystore` and `com.yourco.app-upload.keystore.properties` (the alias and passwords), both readable only by you. Keep them out of git.

If the app is already on Google Play, save your existing upload keystore before the first build instead (pass `--force` to replace one Ferome created):

```sh
ferome keystore add \
  --app-id com.yourco.app \
  --file upload.jks \
  --alias upload
```

The passwords are prompted for without echoing, or pass `--store-password` and `--key-password`. Any omitted flag is detected or prompted for.

```sh
ferome keystore list
ferome keystore remove <appId>
```

The keystore overrides the project's own release `signingConfig`, so you don't need one in `build.gradle`.

## Over-the-air updates

Expo apps can get JavaScript and asset changes without a new store build. Ferome runs the update server itself: no EAS Update account is needed.

**Set up once:**

1. Install expo-updates: `npx expo install expo-updates`
2. Run `ferome init --force` to get the latest workflows, including `expo-update.yml`, then commit and push them.
3. Build with `ferome build`. Only builds made after this can receive updates.

**Publish:**

```sh
ferome update -m "Fix checkout button"                    # default profile
ferome update --profile staging -m "Try new onboarding"
ferome update --platform android
```

`ferome update` exports the app's bundle in your repo's GitHub Actions (a Linux runner) with the profile's environment variables, and Ferome publishes it. Apps download it in the background and run it the next time they open.

**Channels are env profiles.** A build made with `--profile staging` only gets updates published with `--profile staging`. Renaming a profile doesn't cut off apps built with it.

**Runtime versions.** An update only reaches builds with the same runtime version, so an update that needs new native code can't break an older build. If `app.json` sets no `runtimeVersion`, Ferome uses `{ "policy": "appVersion" }`, so builds and updates of the same `version` match. Bump `version` when you change native code (add a native module, upgrade Expo) and make a new build.

**Rollback:**

```sh
ferome updates list --profile production
ferome updates rollback --profile production   # back to the previous update, or the build's own bundle
ferome updates republish <updateId>             # make an older update live again
```

Every update is code-signed with a key Ferome keeps for the project, and builds only accept updates signed with it. If `app.json` already sends updates elsewhere (`expo.updates.url`, such as EAS Update), Ferome leaves that alone. Projects with their own checked-in `ios/` and `android/` folders need the updates settings added to the native projects; the build log warns when that's the case. Updates are available for Expo apps only so far.

## Expo token setup

Expo projects (iOS and Android) need an Expo access token saved in the GitHub repo as an Actions secret:

```txt
EXPO_TOKEN
```

Show the setup command anytime with:

```sh
ferome expo token
```

This prints a link to create the token at [expo.dev/settings/access-tokens](https://expo.dev/settings/access-tokens) and the `gh secret set` command to save it to the right repo.

## Project detection

`ferome init`/`ferome workflow`/`ferome build` detect the project type from the current directory:

| Type | Detected by |
| --- | --- |
| `EXPO` | `eas.json`, or `app.json`/`app.config.js`/`app.config.ts` with an `expo` field |
| `FLUTTER` | `pubspec.yaml` + an `ios/` directory containing an Xcode project and/or an `android/` Gradle project |
| `REACT_NATIVE` | `package.json` depending on `react-native` + an `ios/` directory containing an Xcode project and/or an `android/` Gradle project |
| `MAUI` | A `.csproj` (root or one level down) with `<UseMaui>true</UseMaui>`. Platforms come from its `-ios`/`-android` target frameworks |
| `KMP` | `settings.gradle.kts`/`settings.gradle` + a module using `kotlin("multiplatform")` + an `iosApp/` directory containing an Xcode project and/or an Android application module |
| `XCODE` | A `.xcodeproj` or `.xcworkspace` in the project root (iOS only) |
| `GRADLE` | `settings.gradle.kts`/`settings.gradle` + a module applying `com.android.application` (Android only) |

Bundle IDs are read from `app.json`/`app.config.(js\|ts)` for Expo, from `PRODUCT_BUNDLE_IDENTIFIER` in `project.pbxproj` for Xcode/Flutter/React Native, from `BUNDLE_ID` in `iosApp/Configuration/Config.xcconfig` for KMP (falling back to `iosApp/project.pbxproj` if that file isn't present), or from `<ApplicationId>` in the `.csproj` for MAUI.

Android application IDs are read from `expo.android.package` for Expo, from `applicationId` (falling back to `namespace`) in the app module's `build.gradle`/`build.gradle.kts` for Flutter, React Native, KMP and Gradle projects, or from `<ApplicationId>` in the `.csproj` for MAUI.

## Resetting local settings

Ferome remembers project settings (platform, bundle ID, application ID, repo, scheme, Apple key, Android output format, project ID) in `.ferome/config.json` after the first build. Delete that local cache with:

```sh
ferome reset
```

This only clears local project settings. It doesn't affect your login, saved Apple API keys or Android keystores, or anything on the server.
