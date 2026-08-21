import chalk from "chalk";
import fs from "fs";
import path from "path";
import { detectProjectType, findGitRoot, ProjectType, readProjectConfig } from "../project.js";
import { renderCommonInputs, WORKFLOW_FILES } from "../workflow-inputs.js";

interface WorkflowOptions {
  force?: boolean;
  type?: ProjectType;
}

export function workflowCommand(opts: WorkflowOptions): void {
  const cwd = process.cwd();
  const type = resolveProjectType(cwd, opts.type);

  if (type === "UNKNOWN") {
    console.error(chalk.red("Could not detect project type. Run this from an Expo, Flutter, React Native, .NET MAUI, Kotlin Multiplatform, or Xcode project, or pass --type EXPO/FLUTTER/REACT_NATIVE/MAUI/KMP/XCODE."));
    process.exit(1);
  }

  const gitRoot = findGitRoot(cwd);
  const workflowRoot = gitRoot ?? cwd;
  const workflowsDir = path.join(workflowRoot, ".github", "workflows");
  const filename = WORKFLOW_FILES[type];
  const workflowPath = path.join(workflowsDir, filename);

  if (fs.existsSync(workflowPath) && !opts.force) {
    console.error(chalk.red(`Workflow already exists: ${path.relative(cwd, workflowPath)}`));
    console.log(chalk.dim("Run with --force to overwrite it."));
    process.exit(1);
  }

  fs.mkdirSync(workflowsDir, { recursive: true });
  fs.writeFileSync(workflowPath, workflowTemplate(type), "utf8");

  console.log(chalk.green(`Created ${path.relative(cwd, workflowPath)}`));
  if (gitRoot && path.resolve(gitRoot) !== path.resolve(cwd)) {
    console.log(chalk.dim("GitHub only loads workflows from the repository root, so this file was written there rather than in the current directory."));
  } else if (!gitRoot) {
    console.log(chalk.yellow("No git repository found. GitHub Actions only loads `.github/workflows` from the repo root — commit this file there before building."));
  }
  if (type === "EXPO") {
    printExpoTokenSetup(cwd);
  }
  console.log(chalk.dim("Commit and push this workflow file before running ferome build."));
}

function resolveProjectType(dir: string, optionType?: ProjectType): ProjectType {
  if (optionType && optionType !== "UNKNOWN") return optionType;
  return detectProjectType(dir);
}

export function workflowTemplate(type: Exclude<ProjectType, "UNKNOWN">): string {
  if (type === "EXPO") return expoWorkflow;
  if (type === "FLUTTER") return flutterWorkflow;
  if (type === "REACT_NATIVE") return reactNativeWorkflow;
  if (type === "MAUI") return mauiWorkflow;
  if (type === "KMP") return kmpWorkflow;
  return xcodeWorkflow;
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

const commonInputs = renderCommonInputs();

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
          PROFILE_NAME=$(security cms -D -i /tmp/ios_certs/profile.mobileprovision | plutil -extract Name raw -o - - || true)
          if [ -z "$PROFILE_NAME" ]; then
            PROFILE_NAME="$PROFILE_UUID"
          fi
          cp /tmp/ios_certs/profile.mobileprovision "$HOME/Library/MobileDevice/Provisioning Profiles/\${PROFILE_UUID}.mobileprovision"

          # Force manual signing downstream instead of relying on xcodebuild's automatic
          # signing manager -- that still requires a registered Xcode "account" even with
          # -authenticationKeyPath supplied, which a Keychain import alone doesn't satisfy.
          TEAM_ID=$(security cms -D -i /tmp/ios_certs/profile.mobileprovision | plutil -extract TeamIdentifier.0 raw -o - -)
          CODE_SIGN_IDENTITY=$(security find-identity -v -p codesigning build.keychain | sed -n 's/.*"\\(.*\\)".*/\\1/p' | head -1)

          echo "FEROME_TEAM_ID=\${TEAM_ID}" >> "$GITHUB_ENV"
          echo "FEROME_CODE_SIGN_IDENTITY=\${CODE_SIGN_IDENTITY}" >> "$GITHUB_ENV"
          echo "FEROME_PROFILE_UUID=\${PROFILE_UUID}" >> "$GITHUB_ENV"
          echo "FEROME_PROFILE_NAME=\${PROFILE_NAME}" >> "$GITHUB_ENV"`;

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

// Command-line PROVISIONING_PROFILE is inherited by every target, including
// CocoaPods frameworks that cannot take an app profile. Archive unsigned, then
// apply the distribution cert + profile only at export, keyed by bundle id.
function exportIpaScript(): string {
  return `          cat > "$GITHUB_WORKSPACE/ExportOptions.plist" <<EOF
          <?xml version="1.0" encoding="UTF-8"?>
          <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
          <plist version="1.0">
          <dict>
            <key>method</key>
            <string>app-store-connect</string>
            <key>teamID</key>
            <string>$FEROME_TEAM_ID</string>
            <key>signingStyle</key>
            <string>manual</string>
            <key>signingCertificate</key>
            <string>iPhone Distribution</string>
            <key>provisioningProfiles</key>
            <dict>
              <key>\${{ inputs.app_identifier }}</key>
              <string>$FEROME_PROFILE_NAME</string>
            </dict>
          </dict>
          </plist>
          EOF
          xcodebuild -exportArchive \\
            -archivePath "$GITHUB_WORKSPACE/build/App.xcarchive" \\
            -exportPath "$GITHUB_WORKSPACE/build/export" \\
            -exportOptionsPlist "$GITHUB_WORKSPACE/ExportOptions.plist"
          find "$GITHUB_WORKSPACE/build/export" -name "*.ipa" -maxdepth 1 -print -quit | xargs -I {} cp {} "$GITHUB_WORKSPACE/app.ipa"`;
}

function disablePodsSigningStep(workingDirectoryExpr: string): string {
  return `      - name: Disable code signing on CocoaPods targets
        working-directory: ${workingDirectoryExpr}
        run: |
          if [ ! -f Pods/Pods.xcodeproj/project.pbxproj ]; then
            echo "No Pods project — skipping."
            exit 0
          fi
          ruby <<'RUBY'
          require "xcodeproj"
          project = Xcodeproj::Project.open("Pods/Pods.xcodeproj")
          project.targets.each do |target|
            target.build_configurations.each do |config|
              config.build_settings["CODE_SIGNING_ALLOWED"] = "NO"
              config.build_settings["CODE_SIGNING_REQUIRED"] = "NO"
              config.build_settings["CODE_SIGN_IDENTITY"] = ""
              config.build_settings["EXPANDED_CODE_SIGN_IDENTITY"] = ""
              config.build_settings["PROVISIONING_PROFILE"] = ""
              config.build_settings["PROVISIONING_PROFILE_SPECIFIER"] = ""
            end
          end
          project.save
          RUBY`;
}

const resolveAppDirStep = `      - name: Resolve app directory
        id: appdir
        run: |
          if [ -f project/FEROME_APP_DIR ]; then
            REL=$(tr -d '\\r\\n' < project/FEROME_APP_DIR)
            DIR="project/\${REL}"
          else
            DIR="project"
          fi
          echo "dir=\${DIR}" >> "$GITHUB_OUTPUT"
          echo "Using app directory: \${DIR}"`;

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

      - name: Set up Node
        uses: actions/setup-node@v4
        with:
          node-version: "20"

      - name: Install dependencies
        working-directory: project
        run: npm ci || npm install

      - name: Install Expo tooling
        run: npm install -g eas-cli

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
            easJson.build.production ||= {};
            easJson.build.production.ios = { ...(easJson.build.production.ios || {}), credentialsSource: "local" };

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
          git commit -m "Ferome build snapshot" --allow-empty

      - name: Build iOS app
        working-directory: project
        env:
          EXPO_TOKEN: \${{ secrets.EXPO_TOKEN }}
          ASC_API_KEY_ID: \${{ inputs.apple_api_key_id }}
          ASC_API_KEY_ISSUER_ID: \${{ inputs.apple_issuer_id }}
          ASC_API_KEY_PATH: ../private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8
        run: |
          eas build --platform ios --local --non-interactive --output ../app.ipa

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

      - name: Write Apple API key
        run: |
          mkdir -p private_keys
          printf '%s' "$APPLE_API_KEY_CONTENT" > "private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8"
        env:
          APPLE_API_KEY_CONTENT: \${{ inputs.apple_api_key_content }}

${fetchAndInstallCredentialsStep}

      - name: Build archive
        working-directory: project
        run: |
          SCHEME="\${{ inputs.scheme }}"
          if [ -z "$SCHEME" ]; then
            echo "Missing Xcode scheme input"
            exit 1
          fi
          BUILD_NUMBER="\${{ inputs.build_number }}"
          if [ -z "$BUILD_NUMBER" ]; then BUILD_NUMBER=1; fi
          # Archive unsigned. Passing PROVISIONING_PROFILE on this command line
          # stamps every target — including frameworks that cannot take an app profile.
          # Signing is applied only at export, for the app bundle id.
          xcodebuild archive \\
            -scheme "$SCHEME" \\
            -configuration Release \\
            -destination generic/platform=iOS \\
            -archivePath "$GITHUB_WORKSPACE/build/App.xcarchive" \\
            CODE_SIGNING_ALLOWED=NO \\
            CURRENT_PROJECT_VERSION="$BUILD_NUMBER"

      - name: Export IPA
        working-directory: project
        run: |
${exportIpaScript()}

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

${resolveAppDirStep}

      - name: Set up Flutter
        uses: subosito/flutter-action@v2
        with:
          channel: stable

      - name: Disable Swift Package Manager
        run: flutter config --no-enable-swift-package-manager

      - name: Install Flutter dependencies
        working-directory: \${{ steps.appdir.outputs.dir }}
        run: flutter pub get

      - name: Generate iOS build configuration
        working-directory: \${{ steps.appdir.outputs.dir }}
        run: |
          SCHEME="\${{ inputs.scheme }}"
          if [ -z "$SCHEME" ]; then
            SCHEME="Runner"
          fi
          BUILD_NUMBER="\${{ inputs.build_number }}"
          if [ -z "$BUILD_NUMBER" ]; then BUILD_NUMBER=1; fi
          CONFIG_ARGS=(--config-only --release --no-codesign --build-number "$BUILD_NUMBER")
          if [ "$SCHEME" != "Runner" ]; then
            CONFIG_ARGS+=(--flavor "$SCHEME")
            if [ -f "lib/main_\${SCHEME}.dart" ]; then
              CONFIG_ARGS+=(-t "lib/main_\${SCHEME}.dart")
            fi
          fi
          flutter build ios "\${CONFIG_ARGS[@]}"

      - name: Install CocoaPods dependencies
        working-directory: \${{ steps.appdir.outputs.dir }}/ios
        run: |
          if [ -f Podfile ]; then
            pod install --repo-update
          else
            echo "No Podfile found (no native plugin dependencies) — skipping pod install."
          fi

${disablePodsSigningStep("${{ steps.appdir.outputs.dir }}/ios")}

      - name: Write Apple API key
        run: |
          mkdir -p private_keys
          printf '%s' "$APPLE_API_KEY_CONTENT" > "private_keys/AuthKey_\${{ inputs.apple_api_key_id }}.p8"
        env:
          APPLE_API_KEY_CONTENT: \${{ inputs.apple_api_key_content }}

${fetchAndInstallCredentialsStep}

      - name: Build archive
        working-directory: \${{ steps.appdir.outputs.dir }}/ios
        run: |
          SCHEME="\${{ inputs.scheme }}"
          if [ -z "$SCHEME" ]; then
            SCHEME="Runner"
          fi
          BUILD_NUMBER="\${{ inputs.build_number }}"
          if [ -z "$BUILD_NUMBER" ]; then BUILD_NUMBER=1; fi
          CONFIGURATION="Release"
          if [ "$SCHEME" != "Runner" ]; then
            FLAVOR_CONFIG="Release-$SCHEME"
            if xcodebuild -workspace Runner.xcworkspace -list 2>/dev/null | grep -Fq "$FLAVOR_CONFIG"; then
              CONFIGURATION="$FLAVOR_CONFIG"
            fi
          fi
          # Archive unsigned. Do not pass PROVISIONING_PROFILE here — xcodebuild
          # would inherit it onto every CocoaPods framework target.
          xcodebuild archive \\
            -workspace Runner.xcworkspace \\
            -scheme "$SCHEME" \\
            -configuration "$CONFIGURATION" \\
            -destination generic/platform=iOS \\
            -archivePath "$GITHUB_WORKSPACE/build/App.xcarchive" \\
            CODE_SIGNING_ALLOWED=NO \\
            CURRENT_PROJECT_VERSION="$BUILD_NUMBER" \\
            FLUTTER_BUILD_NUMBER="$BUILD_NUMBER"

      - name: Export IPA
        working-directory: \${{ steps.appdir.outputs.dir }}/ios
        run: |
${exportIpaScript()}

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

      - name: Set up Node
        uses: actions/setup-node@v4
        with:
          node-version: "20"

      - name: Install dependencies
        working-directory: project
        run: npm ci || npm install

      - name: Install CocoaPods dependencies
        working-directory: project/ios
        run: pod install --repo-update

${disablePodsSigningStep("project/ios")}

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
            echo "Missing Xcode scheme input"
            exit 1
          fi
          BUILD_NUMBER="\${{ inputs.build_number }}"
          if [ -z "$BUILD_NUMBER" ]; then BUILD_NUMBER=1; fi
          WORKSPACE=$(find . -maxdepth 1 -name "*.xcworkspace" -print -quit)
          if [ -z "$WORKSPACE" ]; then
            echo "Could not find an .xcworkspace in ios/ (did pod install run?)"
            exit 1
          fi
          xcodebuild archive \\
            -workspace "$WORKSPACE" \\
            -scheme "$SCHEME" \\
            -configuration Release \\
            -destination generic/platform=iOS \\
            -archivePath "$GITHUB_WORKSPACE/build/App.xcarchive" \\
            CODE_SIGNING_ALLOWED=NO \\
            CURRENT_PROJECT_VERSION="$BUILD_NUMBER"

      - name: Export IPA
        working-directory: project/ios
        run: |
${exportIpaScript()}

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

      - name: Set up JDK
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "17"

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
          BUILD_NUMBER="\${{ inputs.build_number }}"
          if [ -z "$BUILD_NUMBER" ]; then BUILD_NUMBER=1; fi
          xcodebuild archive \\
            "\${PROJECT_FLAGS[@]}" \\
            -scheme "$SCHEME" \\
            -configuration Release \\
            -destination generic/platform=iOS \\
            -archivePath "$GITHUB_WORKSPACE/build/App.xcarchive" \\
            CODE_SIGNING_ALLOWED=NO \\
            CURRENT_PROJECT_VERSION="$BUILD_NUMBER" \\
            ENABLE_USER_SCRIPT_SANDBOXING=NO

      - name: Export IPA
        working-directory: project/iosApp
        run: |
${exportIpaScript()}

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
