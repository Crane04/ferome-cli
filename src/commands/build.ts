import chalk from "chalk";
import ora from "ora";
import fs from "fs";
import path from "path";
import os from "os";
import readline from "readline";
import {
  AndroidFormat,
  detectGitHubRepo,
  detectProjectType,
  findApplicationId,
  findBundleId,
  findFlutterVersion,
  FLUTTER_VERSION_FILE,
  findVersionCode,
  findXcodeScheme,
  FeromeProjectConfig,
  normalizeGitHubRepo,
  Platform,
  readProjectConfig,
  saveProjectConfig,
  supportedPlatforms,
  zipProject,
} from "../project.js";
import { triggerBuild, getBuild, listAppleKeys } from "../api.js";
import { getToken, DASHBOARD_URL } from "../config.js";
import { artifactLabel } from "./status.js";

interface BuildOptions {
  projectName?: string;
  platform?: string;
  profile?: string;
  bundleId?: string;
  applicationId?: string;
  format?: string;
  repo?: string;
  appleKeyId?: string;
  scheme?: string;
  autoSubmit?: boolean;
}

const PLATFORM_LABEL: Record<Platform, string> = { ios: "iOS", android: "Android" };

function prompt(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (ans) => { rl.close(); resolve(ans.trim()); }));
}

async function promptWithDefault(question: string, defaultValue: string | null): Promise<string> {
  if (!defaultValue) return prompt(question);

  const answer = await prompt(`${question} (${defaultValue}): `);
  return answer || defaultValue;
}

// --platform, else the only platform the project has, else the one built last
// time, else ask (defaulting to iOS, the only platform before Android support).
async function resolvePlatform(
  optionPlatform: string | undefined,
  savedPlatform: Platform | undefined,
  available: Platform[]
): Promise<Platform> {
  if (optionPlatform) {
    const platform = optionPlatform.toLowerCase();
    if (platform !== "ios" && platform !== "android") {
      console.error(chalk.red(`Unknown platform "${optionPlatform}". Use ios or android.`));
      process.exit(1);
    }
    if (!available.includes(platform)) {
      console.error(chalk.red(`This project has no ${PLATFORM_LABEL[platform]} app to build.`));
      process.exit(1);
    }
    return platform;
  }

  if (available.length === 1) return available[0];

  if (savedPlatform && available.includes(savedPlatform)) {
    console.log(chalk.dim(`Platform: ${PLATFORM_LABEL[savedPlatform]} (last used; pass --platform to change)`));
    return savedPlatform;
  }

  while (true) {
    const answer = (await prompt("Platform, ios or android (ios): ")).toLowerCase() || "ios";
    if (answer === "ios" || answer === "android") return answer;
    console.log(chalk.yellow("Enter ios or android."));
  }
}

function resolveAndroidFormat(optionFormat: string | undefined, savedFormat: AndroidFormat | undefined): AndroidFormat {
  const format = (optionFormat ?? savedFormat ?? "aab").toLowerCase();
  if (format !== "aab" && format !== "apk") {
    console.error(chalk.red(`Unknown format "${optionFormat}". Use aab (Google Play) or apk (direct install).`));
    process.exit(1);
  }
  return format;
}

async function resolveAppleKeyId(optionKeyId?: string): Promise<string> {
  if (optionKeyId) return optionKeyId;

  const keys = await listAppleKeys();

  if (keys.length === 1) {
    console.log(chalk.dim(`Using Apple API key: ${keys[0].appleKeyId}`));
    return keys[0].appleKeyId;
  }

  if (keys.length > 1) {
    console.log(chalk.dim("\nSaved Apple API keys:"));
    for (const key of keys) {
      console.log(chalk.dim(`- ${key.appleKeyId}`));
    }
    return prompt("\nApple API Key ID: ");
  }

  console.error(chalk.red("No Apple API keys saved. Run: ferome keys add"));
  process.exit(1);
}

export async function buildCommand(opts: BuildOptions): Promise<void> {
  console.log(chalk.bold("\nferome build\n"));

  if (!getToken()) {
    console.error(chalk.red("Not logged in. Run: ferome login"));
    process.exit(1);
  }

  const cwd = process.cwd();
  const projectConfig = readProjectConfig(cwd);

  // Detect project type
  const spinner = ora("Detecting project type...").start();
  const type = detectProjectType(cwd);

  if (type === "UNKNOWN") {
    spinner.fail("Could not detect project type. Make sure you're in an Expo, Flutter, React Native, .NET MAUI, Kotlin Multiplatform, Xcode or Android (Gradle) project root.");
    process.exit(1);
  }

  spinner.succeed(`Detected ${chalk.cyan(type)} project`);

  const available = supportedPlatforms(cwd, type);
  if (available.length === 0) {
    console.error(chalk.red("Found no ios/ or android/ app in this project to build."));
    process.exit(1);
  }
  // Configs saved before Android support have no platform but were always iOS,
  // so a scripted `ferome build` that worked before keeps working without a prompt.
  const savedPlatform = projectConfig.platform ?? (projectConfig.appleKeyId ? "ios" : undefined);
  const platform = await resolvePlatform(opts.platform, savedPlatform, available);

  if (platform === "android" && opts.autoSubmit) {
    console.error(chalk.red("Auto-submit to Google Play isn't supported yet. Build without --auto-submit and upload the .aab in the Play Console."));
    process.exit(1);
  }

  const repoInput = opts.repo ?? await promptWithDefault("Your GitHub repo", projectConfig.githubRepo ?? detectGitHubRepo(cwd));
  const repo = normalizeGitHubRepo(repoInput);

  const formData = new FormData();
  formData.append("type", type);
  formData.append("githubRepo", repo);
  if (opts.projectName) formData.append("projectName", opts.projectName);
  // Deliberately not remembered between builds: without --profile it's always
  // the project's default, so a one-off staging build can't leak into the next.
  if (opts.profile) formData.append("envProfile", opts.profile);

  // Settings to remember in .ferome/config.json once the build is queued.
  let savedSettings: FeromeProjectConfig;

  if (platform === "android") {
    const detectedApplicationId = findApplicationId(cwd, type);
    const applicationId = opts.applicationId
      ?? await promptWithDefault("Application ID", projectConfig.applicationId ?? detectedApplicationId);
    const androidFormat = resolveAndroidFormat(opts.format, projectConfig.androidFormat);
    const localVersionCode = findVersionCode(cwd, type);

    formData.append("platform", "ANDROID");
    formData.append("bundleId", applicationId);
    formData.append("androidFormat", androidFormat);
    if (localVersionCode != null) formData.append("localVersionCode", String(localVersionCode));
    console.log(chalk.dim(`Output: .${androidFormat}${androidFormat === "aab" ? " (Google Play)" : " (direct install)"}`));

    savedSettings = { applicationId, androidFormat };
  } else {
    const detectedBundleId = findBundleId(cwd, type);
    const bundleId = opts.bundleId ?? await promptWithDefault("Bundle identifier", projectConfig.bundleId ?? detectedBundleId);
    const appleKeyId = await resolveAppleKeyId(opts.appleKeyId ?? projectConfig.appleKeyId);

    let scheme = opts.scheme ?? projectConfig.scheme;
    if (type === "XCODE" && !scheme) {
      const detected = findXcodeScheme(cwd);
      scheme = detected ?? await prompt("Xcode scheme: ");
      console.log(chalk.dim(`Using scheme: ${scheme}`));
    }
    if (type === "FLUTTER" && !scheme) {
      scheme = findXcodeScheme(path.join(cwd, "ios")) ?? "Runner";
      console.log(chalk.dim(`Using scheme: ${scheme}`));
    }
    if (type === "REACT_NATIVE" && !scheme) {
      const detected = findXcodeScheme(path.join(cwd, "ios"));
      scheme = detected ?? await prompt("Xcode scheme: ");
      console.log(chalk.dim(`Using scheme: ${scheme}`));
    }
    if (type === "KMP" && !scheme) {
      const detected = findXcodeScheme(path.join(cwd, "iosApp"));
      scheme = detected ?? await prompt("Xcode scheme: ");
      console.log(chalk.dim(`Using scheme: ${scheme}`));
    }

    formData.append("platform", "IOS");
    formData.append("bundleId", bundleId);
    formData.append("appleKeyId", appleKeyId);
    formData.append("autoSubmit", opts.autoSubmit ? "true" : "false");
    if (scheme) formData.append("scheme", scheme);

    savedSettings = { bundleId, appleKeyId, scheme };
  }

  // Zip project
  const zipSpinner = ora("Zipping project...").start();
  const tmpDir = os.tmpdir();
  const zipPath = path.join(tmpDir, `ferome-${Date.now()}.zip`);

  // Flutter: build with the same Flutter version as this machine.
  const extraFiles: Record<string, string> = {};
  if (type === "FLUTTER") {
    const flutterVersion = findFlutterVersion(cwd);
    if (flutterVersion) {
      extraFiles[FLUTTER_VERSION_FILE] = `${flutterVersion}\n`;
      console.log(chalk.dim(`Flutter ${flutterVersion}`));
    } else {
      console.log(chalk.yellow("Couldn't read your Flutter version, so the build uses the latest stable Flutter."));
    }
  }

  try {
    await zipProject(cwd, zipPath, platform, extraFiles);
    const bytes = fs.statSync(zipPath).size;
    const sizeLabel = bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(0)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    zipSpinner.succeed(`Project zipped (${sizeLabel})`);
  } catch (err) {
    zipSpinner.fail("Failed to zip project");
    console.error(err);
    process.exit(1);
  }

  // Upload and trigger
  const uploadSpinner = ora("Uploading and triggering build...").start();

  try {
    const blob = new Blob([fs.readFileSync(zipPath)], { type: "application/zip" });
    formData.append("project", blob, "project.zip");

    const result = await triggerBuild(formData);
    uploadSpinner.succeed(`Build queued. ID: ${chalk.cyan(result.buildId)} Project: ${chalk.cyan(result.projectId)}`);
    console.log(chalk.dim(`View on the dashboard: ${chalk.cyan(`${DASHBOARD_URL}/builds/${result.buildId}`)}`));
    if (result.envProfile) {
      console.log(`Profile: ${chalk.cyan(result.envProfile.name)}${result.envProfile.isDefault ? chalk.dim(" (default)") : ""}`);
    }

    if (result.keystoreGenerated) {
      console.log(chalk.yellow("\nFerome created a new upload keystore for this app and will sign every Android build with it."));
      console.log(chalk.yellow("Back it up now: if it's ever lost after you publish, you'll need a Google Play upload key reset."));
      console.log(chalk.dim(`  ferome keystore export --app-id ${savedSettings.applicationId}`));
      console.log(chalk.dim("Already have an upload key on Google Play? Replace it with: ferome keystore add --force\n"));
    }

    saveProjectConfig(cwd, {
      ...projectConfig,
      ...savedSettings,
      projectId: result.projectId,
      projectName: opts.projectName ?? projectConfig.projectName,
      type,
      platform,
      githubRepo: repo,
    });

    // Clean up zip
    fs.unlinkSync(zipPath);

    // Poll for result
    console.log(chalk.dim("\nWaiting for build to complete (this takes 10–20 min)...\n"));
    await pollBuild(result.buildId, platform);
  } catch (err: unknown) {
    uploadSpinner.fail("Failed to trigger build");
    console.error(chalk.red(err instanceof Error ? err.message : String(err)));
    fs.unlinkSync(zipPath);
    process.exit(1);
  }
}

async function pollBuild(buildId: string, platform: Platform): Promise<void> {
  const spinner = ora(`Build running on ${platform === "android" ? "Linux" : "macOS"} runner...`).start();
  const INTERVAL = 15_000; // 15 seconds
  const MAX_WAIT = 30 * 60 * 1000; // 30 min
  const start = Date.now();
  let announcedBuildNumber = false;

  while (Date.now() - start < MAX_WAIT) {
    await sleep(INTERVAL);

    try {
      const build = await getBuild(buildId);

      if (!announcedBuildNumber && build.buildNumber != null) {
        spinner.stop();
        console.log(chalk.dim(`Build number: ${build.buildNumber}`));
        spinner.start();
        announcedBuildNumber = true;
      }

      if (build.status === "SUCCESS") {
        spinner.succeed(chalk.green("Build succeeded!"));
        if (build.ipaUrl) {
          console.log(`\n${chalk.bold(`${artifactLabel(build)} download URL:`)}`);
          console.log(chalk.cyan(build.ipaUrl));
          console.log(chalk.dim("\nNote: GitHub artifact links require a GitHub login to download."));
        }
        if (build.submittedAt) {
          console.log(chalk.green("\nSubmitted to App Store Connect."));
        } else if (build.submitError) {
          console.log(chalk.yellow(`\nSubmission to App Store Connect failed: ${build.submitError}`));
        }
        return;
      }

      if (build.status === "FAILED") {
        spinner.fail(chalk.red("Build failed"));
        if (build.logs) console.log(chalk.dim(build.logs));
        process.exit(1);
      }

      // Still running
      const elapsed = Math.round((Date.now() - start) / 1000 / 60);
      spinner.text = `Build running... (${elapsed}m elapsed)`;
    } catch {
      // Network hiccup, keep polling
    }
  }

  spinner.fail("Timed out waiting for build. Check status with: ferome status " + buildId);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
