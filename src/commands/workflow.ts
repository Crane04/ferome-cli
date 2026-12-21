import chalk from "chalk";
import fs from "fs";
import path from "path";
import { detectProjectType, Platform, ProjectType, readProjectConfig, supportedPlatforms } from "../project.js";

interface WorkflowOptions {
  force?: boolean;
  type?: ProjectType;
  platform?: string;
}

type KnownProjectType = Exclude<ProjectType, "UNKNOWN">;

// Must stay in step with ferome-server/src/lib/workflows.ts, which dispatches them.
const WORKFLOW_FILES: Record<Platform, Partial<Record<KnownProjectType, string>>> = {
  ios: {
    EXPO: "expo-ios-build.yml",
    XCODE: "xcode-ios-build.yml",
    FLUTTER: "flutter-ios-build.yml",
    REACT_NATIVE: "react-native-ios-build.yml",
    MAUI: "maui-ios-build.yml",
    KMP: "kmp-ios-build.yml",
  },
  android: {
    EXPO: "expo-android-build.yml",
    FLUTTER: "flutter-android-build.yml",
    REACT_NATIVE: "react-native-android-build.yml",
    MAUI: "maui-android-build.yml",
    KMP: "kmp-android-build.yml",
    GRADLE: "gradle-android-build.yml",
  },
};

// Dispatched by `ferome update`. Must match UPDATE_WORKFLOW in ferome-server/src/lib/workflows.ts.
export const UPDATE_WORKFLOW_FILE = "expo-update.yml";

const PLATFORM_LABEL: Record<Platform, string> = { ios: "iOS", android: "Android" };

export function workflowFileFor(type: KnownProjectType, platform: Platform): string | undefined {
  return WORKFLOW_FILES[platform][type];
}

export function workflowCommand(opts: WorkflowOptions): void {
  const cwd = process.cwd();
  const type = resolveProjectType(cwd, opts.type);

  if (type === "UNKNOWN") {
    console.error(chalk.red("Could not detect project type. Run this from an Expo, Flutter, React Native, .NET MAUI, Kotlin Multiplatform, Xcode or Android (Gradle) project, or pass --type EXPO/FLUTTER/REACT_NATIVE/MAUI/KMP/XCODE/GRADLE."));
    process.exit(1);
  }

  const platforms = resolvePlatforms(cwd, type, opts.platform);
  const workflowsDir = path.join(cwd, ".github", "workflows");
  fs.mkdirSync(workflowsDir, { recursive: true });

  let created = 0;
  for (const platform of platforms) {
    const workflowPath = path.join(workflowsDir, workflowFileFor(type, platform)!);
    const relativePath = path.relative(cwd, workflowPath);

    if (fs.existsSync(workflowPath) && !opts.force) {
      console.log(chalk.yellow(`${PLATFORM_LABEL[platform]} workflow already exists: ${relativePath}`));
      continue;
    }

    fs.writeFileSync(workflowPath, workflowTemplate(type, platform), "utf8");
    console.log(chalk.green(`Created ${relativePath}`));
    created++;
  }

  if (type === "EXPO") {
    const updatePath = path.join(workflowsDir, UPDATE_WORKFLOW_FILE);
    const relativePath = path.relative(cwd, updatePath);
    if (fs.existsSync(updatePath) && !opts.force) {
      console.log(chalk.yellow(`Update workflow already exists: ${relativePath}`));
    } else {
      fs.writeFileSync(updatePath, expoUpdateWorkflow, "utf8");
      console.log(chalk.green(`Created ${relativePath}`));
      created++;
    }
  }

  if (created === 0) {
    console.log(chalk.dim("Run with --force to overwrite."));
    process.exit(1);
  }

  if (type === "EXPO") {
    printExpoTokenSetup(cwd);
  }
  console.log(chalk.dim("Commit and push the workflow files before running ferome build."));
}

function resolveProjectType(dir: string, optionType?: ProjectType): ProjectType {
  if (optionType && optionType !== "UNKNOWN") return optionType;
  return detectProjectType(dir);
}

function resolvePlatforms(dir: string, type: KnownProjectType, optionPlatform?: string): Platform[] {
  const withTemplate = (["ios", "android"] as Platform[]).filter((platform) => workflowFileFor(type, platform));

  if (optionPlatform && optionPlatform.toLowerCase() !== "all") {
    const platform = optionPlatform.toLowerCase();
    if (platform !== "ios" && platform !== "android") {
      console.error(chalk.red(`Unknown platform "${optionPlatform}". Use ios, android or all.`));
      process.exit(1);
    }
    if (!withTemplate.includes(platform)) {
      console.error(chalk.red(`${type} projects can't be built for ${PLATFORM_LABEL[platform]}.`));
      process.exit(1);
    }
    return [platform];
  }

  // Default: every platform this project has a native project for. A project
  // whose layout detection doesn't recognise (e.g. --type passed explicitly)
  // gets every platform its type supports.
  const detected = supportedPlatforms(dir, type).filter((platform) => withTemplate.includes(platform));
  return detected.length > 0 ? detected : withTemplate;
}

export function workflowTemplate(type: KnownProjectType, platform: Platform): string {
  if (platform === "android") {
    if (type === "EXPO") return expoAndroidWorkflow;
    if (type === "FLUTTER") return flutterAndroidWorkflow;
    if (type === "REACT_NATIVE") return reactNativeAndroidWorkflow;
    if (type === "MAUI") return mauiAndroidWorkflow;
    if (type === "KMP") return gradleAndroidWorkflow("Kotlin Multiplatform");
    if (type === "GRADLE") return gradleAndroidWorkflow("Gradle");
    throw new Error(`No Android workflow for ${type}`);
  }

  if (type === "EXPO") return expoWorkflow;
  if (type === "FLUTTER") return flutterWorkflow;
  if (type === "REACT_NATIVE") return reactNativeWorkflow;
  if (type === "MAUI") return mauiWorkflow;
  if (type === "KMP") return kmpWorkflow;
  if (type === "XCODE") return xcodeWorkflow;
  throw new Error(`No iOS workflow for ${type}`);
}

function printExpoTokenSetup(dir: string): void {
  const projectConfig = readProjectConfig(dir);
  const repo = projectConfig.githubRepo ?? "<owner/repo>";

  console.log("");
  console.log(chalk.bold("Expo token setup"));
  console.log("Create an Expo access token:");
  console.log(chalk.cyan("https://expo.dev/settings/access-tokens"));
  console.log("");
  console.log("Then save it to this GitHub repo:");
  console.log(chalk.cyan(`gh secret set EXPO_TOKEN -R ${repo}`));
  console.log(chalk.dim("Paste the Expo token when the GitHub CLI prompts for the secret value."));
  console.log("");
}

const commonInputs = `      project_url:
        required: true
        type: string
      apple_api_key_id:
        required: true
        type: string
      apple_issuer_id:
        required: true
        type: string
      apple_api_key_content:
        required: true
        type: string
      app_identifier:
        required: true
        type: string
      scheme:
        required: false
        type: string
      build_id:
        required: true
        type: string
      build_number:
        required: true
        type: string
      callback_url:
        required: true
        type: string
      upload_url:
        required: true
        type: string
      auto_submit:
        required: false
        type: boolean
        default: false`;

// Loads the build's environment variables from Ferome (the project's shared
// variables overlaid with the chosen env profile's). Secret values are masked
// in the log before anything else runs, then every variable is written to
// project/.env (read by Expo, react-native-config, flutter_dotenv...) and
// exported to the later steps' environment. With no variables, no .env is
// written and the build behaves as it did before env profiles existed.
const loadEnvScript = String.raw`const fs = require("fs");
const crypto = require("crypto");
const data = JSON.parse(fs.readFileSync(process.env.RUNNER_TEMP + "/ferome_env.json", "utf8"));
const variables = data.variables || [];

for (const variable of variables) {
  if (!variable.secret) continue;
  for (const line of String(variable.value).split(/\r?\n/)) {
    if (line.trim()) console.log("::add-mask::" + line);
  }
}

// Plain values as-is. Anything else in single quotes, or backticks if it has
// a single quote (dotenv takes both literally), or double quotes with escaped
// newlines for multi-line values.
function quote(value) {
  if (/^[A-Za-z0-9_.\/:@+,=-]*$/.test(value)) return value;
  if (!/[\r\n]/.test(value)) {
    if (!value.includes("'")) return "'" + value + "'";
    if (!value.includes("\x60")) return "\x60" + value + "\x60";
  }
  return '"' + value.replace(/"/g, '\\"').replace(/\r?\n/g, "\\n") + '"';
}

if (variables.length > 0) {
  fs.writeFileSync("project/.env", variables.map((v) => v.key + "=" + quote(v.value)).join("\n") + "\n");
}

let exported = "FEROME_ENV_PROFILE=" + (data.profile || "") + "\n";
for (const variable of variables) {
  const delimiter = "FEROME_EOF_" + crypto.randomBytes(8).toString("hex");
  exported += variable.key + "<<" + delimiter + "\n" + variable.value + "\n" + delimiter + "\n";
}
fs.appendFileSync(process.env.GITHUB_ENV, exported);

console.log("Env profile: " + (data.profile || "none") + ", " + variables.length + " variable(s)");`;

const loadEnvStep = `      - name: Load Ferome environment variables
        run: |
          UPLOAD_URL="\${{ inputs.upload_url }}"
          BASE_URL=$(echo "$UPLOAD_URL" | sed -E 's#(https?://[^/]+).*#\\1#')
          curl -f -sS "$BASE_URL/webhook/env?buildId=\${{ inputs.build_id }}" -o "$RUNNER_TEMP/ferome_env.json"
          node <<'FEROME_JS'
${loadEnvScript.split("\n").map((line) => (line ? `          ${line}` : "")).join("\n")}
          FEROME_JS`;

// Inlined into the Expo workflows' eas.json scripts (inside a single-quoted
// node -e, so no single quotes). Builds with the eas.json build profile named
// like the Ferome env profile if there is one, else "production", and exports
// the choice as FEROME_EAS_PROFILE. The profile is forced to a store build,
// since that's what Ferome signs, and gets the build's variables in its env.
const selectEasProfileJs = `            function selectEasProfile(easJson) {
              const ferome = JSON.parse(fs.readFileSync(process.env.RUNNER_TEMP + "/ferome_env.json", "utf8"));
              const name = ferome.profile && easJson.build[ferome.profile] ? ferome.profile : "production";
              easJson.build[name] ||= {};
              const easBuild = easJson.build[name];
              easBuild.distribution = "store";
              delete easBuild.developmentClient;
              easBuild.env = { ...(easBuild.env || {}), ...Object.fromEntries((ferome.variables || []).map((v) => [v.key, v.value])) };
              fs.appendFileSync(process.env.GITHUB_ENV, "FEROME_EAS_PROFILE=" + name + "\\n");
              console.log("EAS build profile: " + name);
              return easBuild;
            }`;

// Gives the app a runtime version when app.json sets none. Run by both the
// Expo builds and the update workflow, so an update's runtime version always
// matches the builds it's meant for.
const ensureRuntimeVersionJs = `json.expo.runtimeVersion ||= { policy: "appVersion" };`;

// Points an Expo build at Ferome's update server when the app has
// expo-updates: the update URL, the channel (the build's env profile) and the
// certificate updates must be signed with. An app already configured for
// another update server (EAS Update) is left alone.
const configureUpdatesScript = String.raw`const fs = require("fs");
const config = JSON.parse(fs.readFileSync(process.env.RUNNER_TEMP + "/ferome_updates.json", "utf8"));
const json = JSON.parse(fs.readFileSync("app.json", "utf8"));
json.expo ||= {};
const updates = json.expo.updates || {};

if (updates.enabled === false) {
  console.log("expo.updates.enabled is false in app.json, so this build won't check for updates.");
  process.exit(0);
}
if (updates.url && new URL(updates.url).origin !== new URL(config.url).origin) {
  console.log("app.json sends updates to " + updates.url + ", so this build won't get Ferome updates. Remove expo.updates.url to use Ferome updates.");
  process.exit(0);
}

${ensureRuntimeVersionJs}
fs.writeFileSync("ferome-updates-certificate.pem", config.certificatePem);
json.expo.updates = {
  ...updates,
  enabled: true,
  url: config.url,
  codeSigningCertificate: "./ferome-updates-certificate.pem",
  codeSigningMetadata: config.codeSigningMetadata,
  requestHeaders: { ...(updates.requestHeaders || {}), "expo-channel-name": config.channel },
};
fs.writeFileSync("app.json", JSON.stringify(json, null, 2));

if (fs.existsSync("ios/Podfile") || fs.existsSync("android/app/build.gradle") || fs.existsSync("android/app/build.gradle.kts")) {
  console.log("::warning::This project has its own ios/android folders, which EAS builds as they are, so the updates settings Ferome added to app.json won't reach the app. Run npx expo prebuild and commit the result, or add the settings to the native projects yourself.");
}
console.log("Ferome updates on, channel: " + (process.env.FEROME_ENV_PROFILE || "default"));`;

function configureUpdatesStep(platform: Platform): string {
  return `      - name: Configure Ferome updates
        working-directory: project
        run: |
          if [ ! -f node_modules/expo-updates/package.json ]; then
            echo "expo-updates isn't installed, so this build won't receive over-the-air updates. To turn them on: npx expo install expo-updates"
            exit 0
          fi
          UPLOAD_URL="\${{ inputs.upload_url }}"
          BASE_URL=$(echo "$UPLOAD_URL" | sed -E 's#(https?://[^/]+).*#\\1#')
          curl -f -sS "$BASE_URL/webhook/updates-config?buildId=\${{ inputs.build_id }}" -o "$RUNNER_TEMP/ferome_updates.json"
          node <<'FEROME_JS'
${configureUpdatesScript.split("\n").map((line) => (line ? `          ${line}` : "")).join("\n")}
          FEROME_JS
          echo "Runtime version: $(npx expo-updates runtimeversion:resolve --platform ${platform} 2>/dev/null | tail -n 1)"`;
}

// Bumps CURRENT_PROJECT_VERSION in every project.pbxproj under a raw Xcode project
// so each dispatch produces a strictly higher CFBundleVersion than the last -- ASC
// rejects re-uploads of a bundle version it's already seen. Used by the Xcode,
// React Native, and Kotlin Multiplatform workflows, which all archive a plain
// .xcodeproj/.xcworkspace with xcodebuild directly (Flutter and Expo set their
// build number through pubspec.yaml/app.json instead, upstream of Xcode).
function setBuildNumberStep(workingDirectory: string): string {
  return `      - name: Set build number
        working-directory: ${workingDirectory}
        run: |
          PBXPROJS=$(find . -name "project.pbxproj" -not -path "*/Pods/*")
          if [ -z "$PBXPROJS" ]; then
            echo "Could not find a project.pbxproj under ${workingDirectory}"
            exit 1
          fi
          echo "$PBXPROJS" | while IFS= read -r pbxproj; do
            sed -i '' -E "s/CURRENT_PROJECT_VERSION = [^;]+;/CURRENT_PROJECT_VERSION = \${{ inputs.build_number }};/g" "$pbxproj"
          done
          # Some Info.plist files hardcode CFBundleVersion as a literal instead of
          # referencing $(CURRENT_PROJECT_VERSION), in which case the pbxproj edit
          # above never reaches the archived binary -- force it directly here too so
          # the .ipa's actual bundle version always matches what was just set above.
          find . -name "Info.plist" -not -path "*/Pods/*" | while IFS= read -r plist; do
            /usr/libexec/PlistBuddy -c "Set :CFBundleVersion \${{ inputs.build_number }}" "$plist" 2>/dev/null || true
          done`;
}

// Caches installed dependencies keyed on their lockfile so unchanged dependency
// trees skip the network install on the next run. All four keep a restore-keys
// fallback (most-recent cache for the OS, ignoring the hash) so a lockfile bump
// still gets a warm starting point instead of a fully cold cache.
function nodeModulesCacheStep(workingDirectory: string): string {
  return `      - name: Cache node modules
        uses: actions/cache@v4
        with:
          path: ${workingDirectory}/node_modules
          key: \${{ runner.os }}-node-\${{ hashFiles('${workingDirectory}/package-lock.json', '${workingDirectory}/yarn.lock') }}
          restore-keys: |
            \${{ runner.os }}-node-`;
}

function cocoaPodsCacheStep(iosDirectory: string): string {
  return `      - name: Cache CocoaPods
        uses: actions/cache@v4
        with:
          path: ${iosDirectory}/Pods
          key: \${{ runner.os }}-pods-\${{ hashFiles('${iosDirectory}/Podfile.lock') }}
          restore-keys: |
            \${{ runner.os }}-pods-`;
}

function flutterPubCacheStep(projectDirectory: string): string {
  return `      - name: Cache Flutter pub packages
        uses: actions/cache@v4
        with:
          path: |
            ~/.pub-cache
            ${projectDirectory}/.dart_tool
          key: \${{ runner.os }}-pub-\${{ hashFiles('${projectDirectory}/pubspec.lock') }}
          restore-keys: |
            \${{ runner.os }}-pub-`;
}

function gradleCacheStep(projectDirectory: string): string {
  return `      - name: Cache Gradle packages
        uses: actions/cache@v4
        with:
          path: |
            ~/.gradle/caches
            ~/.gradle/wrapper
            ~/.konan
          key: \${{ runner.os }}-gradle-\${{ hashFiles('${projectDirectory}/gradle/wrapper/gradle-wrapper.properties') }}
          restore-keys: |
            \${{ runner.os }}-gradle-`;
}

// Swift Package Manager checkouts, keyed on any Package.resolved in the project
// (path/name varies with the .xcodeproj/.xcworkspace, so this globs for it rather
// than hardcoding a location). Paired with a matching -clonedSourcePackagesDirPath
// on the xcodebuild invocation below, which forces SPM to check packages out into
// this fixed, cacheable path instead of an unpredictable DerivedData subfolder.
function spmCacheStep(): string {
  return `      - name: Cache Swift Package Manager packages
        uses: actions/cache@v4
        with:
          path: .spm-cache
          key: \${{ runner.os }}-spm-\${{ hashFiles('project/**/Package.resolved') }}
          restore-keys: |
            \${{ runner.os }}-spm-`;
}

// No packages.lock.json in this template, so every .csproj's PackageReference
// list is the next-best proxy for a NuGet lockfile -- it's what actually pins
// (or floats) the restored package versions.
function nugetCacheStep(): string {
  return `      - name: Cache NuGet packages
        uses: actions/cache@v4
        with:
          path: ~/.nuget/packages
          key: \${{ runner.os }}-nuget-\${{ hashFiles('project/**/*.csproj') }}
          restore-keys: |
            \${{ runner.os }}-nuget-`;
}

// Fetches the Distribution Certificate + Provisioning Profile Ferome auto-provisions
// via Apple's App Store Connect API, and imports them into a temporary Keychain so
// xcodebuild can code-sign locally. Used by the Xcode/Flutter/React Native workflows
// (Expo consumes the same endpoint differently, via credentials.json for EAS).
const fetchAndInstallCredentialsStep = `      - name: Fetch and install iOS signing credentials
        run: |
          UPLOAD_URL="\${{ inputs.upload_url }}"
          BASE_URL=$(echo "$UPLOAD_URL" | sed -E 's#(https?://[^/]+).*#\\1#')
          CREDENTIALS_URL="\${BASE_URL}/webhook/ios-credentials?buildId=\${{ inputs.build_id }}"

          mkdir -p /tmp/ios_certs
          curl -f -sS "$CREDENTIALS_URL" -o /tmp/ios_certs/credentials.json

          node -e '
            const fs = require("fs");
            const creds = JSON.parse(fs.readFileSync("/tmp/ios_certs/credentials.json", "utf8"));
            fs.writeFileSync("/tmp/ios_certs/dist_key.pem", creds.privateKeyPem);
            fs.writeFileSync("/tmp/ios_certs/dist.der", Buffer.from(creds.certificateContentBase64, "base64"));
            fs.writeFileSync("/tmp/ios_certs/profile.mobileprovision", Buffer.from(creds.profileContentBase64, "base64"));
            fs.writeFileSync("/tmp/ios_certs/p12_password.txt", creds.p12Password);
          '

          openssl x509 -inform DER -in /tmp/ios_certs/dist.der -out /tmp/ios_certs/dist.pem

          P12_PASSWORD=$(cat /tmp/ios_certs/p12_password.txt)
          openssl pkcs12 -export \\
            -inkey /tmp/ios_certs/dist_key.pem \\
            -in /tmp/ios_certs/dist.pem \\
            -out /tmp/ios_certs/dist.p12 \\
            -passout pass:"$P12_PASSWORD" \\
            -legacy \\
          || openssl pkcs12 -export \\
            -inkey /tmp/ios_certs/dist_key.pem \\
            -in /tmp/ios_certs/dist.pem \\
            -out /tmp/ios_certs/dist.p12 \\
            -passout pass:"$P12_PASSWORD"

          KEYCHAIN_PASSWORD=$(openssl rand -base64 24)
          security create-keychain -p "$KEYCHAIN_PASSWORD" build.keychain
          security set-keychain-settings -lut 3600 build.keychain
          security unlock-keychain -p "$KEYCHAIN_PASSWORD" build.keychain
          security list-keychains -d user -s build.keychain $(security list-keychains -d user | sed 's/"//g')
          security import /tmp/ios_certs/dist.p12 -k build.keychain -P "$P12_PASSWORD" -T /usr/bin/codesign -T /usr/bin/security
          security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KEYCHAIN_PASSWORD" build.keychain

          mkdir -p "$HOME/Library/MobileDevice/Provisioning Profiles"
          PROFILE_UUID=$(security cms -D -i /tmp/ios_certs/profile.mobileprovision | plutil -extract UUID raw -o - -)
          cp /tmp/ios_certs/profile.mobileprovision "$HOME/Library/MobileDevice/Provisioning Profiles/\${PROFILE_UUID}.mobileprovision"

          # Force manual signing downstream instead of relying on xcodebuild's automatic
          # signing manager -- that still requires a registered Xcode "account" even with
          # -authenticationKeyPath supplied, which a Keychain import alone doesn't satisfy.
          TEAM_ID=$(security cms -D -i /tmp/ios_certs/profile.mobileprovision | plutil -extract TeamIdentifier.0 raw -o - -)
          CODE_SIGN_IDENTITY=$(security find-identity -v -p codesigning build.keychain | sed -n 's/.*"\\(.*\\)".*/\\1/p' | head -1)

          echo "FEROME_TEAM_ID=\${TEAM_ID}" >> "$GITHUB_ENV"
          echo "FEROME_CODE_SIGN_IDENTITY=\${CODE_SIGN_IDENTITY}" >> "$GITHUB_ENV"
          echo "FEROME_PROFILE_UUID=\${PROFILE_UUID}" >> "$GITHUB_ENV"`;

// Submits the built app.ipa to App Store Connect via Apple's own altool, using the
// same ASC API key already written to private_keys/. Used by Xcode/Flutter/React
// Native (Expo submits via eas submit instead, in its own workflow template).
const submitToAppStoreConnectSteps = `      - name: Submit to App Store Connect
        id: submit
        if: \${{ inputs.auto_submit }}
        continue-on-error: true
        run: |
          mkdir -p ~/.appstoreconnect/private_keys
          cp private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8 ~/.appstoreconnect/private_keys/
          xcrun altool --upload-app \\
            -f app.ipa \\
            -t ios \\
            --apiKey "\${{ inputs.apple_api_key_id }}" \\
            --apiIssuer "\${{ inputs.apple_issuer_id }}"

      - name: Notify Ferome submitted
        if: \${{ inputs.auto_submit && steps.submit.outcome == 'success' }}
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"submitted","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Notify Ferome submit failed
        if: \${{ inputs.auto_submit && steps.submit.outcome == 'failure' }}
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"submit_failed","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}`;

const expoWorkflow = `name: Ferome Expo iOS Build

"on":
  workflow_dispatch:
    inputs:
${commonInputs}

jobs:
  build:
    runs-on: macos-latest
    timeout-minutes: 45

    steps:
      - name: Notify Ferome started
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"started","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Download project
        run: |
          curl -L "\${{ inputs.project_url }}" -o project.zip
          unzip -q project.zip -d project

${loadEnvStep}

      - name: Set build number
        working-directory: project
        run: |
          node -e '
            const fs = require("fs");
            const path = "app.json";
            const json = JSON.parse(fs.readFileSync(path, "utf8"));
            json.expo ||= {};
            json.expo.ios ||= {};
            json.expo.ios.buildNumber = process.env.BUILD_NUMBER;
            fs.writeFileSync(path, JSON.stringify(json, null, 2));
          '
        env:
          BUILD_NUMBER: \${{ inputs.build_number }}

      - name: Set up Node
        uses: actions/setup-node@v4
        with:
          node-version: "20"

${nodeModulesCacheStep("project")}

      - name: Install dependencies
        working-directory: project
        run: npm ci || npm install

      - name: Install Expo tooling
        run: npm install -g eas-cli

${configureUpdatesStep("ios")}

      - name: Write Apple API key
        run: |
          mkdir -p private_keys
          printf '%s' "$APPLE_API_KEY_CONTENT" > "private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8"
        env:
          APPLE_API_KEY_CONTENT: \${{ inputs.apple_api_key_content }}

      - name: Check Expo token
        env:
          EXPO_TOKEN: \${{ secrets.EXPO_TOKEN }}
        run: |
          if [ -z "$EXPO_TOKEN" ]; then
            echo "Missing EXPO_TOKEN GitHub secret. Create an Expo access token at https://expo.dev/accounts/[account]/settings/access-tokens and add it to this repo under Settings > Secrets and variables > Actions."
            exit 1
          fi

      - name: Configure EAS project
        working-directory: project
        env:
          EXPO_TOKEN: \${{ secrets.EXPO_TOKEN }}
        run: |
          if node -e "process.exit(require('./app.json').expo?.extra?.eas?.projectId ? 0 : 1)" 2>/dev/null; then
            echo "EAS project already configured (app.json has expo.extra.eas.projectId)."
          else
            echo "No EAS project linked yet — running 'eas init' to create one under this Expo account."
            eas init --non-interactive --force
          fi

      - name: Fetch iOS signing credentials
        working-directory: project
        env:
          EXPO_TOKEN: \${{ secrets.EXPO_TOKEN }}
          AUTO_SUBMIT: \${{ inputs.auto_submit }}
          ASC_API_KEY_ID: \${{ inputs.apple_api_key_id }}
          ASC_API_KEY_ISSUER_ID: \${{ inputs.apple_issuer_id }}
          ASC_API_KEY_PATH: ../private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8
        run: |
          UPLOAD_URL="\${{ inputs.upload_url }}"
          BASE_URL=$(echo "$UPLOAD_URL" | sed -E 's#(https?://[^/]+).*#\\1#')
          CREDENTIALS_URL="\${BASE_URL}/webhook/ios-credentials?buildId=\${{ inputs.build_id }}"

          mkdir -p ios/certs
          curl -f -sS "$CREDENTIALS_URL" -o /tmp/ios_credentials.json

          node -e '
            const fs = require("fs");
            const creds = JSON.parse(fs.readFileSync("/tmp/ios_credentials.json", "utf8"));
            fs.writeFileSync("ios/certs/dist_key.pem", creds.privateKeyPem);
            fs.writeFileSync("ios/certs/dist.der", Buffer.from(creds.certificateContentBase64, "base64"));
            fs.writeFileSync("ios/certs/profile.mobileprovision", Buffer.from(creds.profileContentBase64, "base64"));
            fs.writeFileSync("/tmp/p12_password.txt", creds.p12Password);
          '

          openssl x509 -inform DER -in ios/certs/dist.der -out ios/certs/dist.pem

          P12_PASSWORD=$(cat /tmp/p12_password.txt)
          openssl pkcs12 -export \\
            -inkey ios/certs/dist_key.pem \\
            -in ios/certs/dist.pem \\
            -out ios/certs/dist.p12 \\
            -passout pass:"$P12_PASSWORD" \\
            -legacy \\
          || openssl pkcs12 -export \\
            -inkey ios/certs/dist_key.pem \\
            -in ios/certs/dist.pem \\
            -out ios/certs/dist.p12 \\
            -passout pass:"$P12_PASSWORD"

          cat > credentials.json <<EOF
          {
            "ios": {
              "provisioningProfilePath": "ios/certs/profile.mobileprovision",
              "distributionCertificate": {
                "path": "ios/certs/dist.p12",
                "password": "$P12_PASSWORD"
              }
            }
          }
          EOF

          node -e '
            const fs = require("fs");
            const path = "eas.json";
            const creds = JSON.parse(fs.readFileSync("/tmp/ios_credentials.json", "utf8"));
${selectEasProfileJs}
            const easJson = fs.existsSync(path)
              ? JSON.parse(fs.readFileSync(path, "utf8"))
              : {
                  build: {
                    development: { developmentClient: true, distribution: "internal" },
                    preview: { distribution: "internal" },
                    production: {},
                  },
                };
            easJson.build ||= {};
            const easBuild = selectEasProfile(easJson);
            easBuild.ios = { ...(easBuild.ios || {}), credentialsSource: "local" };

            if (process.env.AUTO_SUBMIT === "true" && creds.ascAppId) {
              easJson.submit ||= {};
              easJson.submit.production ||= {};
              easJson.submit.production.ios = {
                ...(easJson.submit.production.ios || {}),
                ascAppId: creds.ascAppId,
                ascApiKeyPath: process.env.ASC_API_KEY_PATH,
                ascApiKeyIssuerId: process.env.ASC_API_KEY_ISSUER_ID,
                ascApiKeyId: process.env.ASC_API_KEY_ID,
              };
            }

            fs.writeFileSync(path, JSON.stringify(easJson, null, 2));
          '

      - name: Initialize git repository for EAS
        working-directory: project
        run: |
          git init
          git config user.name "Ferome"
          git config user.email "builds@ferome.local"
          git add -A -- ':!node_modules' ':!.expo' ':!dist' ':!build'
          # .env is usually gitignored, but the EAS build only sees what's committed here.
          if [ -f .env ]; then git add -f .env; fi
          if [ -f ferome-updates-certificate.pem ]; then git add -f ferome-updates-certificate.pem; fi
          git commit -m "Ferome build snapshot" --allow-empty

      - name: Build iOS app
        working-directory: project
        env:
          EXPO_TOKEN: \${{ secrets.EXPO_TOKEN }}
          ASC_API_KEY_ID: \${{ inputs.apple_api_key_id }}
          ASC_API_KEY_ISSUER_ID: \${{ inputs.apple_issuer_id }}
          ASC_API_KEY_PATH: ../private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8
        run: |
          eas build --platform ios --profile "$FEROME_EAS_PROFILE" --local --non-interactive --output ../app.ipa

      - name: Upload IPA to Ferome
        run: |
          curl -f -sS -X POST "\${{ inputs.upload_url }}" -F "ipa=@app.ipa"

      - name: Submit to App Store Connect
        id: submit
        if: \${{ inputs.auto_submit }}
        continue-on-error: true
        working-directory: project
        env:
          EXPO_TOKEN: \${{ secrets.EXPO_TOKEN }}
          ASC_API_KEY_ID: \${{ inputs.apple_api_key_id }}
          ASC_API_KEY_ISSUER_ID: \${{ inputs.apple_issuer_id }}
          ASC_API_KEY_PATH: ../private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8
        run: |
          eas submit --platform ios --path ../app.ipa --non-interactive

      - name: Notify Ferome submitted
        if: \${{ inputs.auto_submit && steps.submit.outcome == 'success' }}
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"submitted","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Notify Ferome submit failed
        if: \${{ inputs.auto_submit && steps.submit.outcome == 'failure' }}
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"submit_failed","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Upload IPA artifact
        uses: actions/upload-artifact@v4
        with:
          name: ios-build-\${{ inputs.build_id }}
          path: app.ipa

      - name: Notify Ferome success
        if: success()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"success","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Notify Ferome failure
        if: failure() || cancelled()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"failed","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}
`;

const xcodeWorkflow = `name: Ferome Xcode iOS Build

"on":
  workflow_dispatch:
    inputs:
${commonInputs}

jobs:
  build:
    runs-on: macos-latest
    timeout-minutes: 45

    steps:
      - name: Notify Ferome started
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"started","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Download project
        run: |
          curl -L "\${{ inputs.project_url }}" -o project.zip
          unzip -q project.zip -d project

${loadEnvStep}

${setBuildNumberStep("project")}

      - name: Write Apple API key
        run: |
          mkdir -p private_keys
          printf '%s' "$APPLE_API_KEY_CONTENT" > "private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8"
        env:
          APPLE_API_KEY_CONTENT: \${{ inputs.apple_api_key_content }}

${fetchAndInstallCredentialsStep}

${spmCacheStep()}

      - name: Build archive
        working-directory: project
        run: |
          SCHEME="\${{ inputs.scheme }}"
          if [ -z "$SCHEME" ]; then
            echo "Missing Xcode scheme input"
            exit 1
          fi
          xcodebuild archive \\
            -scheme "$SCHEME" \\
            -configuration Release \\
            -archivePath ../build/App.xcarchive \\
            -clonedSourcePackagesDirPath ../.spm-cache \\
            CODE_SIGN_STYLE=Manual \\
            CODE_SIGN_IDENTITY="$FEROME_CODE_SIGN_IDENTITY" \\
            DEVELOPMENT_TEAM="$FEROME_TEAM_ID" \\
            PROVISIONING_PROFILE="$FEROME_PROFILE_UUID"

      - name: Export IPA
        working-directory: project
        run: |
          cat > ../ExportOptions.plist <<EOF
          <?xml version="1.0" encoding="UTF-8"?>
          <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
          <plist version="1.0">
          <dict>
            <key>method</key>
            <string>app-store-connect</string>
            <key>signingStyle</key>
            <string>manual</string>
            <key>signingCertificate</key>
            <string>$FEROME_CODE_SIGN_IDENTITY</string>
            <key>provisioningProfiles</key>
            <dict>
              <key>\${{ inputs.app_identifier }}</key>
              <string>$FEROME_PROFILE_UUID</string>
            </dict>
          </dict>
          </plist>
          EOF
          xcodebuild -exportArchive \\
            -archivePath ../build/App.xcarchive \\
            -exportPath ../build/export \\
            -exportOptionsPlist ../ExportOptions.plist
          find ../build/export -name "*.ipa" -maxdepth 1 -print -quit | xargs -I {} cp {} ../app.ipa

      - name: Upload IPA to Ferome
        run: |
          curl -f -sS -X POST "\${{ inputs.upload_url }}" -F "ipa=@app.ipa"

${submitToAppStoreConnectSteps}

      - name: Upload IPA artifact
        uses: actions/upload-artifact@v4
        with:
          name: ios-build-\${{ inputs.build_id }}
          path: app.ipa

      - name: Notify Ferome success
        if: success()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"success","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Notify Ferome failure
        if: failure() || cancelled()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"failed","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}
`;

// Installs the Flutter version the CLI found locally (written to the upload as
// .ferome-flutter-version), so a new Flutter release can't break a build that
// works on the developer's machine. Without the file: latest stable.
const setUpFlutterSteps = `      - name: Pick Flutter version
        id: flutter_version
        run: |
          if [ -f project/.ferome-flutter-version ]; then
            VERSION=$(tr -d '[:space:]' < project/.ferome-flutter-version)
            echo "Building with Flutter $VERSION, the version used locally"
            echo "version=$VERSION" >> "$GITHUB_OUTPUT"
            echo "channel=any" >> "$GITHUB_OUTPUT"
          else
            echo "No Flutter version recorded, using the latest stable"
            echo "channel=stable" >> "$GITHUB_OUTPUT"
          fi

      - name: Set up Flutter
        uses: subosito/flutter-action@v2
        with:
          channel: \${{ steps.flutter_version.outputs.channel }}
          flutter-version: \${{ steps.flutter_version.outputs.version }}`;

const flutterWorkflow = `name: Ferome Flutter iOS Build

"on":
  workflow_dispatch:
    inputs:
${commonInputs}

jobs:
  build:
    runs-on: macos-latest
    timeout-minutes: 45

    steps:
      - name: Notify Ferome started
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"started","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Download project
        run: |
          curl -L "\${{ inputs.project_url }}" -o project.zip
          unzip -q project.zip -d project

${loadEnvStep}

      - name: Set build number
        working-directory: project
        run: |
          # pubspec.yaml's version line is "<version>+<build number>" (e.g. 1.0.0+1) --
          # flutter pub get reads this to generate ios/Flutter/Generated.xcconfig's
          # FLUTTER_BUILD_NUMBER, which is what CURRENT_PROJECT_VERSION resolves to
          # in the Xcode build below.
          sed -i '' -E "s/^(version: *[0-9]+\\.[0-9]+\\.[0-9]+)\\+[0-9]+\$/\\1+\${{ inputs.build_number }}/" pubspec.yaml

${setUpFlutterSteps}

${flutterPubCacheStep("project")}

      - name: Install Flutter dependencies
        working-directory: project
        run: flutter pub get

${cocoaPodsCacheStep("project/ios")}

      - name: Install CocoaPods dependencies
        working-directory: project/ios
        run: |
          if [ -f Podfile ]; then
            pod install --repo-update
          else
            echo "No Podfile found (no native plugin dependencies) — skipping pod install."
          fi

      - name: Write Apple API key
        run: |
          mkdir -p private_keys
          printf '%s' "$APPLE_API_KEY_CONTENT" > "private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8"
        env:
          APPLE_API_KEY_CONTENT: \${{ inputs.apple_api_key_content }}

${fetchAndInstallCredentialsStep}

      - name: Build archive
        working-directory: project/ios
        run: |
          SCHEME="\${{ inputs.scheme }}"
          if [ -z "$SCHEME" ]; then
            SCHEME="Runner"
          fi
          xcodebuild archive \\
            -workspace Runner.xcworkspace \\
            -scheme "$SCHEME" \\
            -configuration Release \\
            -archivePath ../../build/App.xcarchive \\
            CODE_SIGN_STYLE=Manual \\
            CODE_SIGN_IDENTITY="$FEROME_CODE_SIGN_IDENTITY" \\
            DEVELOPMENT_TEAM="$FEROME_TEAM_ID" \\
            PROVISIONING_PROFILE="$FEROME_PROFILE_UUID"

      - name: Export IPA
        working-directory: project/ios
        run: |
          cat > ../../ExportOptions.plist <<EOF
          <?xml version="1.0" encoding="UTF-8"?>
          <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
          <plist version="1.0">
          <dict>
            <key>method</key>
            <string>app-store-connect</string>
            <key>signingStyle</key>
            <string>manual</string>
            <key>signingCertificate</key>
            <string>$FEROME_CODE_SIGN_IDENTITY</string>
            <key>provisioningProfiles</key>
            <dict>
              <key>\${{ inputs.app_identifier }}</key>
              <string>$FEROME_PROFILE_UUID</string>
            </dict>
          </dict>
          </plist>
          EOF
          xcodebuild -exportArchive \\
            -archivePath ../../build/App.xcarchive \\
            -exportPath ../../build/export \\
            -exportOptionsPlist ../../ExportOptions.plist
          find ../../build/export -name "*.ipa" -maxdepth 1 -print -quit | xargs -I {} cp {} ../../app.ipa

      - name: Upload IPA to Ferome
        run: |
          curl -f -sS -X POST "\${{ inputs.upload_url }}" -F "ipa=@app.ipa"

${submitToAppStoreConnectSteps}

      - name: Upload IPA artifact
        uses: actions/upload-artifact@v4
        with:
          name: ios-build-\${{ inputs.build_id }}
          path: app.ipa

      - name: Notify Ferome success
        if: success()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"success","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Notify Ferome failure
        if: failure() || cancelled()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"failed","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}
`;

const reactNativeWorkflow = `name: Ferome React Native iOS Build

"on":
  workflow_dispatch:
    inputs:
${commonInputs}

jobs:
  build:
    runs-on: macos-latest
    timeout-minutes: 45

    steps:
      - name: Notify Ferome started
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"started","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Download project
        run: |
          curl -L "\${{ inputs.project_url }}" -o project.zip
          unzip -q project.zip -d project

${loadEnvStep}

${setBuildNumberStep("project/ios")}

      - name: Set up Node
        uses: actions/setup-node@v4
        with:
          node-version: "20"

${nodeModulesCacheStep("project")}

      - name: Install dependencies
        working-directory: project
        run: npm ci || npm install

${cocoaPodsCacheStep("project/ios")}

      - name: Install CocoaPods dependencies
        working-directory: project/ios
        run: pod install --repo-update

      - name: Write Apple API key
        run: |
          mkdir -p private_keys
          printf '%s' "$APPLE_API_KEY_CONTENT" > "private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8"
        env:
          APPLE_API_KEY_CONTENT: \${{ inputs.apple_api_key_content }}

${fetchAndInstallCredentialsStep}

${spmCacheStep()}

      - name: Build archive
        working-directory: project/ios
        run: |
          SCHEME="\${{ inputs.scheme }}"
          if [ -z "$SCHEME" ]; then
            echo "Missing Xcode scheme input"
            exit 1
          fi
          WORKSPACE=$(find . -maxdepth 1 -name "*.xcworkspace" -print -quit)
          if [ -z "$WORKSPACE" ]; then
            echo "Could not find an .xcworkspace in ios/ (did pod install run?)"
            exit 1
          fi
          xcodebuild archive \\
            -workspace "$WORKSPACE" \\
            -scheme "$SCHEME" \\
            -configuration Release \\
            -archivePath ../../build/App.xcarchive \\
            -clonedSourcePackagesDirPath ../../.spm-cache \\
            CODE_SIGN_STYLE=Manual \\
            CODE_SIGN_IDENTITY="$FEROME_CODE_SIGN_IDENTITY" \\
            DEVELOPMENT_TEAM="$FEROME_TEAM_ID" \\
            PROVISIONING_PROFILE="$FEROME_PROFILE_UUID"

      - name: Export IPA
        working-directory: project/ios
        run: |
          cat > ../../ExportOptions.plist <<EOF
          <?xml version="1.0" encoding="UTF-8"?>
          <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
          <plist version="1.0">
          <dict>
            <key>method</key>
            <string>app-store-connect</string>
            <key>signingStyle</key>
            <string>manual</string>
            <key>signingCertificate</key>
            <string>$FEROME_CODE_SIGN_IDENTITY</string>
            <key>provisioningProfiles</key>
            <dict>
              <key>\${{ inputs.app_identifier }}</key>
              <string>$FEROME_PROFILE_UUID</string>
            </dict>
          </dict>
          </plist>
          EOF
          xcodebuild -exportArchive \\
            -archivePath ../../build/App.xcarchive \\
            -exportPath ../../build/export \\
            -exportOptionsPlist ../../ExportOptions.plist
          find ../../build/export -name "*.ipa" -maxdepth 1 -print -quit | xargs -I {} cp {} ../../app.ipa

      - name: Upload IPA to Ferome
        run: |
          curl -f -sS -X POST "\${{ inputs.upload_url }}" -F "ipa=@app.ipa"

${submitToAppStoreConnectSteps}

      - name: Upload IPA artifact
        uses: actions/upload-artifact@v4
        with:
          name: ios-build-\${{ inputs.build_id }}
          path: app.ipa

      - name: Notify Ferome success
        if: success()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"success","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Notify Ferome failure
        if: failure() || cancelled()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"failed","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}
`;

const mauiWorkflow = `name: Ferome MAUI iOS Build

"on":
  workflow_dispatch:
    inputs:
${commonInputs}

jobs:
  build:
    runs-on: macos-latest
    timeout-minutes: 60

    steps:
      - name: Notify Ferome started
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"started","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Download project
        run: |
          curl -L "\${{ inputs.project_url }}" -o project.zip
          unzip -q project.zip -d project

${loadEnvStep}

      - name: Detect MAUI project file and iOS target framework
        id: detect
        run: |
          CSPROJ=$(find project -maxdepth 2 -iname "*.csproj" -exec grep -liE "<UseMaui>[[:space:]]*true[[:space:]]*</UseMaui>" {} + | head -1)
          if [ -z "$CSPROJ" ]; then
            echo "Could not find a .csproj with <UseMaui>true</UseMaui> under project/ (checked root and one level down)."
            exit 1
          fi

          TFM=$(grep -oE 'net[0-9]+\\.[0-9]+-ios[0-9.]*' "$CSPROJ" | head -1)
          if [ -z "$TFM" ]; then
            echo "Could not find an iOS target framework (e.g. net8.0-ios) in $CSPROJ."
            exit 1
          fi

          DOTNET_MAJOR=$(echo "$TFM" | grep -oE '^net[0-9]+' | grep -oE '[0-9]+')

          echo "Found $CSPROJ targeting $TFM"
          echo "csproj=$CSPROJ" >> "$GITHUB_OUTPUT"
          echo "tfm=$TFM" >> "$GITHUB_OUTPUT"
          echo "dotnet_version=\${DOTNET_MAJOR}.0.x" >> "$GITHUB_OUTPUT"

      - name: Set build number
        run: |
          CSPROJ="\${{ steps.detect.outputs.csproj }}"
          sed -i '' -E "s/(<ApplicationVersion[^>]*>)[^<]+(<\\/ApplicationVersion>)/\\1\${{ inputs.build_number }}\\2/g" "$CSPROJ"

${nugetCacheStep()}

      - name: Set up .NET
        uses: actions/setup-dotnet@v4
        with:
          dotnet-version: \${{ steps.detect.outputs.dotnet_version }}

      - name: Install .NET MAUI workloads
        # MAUI's build system checks every TargetFrameworks entry declared in the
        # csproj -- not just the one we're publishing with -f -- so installing only
        # maui-ios still fails for typical multi-target apps (android;ios;maccatalyst).
        run: dotnet workload install maui

      - name: Write Apple API key
        run: |
          mkdir -p private_keys
          printf '%s' "$APPLE_API_KEY_CONTENT" > "private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8"
        env:
          APPLE_API_KEY_CONTENT: \${{ inputs.apple_api_key_content }}

${fetchAndInstallCredentialsStep}

      - name: Build and publish IPA
        run: |
          dotnet publish "\${{ steps.detect.outputs.csproj }}" \\
            -f "\${{ steps.detect.outputs.tfm }}" \\
            -c Release \\
            -p:RuntimeIdentifier=ios-arm64 \\
            -p:ArchiveOnBuild=true \\
            -p:CodesignKey="$FEROME_CODE_SIGN_IDENTITY" \\
            -p:CodesignProvision="$FEROME_PROFILE_UUID" \\
            -p:CodesignTeamId="$FEROME_TEAM_ID"

          IPA=$(find "$(dirname "\${{ steps.detect.outputs.csproj }}")/bin/Release/\${{ steps.detect.outputs.tfm }}" -name "*.ipa" -print -quit)
          if [ -z "$IPA" ]; then
            echo "Build succeeded but no .ipa was found under bin/Release/\${{ steps.detect.outputs.tfm }}/."
            exit 1
          fi
          cp "$IPA" app.ipa

      - name: Upload IPA to Ferome
        run: |
          curl -f -sS -X POST "\${{ inputs.upload_url }}" -F "ipa=@app.ipa"

${submitToAppStoreConnectSteps}

      - name: Upload IPA artifact
        uses: actions/upload-artifact@v4
        with:
          name: ios-build-\${{ inputs.build_id }}
          path: app.ipa

      - name: Notify Ferome success
        if: success()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"success","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Notify Ferome failure
        if: failure() || cancelled()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"failed","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}
`;

const kmpWorkflow = `name: Ferome Kotlin Multiplatform iOS Build

"on":
  workflow_dispatch:
    inputs:
${commonInputs}

jobs:
  build:
    runs-on: macos-latest
    timeout-minutes: 60

    steps:
      - name: Notify Ferome started
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"started","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Download project
        run: |
          curl -L "\${{ inputs.project_url }}" -o project.zip
          unzip -q project.zip -d project

${loadEnvStep}

${setBuildNumberStep("project/iosApp")}

      - name: Set up JDK
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "17"

${gradleCacheStep("project")}

      - name: Make Gradle wrapper executable
        working-directory: project
        run: chmod +x gradlew

      - name: Write Apple API key
        run: |
          mkdir -p private_keys
          printf '%s' "$APPLE_API_KEY_CONTENT" > "private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8"
        env:
          APPLE_API_KEY_CONTENT: \${{ inputs.apple_api_key_content }}

${fetchAndInstallCredentialsStep}

${spmCacheStep()}

      - name: Build archive
        working-directory: project/iosApp
        run: |
          SCHEME="\${{ inputs.scheme }}"
          if [ -z "$SCHEME" ]; then
            echo "Missing Xcode scheme input"
            exit 1
          fi
          WORKSPACE=$(find . -maxdepth 1 -name "*.xcworkspace" -print -quit)
          if [ -n "$WORKSPACE" ]; then
            PROJECT_FLAGS=(-workspace "$WORKSPACE")
          else
            XCODEPROJ=$(find . -maxdepth 1 -name "*.xcodeproj" -print -quit)
            if [ -z "$XCODEPROJ" ]; then
              echo "Could not find an .xcworkspace or .xcodeproj in iosApp/"
              exit 1
            fi
            PROJECT_FLAGS=(-project "$XCODEPROJ")
          fi
          # ENABLE_USER_SCRIPT_SANDBOXING=NO -- Xcode 15+'s script sandbox otherwise blocks
          # the Kotlin/Gradle framework-embed Run Script build phase from reading/writing
          # the files it needs.
          xcodebuild archive \\
            "\${PROJECT_FLAGS[@]}" \\
            -scheme "$SCHEME" \\
            -configuration Release \\
            -archivePath ../../build/App.xcarchive \\
            -clonedSourcePackagesDirPath ../../.spm-cache \\
            CODE_SIGN_STYLE=Manual \\
            CODE_SIGN_IDENTITY="$FEROME_CODE_SIGN_IDENTITY" \\
            DEVELOPMENT_TEAM="$FEROME_TEAM_ID" \\
            PROVISIONING_PROFILE="$FEROME_PROFILE_UUID" \\
            ENABLE_USER_SCRIPT_SANDBOXING=NO

      - name: Export IPA
        working-directory: project/iosApp
        run: |
          cat > ../../ExportOptions.plist <<EOF
          <?xml version="1.0" encoding="UTF-8"?>
          <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
          <plist version="1.0">
          <dict>
            <key>method</key>
            <string>app-store-connect</string>
            <key>signingStyle</key>
            <string>manual</string>
            <key>signingCertificate</key>
            <string>$FEROME_CODE_SIGN_IDENTITY</string>
            <key>provisioningProfiles</key>
            <dict>
              <key>\${{ inputs.app_identifier }}</key>
              <string>$FEROME_PROFILE_UUID</string>
            </dict>
          </dict>
          </plist>
          EOF
          xcodebuild -exportArchive \\
            -archivePath ../../build/App.xcarchive \\
            -exportPath ../../build/export \\
            -exportOptionsPlist ../../ExportOptions.plist
          find ../../build/export -name "*.ipa" -maxdepth 1 -print -quit | xargs -I {} cp {} ../../app.ipa

      - name: Upload IPA to Ferome
        run: |
          curl -f -sS -X POST "\${{ inputs.upload_url }}" -F "ipa=@app.ipa"

${submitToAppStoreConnectSteps}

      - name: Upload IPA artifact
        uses: actions/upload-artifact@v4
        with:
          name: ios-build-\${{ inputs.build_id }}
          path: app.ipa

      - name: Notify Ferome success
        if: success()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"success","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}

      - name: Notify Ferome failure
        if: failure() || cancelled()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"failed","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}
`;

// ---------------------------------------------------------------------------
// Android
//
// Every Android workflow runs on ubuntu-latest, which ships the Android SDK,
// NDK and licences preinstalled, and signs with the upload keystore Ferome
// keeps for the app's application ID (uploaded with `ferome keystore add`, or
// generated on the first build). The keystore is pulled from Ferome at build
// time, like the iOS credentials, rather than passed as a dispatch input.
// ---------------------------------------------------------------------------

const androidInputs = `      project_url:
        required: true
        type: string
      app_identifier:
        required: true
        type: string
      output_format:
        description: aab (Google Play) or apk (direct install)
        required: false
        type: string
        default: aab
      build_id:
        required: true
        type: string
      build_number:
        required: true
        type: string
      callback_url:
        required: true
        type: string
      upload_url:
        required: true
        type: string`;

function notifyStep(name: string, status: string, condition?: string): string {
  return `      - name: ${name}${condition ? `
        if: ${condition}` : ""}
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"build_id":"%s","status":"${status}","run_id":"%s"}' "$BUILD_ID" "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
          BUILD_ID: \${{ inputs.build_id }}`;
}

// Fails fast on anything but aab/apk, since the value ends up in file names
// and Gradle task names below.
const androidStartSteps = `${notifyStep("Notify Ferome started", "started")}

      - name: Check output format
        run: |
          case "$OUTPUT_FORMAT" in
            aab|apk) ;;
            *) echo "output_format must be aab or apk, got: $OUTPUT_FORMAT"; exit 1 ;;
          esac
        env:
          OUTPUT_FORMAT: \${{ inputs.output_format }}

      - name: Download project
        run: |
          curl -L "\${{ inputs.project_url }}" -o project.zip
          unzip -q project.zip -d project

${loadEnvStep}`;

const setUpJavaStep = `      - name: Set up JDK
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "17"`;

// Writes the keystore to the runner's temp dir and exports its path, alias and
// passwords (masked) as FEROME_* env vars for the steps after it.
const fetchAndroidCredentialsStep = `      - name: Fetch Android signing credentials
        run: |
          UPLOAD_URL="\${{ inputs.upload_url }}"
          BASE_URL=$(echo "$UPLOAD_URL" | sed -E 's#(https?://[^/]+).*#\\1#')
          CREDENTIALS="$RUNNER_TEMP/android_credentials.json"
          curl -f -sS "$BASE_URL/webhook/android-credentials?buildId=\${{ inputs.build_id }}" -o "$CREDENTIALS"

          STORE_PASSWORD=$(jq -r .storePassword "$CREDENTIALS")
          KEY_PASSWORD=$(jq -r .keyPassword "$CREDENTIALS")
          echo "::add-mask::$STORE_PASSWORD"
          echo "::add-mask::$KEY_PASSWORD"

          KEYSTORE_PATH="$RUNNER_TEMP/ferome-upload.keystore"
          jq -r .keystoreBase64 "$CREDENTIALS" | base64 --decode > "$KEYSTORE_PATH"
          KEY_ALIAS=$(jq -r .keyAlias "$CREDENTIALS")
          rm "$CREDENTIALS"

          {
            echo "FEROME_KEYSTORE_PATH=$KEYSTORE_PATH"
            echo "FEROME_KEYSTORE_PASSWORD=$STORE_PASSWORD"
            echo "FEROME_KEY_ALIAS=$KEY_ALIAS"
            echo "FEROME_KEY_PASSWORD=$KEY_PASSWORD"
          } >> "$GITHUB_ENV"`;

// The Android Gradle Plugin's injected signing properties (what Android Studio's
// "Generate Signed Bundle" uses) take precedence over the project's own release
// signingConfig, so the build signs with the Ferome keystore whatever
// build.gradle says, including Flutter's default of signing release with the
// debug key. They go in the Gradle user home so they reach every Gradle build
// on the runner, including the one flutter build starts itself.
const configureGradleSigningStep = `      - name: Configure Gradle signing
        run: |
          # gradle.properties is a Java properties file: backslashes need escaping.
          escape() { printf '%s' "$1" | sed 's/\\\\/\\\\\\\\/g'; }
          mkdir -p ~/.gradle
          {
            echo ""
            echo "android.injected.signing.store.file=$(escape "$FEROME_KEYSTORE_PATH")"
            echo "android.injected.signing.store.password=$(escape "$FEROME_KEYSTORE_PASSWORD")"
            echo "android.injected.signing.key.alias=$(escape "$FEROME_KEY_ALIAS")"
            echo "android.injected.signing.key.password=$(escape "$FEROME_KEY_PASSWORD")"
          } >> ~/.gradle/gradle.properties`;

// Rewrites a literal versionCode in the app module's Gradle file(s) found under
// searchDir. A versionCode computed in code (e.g. read from a version catalog)
// is left alone with a warning rather than failing the build.
function setGradleVersionCodeStep(searchDir: string, maxDepth: number): string {
  return `      - name: Set versionCode
        working-directory: ${searchDir}
        run: |
          UPDATED=0
          while IFS= read -r file; do
            if grep -qE '^[[:space:]]*versionCode[[:space:]]*=?[[:space:]]*[0-9]+' "$file"; then
              sed -i -E 's/^([[:space:]]*versionCode[[:space:]]*=?[[:space:]]*)[0-9]+/\\1'"$BUILD_NUMBER"'/' "$file"
              echo "Set versionCode $BUILD_NUMBER in $file"
              UPDATED=1
            fi
          done < <(find . -maxdepth ${maxDepth} \\( -name build.gradle -o -name build.gradle.kts \\) -not -path "*/build/*" -not -path "*/node_modules/*" -not -path "./iosApp/*")
          if [ "$UPDATED" = 0 ]; then
            echo "::warning::No literal versionCode found in the app's build.gradle(.kts), so the build keeps the project's own. Google Play rejects an upload whose versionCode isn't higher than the last one."
          fi
        env:
          BUILD_NUMBER: \${{ inputs.build_number }}`;
}

// Runs bundleRelease (aab) or assembleRelease (apk) with the project's own
// Gradle wrapper, then copies the signed release output to app.<format>.
function gradleBuildSteps(workingDirectory: string): string {
  return `      - name: Build \${{ inputs.output_format }}
        working-directory: ${workingDirectory}
        run: |
          chmod +x gradlew
          if [ "$OUTPUT_FORMAT" = "apk" ]; then TASK=assembleRelease; else TASK=bundleRelease; fi
          ./gradlew "$TASK" --no-daemon --stacktrace
        env:
          OUTPUT_FORMAT: \${{ inputs.output_format }}

      - name: Collect \${{ inputs.output_format }}
        working-directory: ${workingDirectory}
        run: |
          if [ "$OUTPUT_FORMAT" = "apk" ]; then
            OUTPUTS=$(find . -path "*/build/outputs/apk/*" -name "*.apk" -not -name "*-unsigned.apk" -not -path "*/debug/*" | sort)
          else
            OUTPUTS=$(find . -path "*/build/outputs/bundle/*" -name "*.aab" -not -path "*/debug/*" | sort)
          fi
          if [ -z "$OUTPUTS" ]; then
            echo "The build finished but no release .$OUTPUT_FORMAT was found under build/outputs/."
            exit 1
          fi
          if [ "$(echo "$OUTPUTS" | wc -l)" -gt 1 ]; then
            echo "::warning::Found more than one release .$OUTPUT_FORMAT (product flavors or several app modules); using the first:"
            echo "$OUTPUTS"
          fi
          OUTPUT=$(echo "$OUTPUTS" | head -1)
          echo "Using $OUTPUT"
          cp "$OUTPUT" "$GITHUB_WORKSPACE/app.$OUTPUT_FORMAT"
        env:
          OUTPUT_FORMAT: \${{ inputs.output_format }}`;
}

const androidFinishSteps = `      - name: Upload build to Ferome
        run: |
          curl -f -sS -X POST "\${{ inputs.upload_url }}" -F "artifact=@app.\${{ inputs.output_format }}"

      - name: Upload build artifact
        uses: actions/upload-artifact@v4
        with:
          name: android-build-\${{ inputs.build_id }}
          path: app.\${{ inputs.output_format }}

${notifyStep("Notify Ferome success", "success", "success()")}

${notifyStep("Notify Ferome failure", "failed", "failure() || cancelled()")}`;

function androidWorkflow(name: string, timeoutMinutes: number, steps: string): string {
  return `name: Ferome ${name} Android Build

"on":
  workflow_dispatch:
    inputs:
${androidInputs}

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: ${timeoutMinutes}

    steps:
${androidStartSteps}

${steps}

${androidFinishSteps}
`;
}

// Native Android and Kotlin Multiplatform: a Gradle root with the app module
// one level down (app/, composeApp/, androidApp/ ...).
function gradleAndroidWorkflow(name: string): string {
  return androidWorkflow(name, 45, `${setGradleVersionCodeStep("project", 2)}

${setUpJavaStep}

${gradleCacheStep("project")}

${fetchAndroidCredentialsStep}

${configureGradleSigningStep}

${gradleBuildSteps("project")}`);
}

const reactNativeAndroidWorkflow = androidWorkflow("React Native", 45, `${setGradleVersionCodeStep("project/android/app", 1)}

      - name: Set up Node
        uses: actions/setup-node@v4
        with:
          node-version: "20"

${nodeModulesCacheStep("project")}

      - name: Install dependencies
        working-directory: project
        run: npm ci || npm install

${setUpJavaStep}

${gradleCacheStep("project/android")}

${fetchAndroidCredentialsStep}

${configureGradleSigningStep}

${gradleBuildSteps("project/android")}`);

const flutterAndroidWorkflow = androidWorkflow("Flutter", 45, `${setUpJavaStep}

${setUpFlutterSteps}

${flutterPubCacheStep("project")}

${gradleCacheStep("project/android")}

      - name: Install Flutter dependencies
        working-directory: project
        run: flutter pub get

${fetchAndroidCredentialsStep}

${configureGradleSigningStep}

      - name: Build \${{ inputs.output_format }}
        working-directory: project
        run: |
          # --build-number becomes the versionCode (it overrides pubspec.yaml's +N).
          if [ "$OUTPUT_FORMAT" = "apk" ]; then
            flutter build apk --release --build-number="$BUILD_NUMBER"
            OUTPUT=build/app/outputs/flutter-apk/app-release.apk
          else
            flutter build appbundle --release --build-number="$BUILD_NUMBER"
            OUTPUT=build/app/outputs/bundle/release/app-release.aab
          fi
          if [ ! -f "$OUTPUT" ]; then
            echo "The build finished but $OUTPUT was not found."
            exit 1
          fi
          cp "$OUTPUT" "$GITHUB_WORKSPACE/app.$OUTPUT_FORMAT"
        env:
          OUTPUT_FORMAT: \${{ inputs.output_format }}
          BUILD_NUMBER: \${{ inputs.build_number }}`);

const expoAndroidWorkflow = androidWorkflow("Expo", 45, `      - name: Set versionCode and package
        working-directory: project
        run: |
          node -e '
            const fs = require("fs");
            const path = "app.json";
            const json = JSON.parse(fs.readFileSync(path, "utf8"));
            json.expo ||= {};
            json.expo.android ||= {};
            json.expo.android.versionCode = Number(process.env.BUILD_NUMBER);
            // eas build stops to ask for a package name when there is none.
            json.expo.android.package ||= process.env.APP_IDENTIFIER;
            fs.writeFileSync(path, JSON.stringify(json, null, 2));
          '
        env:
          BUILD_NUMBER: \${{ inputs.build_number }}
          APP_IDENTIFIER: \${{ inputs.app_identifier }}

      - name: Set up Node
        uses: actions/setup-node@v4
        with:
          node-version: "20"

${nodeModulesCacheStep("project")}

      - name: Install dependencies
        working-directory: project
        run: npm ci || npm install

      - name: Install Expo tooling
        run: npm install -g eas-cli

${configureUpdatesStep("android")}

${setUpJavaStep}

      - name: Check Expo token
        env:
          EXPO_TOKEN: \${{ secrets.EXPO_TOKEN }}
        run: |
          if [ -z "$EXPO_TOKEN" ]; then
            echo "Missing EXPO_TOKEN GitHub secret. Create an Expo access token at https://expo.dev/accounts/[account]/settings/access-tokens and add it to this repo under Settings > Secrets and variables > Actions."
            exit 1
          fi

      - name: Configure EAS project
        working-directory: project
        env:
          EXPO_TOKEN: \${{ secrets.EXPO_TOKEN }}
        run: |
          if node -e "process.exit(require('./app.json').expo?.extra?.eas?.projectId ? 0 : 1)" 2>/dev/null; then
            echo "EAS project already configured (app.json has expo.extra.eas.projectId)."
          else
            echo "No EAS project linked yet — running 'eas init' to create one under this Expo account."
            eas init --non-interactive --force
          fi

${fetchAndroidCredentialsStep}

      - name: Write EAS local credentials
        working-directory: project
        env:
          OUTPUT_FORMAT: \${{ inputs.output_format }}
        run: |
          mkdir -p android/certs
          cp "$FEROME_KEYSTORE_PATH" android/certs/upload.keystore
          node -e '
            const fs = require("fs");
            fs.writeFileSync("credentials.json", JSON.stringify({
              android: {
                keystore: {
                  keystorePath: "android/certs/upload.keystore",
                  keystorePassword: process.env.FEROME_KEYSTORE_PASSWORD,
                  keyAlias: process.env.FEROME_KEY_ALIAS,
                  keyPassword: process.env.FEROME_KEY_PASSWORD,
                },
              },
            }, null, 2));

            const path = "eas.json";
            const easJson = fs.existsSync(path)
              ? JSON.parse(fs.readFileSync(path, "utf8"))
              : { build: { production: {} } };
${selectEasProfileJs}
            easJson.build ||= {};
            const easBuild = selectEasProfile(easJson);
            easBuild.android = {
              ...(easBuild.android || {}),
              credentialsSource: "local",
              buildType: process.env.OUTPUT_FORMAT === "apk" ? "apk" : "app-bundle",
            };
            fs.writeFileSync(path, JSON.stringify(easJson, null, 2));
          '

      - name: Initialize git repository for EAS
        working-directory: project
        run: |
          git init
          git config user.name "Ferome"
          git config user.email "builds@ferome.local"
          git add -A -- ':!node_modules' ':!.expo' ':!dist' ':!build'
          # .env is usually gitignored, but the EAS build only sees what's committed here.
          if [ -f .env ]; then git add -f .env; fi
          if [ -f ferome-updates-certificate.pem ]; then git add -f ferome-updates-certificate.pem; fi
          git commit -m "Ferome build snapshot" --allow-empty

      - name: Build \${{ inputs.output_format }}
        working-directory: project
        env:
          EXPO_TOKEN: \${{ secrets.EXPO_TOKEN }}
        run: |
          eas build --platform android --profile "$FEROME_EAS_PROFILE" --local --non-interactive --output "../app.\${{ inputs.output_format }}"`);

// ---------------------------------------------------------------------------
// Over-the-air updates (Expo)
// ---------------------------------------------------------------------------

const uploadExportScript = String.raw`// Uploads an expo export directory to Ferome in one multipart request: every
// file as its own part named by its path under the directory, plus the runtime
// versions and the public Expo config. Uses only Node 18+ built-ins.
import fs from "node:fs";
import path from "node:path";

const [dir, url] = process.argv.slice(2);
const form = new FormData();
let count = 0;

function walk(current) {
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const full = path.join(current, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile()) {
      const rel = path.relative(dir, full).split(path.sep).join("/");
      form.append(rel, new Blob([fs.readFileSync(full)]), path.basename(full));
      count++;
    }
  }
}
walk(dir);

for (const [field, envName] of [
  ["runtime_version_ios", "RUNTIME_VERSION_IOS"],
  ["runtime_version_android", "RUNTIME_VERSION_ANDROID"],
]) {
  if (process.env[envName]) form.append(field, process.env[envName]);
}
if (process.env.EXPO_CONFIG_FILE && fs.existsSync(process.env.EXPO_CONFIG_FILE)) {
  form.append("expo_config", fs.readFileSync(process.env.EXPO_CONFIG_FILE, "utf8"));
}

const res = await fetch(url, { method: "POST", body: form });
const text = await res.text();
if (!res.ok) {
  console.error("Ferome rejected the update (" + res.status + "): " + text);
  process.exit(1);
}
console.log("Uploaded " + count + " files.");
console.log(text);`;

// The runtime version expo-updates will report for a platform: what
// runtimeversion:resolve says (the same resolver native builds use), or for
// expo-updates versions without it, a plain string or the appVersion policy.
const resolveRuntimeVersionsScript = String.raw`resolve_runtime_version() {
  local platform="$1" out rv
  out=$(npx expo-updates runtimeversion:resolve --platform "$platform" 2>/dev/null | tail -n 1) || out=""
  rv=$(node -e 'try { const o = JSON.parse(process.argv[1]); if (typeof o.runtimeVersion === "string") console.log(o.runtimeVersion); } catch {}' "$out")
  if [ -z "$rv" ]; then
    rv=$(node -e '
      const c = JSON.parse(require("fs").readFileSync(process.env.RUNNER_TEMP + "/expo_config.json", "utf8"));
      const rv = (c[process.argv[1]] || {}).runtimeVersion || c.runtimeVersion;
      if (typeof rv === "string") console.log(rv);
      else if (rv && rv.policy === "appVersion" && c.version) console.log(c.version);
    ' "$platform")
  fi
  if [ -z "$rv" ]; then
    echo "Couldn't work out the $platform runtime version. Set expo.runtimeVersion in app.json, or update expo-updates." >&2
    return 1
  fi
  echo "$rv"
}`;

export const expoUpdateWorkflow = `name: Ferome Expo Update

"on":
  workflow_dispatch:
    inputs:
      project_url:
        required: true
        type: string
      update_ids:
        required: true
        type: string
      platform:
        description: all, ios or android
        required: false
        type: string
        default: all
      callback_url:
        required: true
        type: string
      upload_url:
        required: true
        type: string
      env_url:
        required: true
        type: string

jobs:
  update:
    runs-on: ubuntu-latest
    timeout-minutes: 30

    steps:
      - name: Notify Ferome started
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"status":"started","run_id":"%s"}' "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}

      - name: Check platform
        run: |
          case "$PLATFORM" in
            all|ios|android) ;;
            *) echo "platform must be all, ios or android, got: $PLATFORM"; exit 1 ;;
          esac
        env:
          PLATFORM: \${{ inputs.platform }}

      - name: Download project
        run: |
          curl -L "\${{ inputs.project_url }}" -o project.zip
          unzip -q project.zip -d project

      - name: Load Ferome environment variables
        run: |
          curl -f -sS "\${{ inputs.env_url }}" -o "$RUNNER_TEMP/ferome_env.json"
          node <<'FEROME_JS'
${loadEnvScript.split("\n").map((line) => (line ? `          ${line}` : "")).join("\n")}
          FEROME_JS

      - name: Set up Node
        uses: actions/setup-node@v4
        with:
          node-version: "20"

${nodeModulesCacheStep("project")}

      - name: Install dependencies
        working-directory: project
        run: npm ci || npm install

      - name: Check expo-updates
        working-directory: project
        run: |
          if [ ! -f node_modules/expo-updates/package.json ]; then
            echo "expo-updates isn't installed. Run npx expo install expo-updates, then make a new build with ferome build: only builds made with it can receive updates."
            exit 1
          fi
          node -e '
            const fs = require("fs");
            const json = JSON.parse(fs.readFileSync("app.json", "utf8"));
            json.expo ||= {};
            ${ensureRuntimeVersionJs}
            fs.writeFileSync("app.json", JSON.stringify(json, null, 2));
          '

      - name: Export update
        working-directory: project
        run: |
          if [ "$PLATFORM" = "all" ]; then PLATFORMS="ios android"; else PLATFORMS="$PLATFORM"; fi
          ARGS=""
          for P in $PLATFORMS; do ARGS="$ARGS --platform $P"; done
          npx expo export $ARGS --output-dir dist
          npx expo config --json --type public > "$RUNNER_TEMP/expo_config.json"
        env:
          PLATFORM: \${{ inputs.platform }}

      - name: Resolve runtime versions
        working-directory: project
        run: |
${resolveRuntimeVersionsScript.split("\n").map((line) => (line ? `          ${line}` : "")).join("\n")}
          for P in $(node -e 'console.log(Object.keys(require("./dist/metadata.json").fileMetadata).join(" "))'); do
            RV=$(resolve_runtime_version "$P")
            echo "$P runtime version: $RV"
            echo "RUNTIME_VERSION_$(echo "$P" | tr a-z A-Z)=$RV" >> "$GITHUB_ENV"
          done

      - name: Publish update to Ferome
        working-directory: project
        run: |
          cat > "$RUNNER_TEMP/ferome_upload.mjs" <<'FEROME_JS'
${uploadExportScript.split("\n").map((line) => (line ? `          ${line}` : "")).join("\n")}
          FEROME_JS
          node "$RUNNER_TEMP/ferome_upload.mjs" dist "\${{ inputs.upload_url }}"
        env:
          EXPO_CONFIG_FILE: \${{ runner.temp }}/expo_config.json

      - name: Notify Ferome failure
        if: failure() || cancelled()
        run: |
          curl -sS -X POST "$CALLBACK_URL" \\
            -H "Content-Type: application/json" \\
            -d "$(printf '{"status":"failed","run_id":"%s"}' "$GITHUB_RUN_ID")"
        env:
          CALLBACK_URL: \${{ inputs.callback_url }}
`;

const mauiAndroidWorkflow = androidWorkflow("MAUI", 60, `      - name: Detect MAUI project file and Android target framework
        id: detect
        run: |
          CSPROJ=$(find project -maxdepth 2 -iname "*.csproj" -exec grep -liE "<UseMaui>[[:space:]]*true[[:space:]]*</UseMaui>" {} + | head -1)
          if [ -z "$CSPROJ" ]; then
            echo "Could not find a .csproj with <UseMaui>true</UseMaui> under project/ (checked root and one level down)."
            exit 1
          fi

          TFM=$(grep -oE 'net[0-9]+\\.[0-9]+-android[0-9.]*' "$CSPROJ" | head -1)
          if [ -z "$TFM" ]; then
            echo "Could not find an Android target framework (e.g. net8.0-android) in $CSPROJ."
            exit 1
          fi

          DOTNET_MAJOR=$(echo "$TFM" | grep -oE '^net[0-9]+' | grep -oE '[0-9]+')

          echo "Found $CSPROJ targeting $TFM"
          echo "csproj=$CSPROJ" >> "$GITHUB_OUTPUT"
          echo "tfm=$TFM" >> "$GITHUB_OUTPUT"
          echo "dotnet_version=$DOTNET_MAJOR.0.x" >> "$GITHUB_OUTPUT"

${nugetCacheStep()}

${setUpJavaStep}

      - name: Set up .NET
        uses: actions/setup-dotnet@v4
        with:
          dotnet-version: \${{ steps.detect.outputs.dotnet_version }}

      - name: Install .NET MAUI Android workload
        # Only the Android workload installs on Linux. The publish below narrows
        # TargetFrameworks to the Android one, so the csproj's iOS/Mac Catalyst
        # targets don't make the build ask for workloads it can't have here.
        run: dotnet workload install maui-android

${fetchAndroidCredentialsStep}

      - name: Build and publish \${{ inputs.output_format }}
        env:
          CSPROJ: \${{ steps.detect.outputs.csproj }}
          TFM: \${{ steps.detect.outputs.tfm }}
          OUTPUT_FORMAT: \${{ inputs.output_format }}
          BUILD_NUMBER: \${{ inputs.build_number }}
        run: |
          # ApplicationVersion is the Android versionCode. The env: prefix makes
          # the signer read the passwords from the environment rather than the
          # command line.
          dotnet publish "$CSPROJ" \\
            -f "$TFM" \\
            -c Release \\
            -p:TargetFrameworks="$TFM" \\
            -p:ApplicationVersion="$BUILD_NUMBER" \\
            -p:AndroidPackageFormat="$OUTPUT_FORMAT" \\
            -p:AndroidPackageFormats="$OUTPUT_FORMAT" \\
            -p:AndroidSdkDirectory="$ANDROID_HOME" \\
            -p:JavaSdkDirectory="$JAVA_HOME" \\
            -p:AndroidKeyStore=true \\
            -p:AndroidSigningKeyStore="$FEROME_KEYSTORE_PATH" \\
            -p:AndroidSigningKeyAlias="$FEROME_KEY_ALIAS" \\
            -p:AndroidSigningKeyPass=env:FEROME_KEY_PASSWORD \\
            -p:AndroidSigningStorePass=env:FEROME_KEYSTORE_PASSWORD

          OUTPUT=$(find "$(dirname "$CSPROJ")/bin/Release/$TFM" -name "*-Signed.$OUTPUT_FORMAT" -print -quit)
          if [ -z "$OUTPUT" ]; then
            echo "Build succeeded but no signed .$OUTPUT_FORMAT was found under bin/Release/$TFM/."
            exit 1
          fi
          cp "$OUTPUT" "$GITHUB_WORKSPACE/app.$OUTPUT_FORMAT"`);
