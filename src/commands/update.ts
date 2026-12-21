import chalk from "chalk";
import ora from "ora";
import fs from "fs";
import os from "os";
import path from "path";
import readline from "readline";
import {
  createUpdate,
  getProjectEnv,
  getUpdate,
  listUpdates,
  registerProject,
  republishUpdate,
  rollbackUpdate,
  UpdateView,
} from "../api.js";
import { getToken } from "../config.js";
import {
  detectGitHubRepo,
  detectProjectType,
  findApplicationId,
  findBundleId,
  normalizeGitHubRepo,
  Platform,
  readProjectConfig,
  saveProjectConfig,
  zipProject,
} from "../project.js";
import { UPDATE_WORKFLOW_FILE } from "./workflow.js";

interface UpdateOptions {
  profile?: string;
  message?: string;
  platform?: string;
  wait?: boolean;
}

interface ChannelOptions {
  profile?: string;
  yes?: boolean;
}

const PLATFORM_LABEL: Record<string, string> = { IOS: "iOS", ANDROID: "Android" };

function requireLogin(): void {
  if (!getToken()) {
    console.error(chalk.red("Not logged in. Run: ferome login"));
    process.exit(1);
  }
}

function fail(err: unknown): never {
  console.error(chalk.red(err instanceof Error ? err.message : String(err)));
  process.exit(1);
}

function prompt(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => { rl.close(); resolve(answer.trim()); }));
}

function parsePlatform(value: string | undefined): Platform | "all" {
  const platform = (value ?? "all").toLowerCase();
  if (platform !== "all" && platform !== "ios" && platform !== "android") {
    fail(`Unknown platform "${value}". Use ios, android or all.`);
  }
  return platform as Platform | "all";
}

// The Ferome projects this Expo app's builds use: one per distinct bundle /
// application ID, the same projects `ferome build` creates. Registering is
// idempotent, so this finds them, or creates them for an app not built yet.
async function resolveExpoProjects(platform: Platform | "all"): Promise<{ projectIds: string[]; githubRepo: string }> {
  const cwd = process.cwd();
  if (detectProjectType(cwd) !== "EXPO") {
    fail("Over-the-air updates are only available for Expo apps so far. Run this from your Expo app's root.");
  }

  const config = readProjectConfig(cwd);
  const platforms: Platform[] = platform === "all" ? ["ios", "android"] : [platform];
  const ids: Record<Platform, string | null> = {
    ios: config.bundleId ?? findBundleId(cwd, "EXPO"),
    android: config.applicationId ?? findApplicationId(cwd, "EXPO"),
  };

  const withIds = platforms.filter((p) => ids[p]);
  if (withIds.length === 0) {
    fail("No iOS bundle identifier or Android package found in app.json. Build the app with ferome build first.");
  }
  for (const p of platforms.filter((p) => !ids[p])) {
    console.log(chalk.yellow(`No ${p === "ios" ? "iOS bundle identifier" : "Android package"} in app.json, so no ${p === "ios" ? "iOS" : "Android"} project is updated.`));
  }

  const repoInput = config.githubRepo ?? detectGitHubRepo(cwd) ?? await prompt("Your GitHub repo (owner/repo): ");
  const githubRepo = normalizeGitHubRepo(repoInput);
  if (!githubRepo) fail("A GitHub repo is needed.");

  const projectIds: string[] = [];
  const seen = new Set<string>();
  for (const p of withIds) {
    const bundleId = ids[p]!;
    if (seen.has(bundleId)) continue;
    seen.add(bundleId);
    const result = await registerProject({
      type: "EXPO",
      platform: p === "android" ? "ANDROID" : "IOS",
      bundleId,
      githubRepo,
      projectName: config.projectName,
    }).catch(fail);
    projectIds.push(result.projectId);
  }

  if (!config.githubRepo) saveProjectConfig(cwd, { ...config, githubRepo });
  return { projectIds, githubRepo };
}

function hasExpoUpdates(dir: string): boolean {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return Boolean(pkg.dependencies?.["expo-updates"] ?? pkg.devDependencies?.["expo-updates"]);
  } catch {
    return false;
  }
}

function describeManifests(update: UpdateView): string {
  if (update.manifests.length === 0) return chalk.dim("-");
  return update.manifests
    .map((m) => `${PLATFORM_LABEL[m.platform]} ${m.rollBackToEmbedded ? "→ build's own bundle" : `runtime ${m.runtimeVersion}`}`)
    .join(", ");
}

// ferome update -- export the app's JavaScript and assets and publish them
export async function updateCommand(opts: UpdateOptions): Promise<void> {
  requireLogin();
  const cwd = process.cwd();
  const platform = parsePlatform(opts.platform);

  if (detectProjectType(cwd) === "EXPO" && !hasExpoUpdates(cwd)) {
    fail("This app doesn't use expo-updates yet. Run npx expo install expo-updates, then make a new build with ferome build: only builds made with it can receive updates.");
  }
  if (!fs.existsSync(path.join(cwd, ".github", "workflows", UPDATE_WORKFLOW_FILE))) {
    fail(`Missing .github/workflows/${UPDATE_WORKFLOW_FILE}. Run ferome init to add it, then commit and push it.`);
  }

  const { projectIds } = await resolveExpoProjects(platform);

  const zipSpinner = ora("Zipping project...").start();
  const zipPath = path.join(os.tmpdir(), `ferome-update-${Date.now()}.zip`);
  try {
    await zipProject(cwd, zipPath, "all");
    zipSpinner.succeed(`Project zipped (${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB)`);
  } catch (err) {
    zipSpinner.fail("Failed to zip project");
    fail(err);
  }

  const uploadSpinner = ora("Uploading and starting the update...").start();
  let updateIds: string[];
  try {
    const formData = new FormData();
    formData.append("projectIds", projectIds.join(","));
    formData.append("platform", platform);
    if (opts.profile) formData.append("profile", opts.profile);
    if (opts.message) formData.append("message", opts.message);
    formData.append("project", new Blob([fs.readFileSync(zipPath)], { type: "application/zip" }), "project.zip");

    const result = await createUpdate(formData);
    updateIds = result.updates.map((u) => u.id);
    uploadSpinner.succeed(`Update started. ID: ${chalk.cyan(updateIds.join(", "))}`);
    console.log(`Channel: ${chalk.cyan(result.updates[0].channel)}${opts.profile ? "" : chalk.dim(" (default profile)")}`);
  } catch (err) {
    uploadSpinner.fail("Failed to start the update");
    fail(err);
  } finally {
    fs.rmSync(zipPath, { force: true });
  }

  if (opts.wait === false) {
    console.log(chalk.dim(`Check on it with: ferome updates list`));
    return;
  }

  await pollUpdates(updateIds);
}

async function pollUpdates(updateIds: string[]): Promise<void> {
  const spinner = ora("Exporting the update on a Linux runner...").start();
  const started = Date.now();
  const timeoutMs = 30 * 60 * 1000;

  while (Date.now() - started < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 8000));
    try {
      const updates = await Promise.all(updateIds.map((id) => getUpdate(id)));
      const failed = updates.find((u) => u.status === "FAILED");
      if (failed) {
        spinner.fail(chalk.red("Update failed"));
        if (failed.logs) console.log(failed.logs);
        if (failed.githubRunId && failed.project) {
          console.log(chalk.dim(`Run log: https://github.com/${failed.project.githubOwner}/${failed.project.githubRepo}/actions/runs/${failed.githubRunId}`));
        }
        process.exit(1);
      }
      if (updates.every((u) => u.status === "PUBLISHED")) {
        spinner.succeed(chalk.green("Update published"));
        for (const update of updates) {
          console.log(`  ${describeManifests(update)}`);
        }
        console.log(chalk.dim(`Apps on the ${updates[0].channelName} channel with a matching runtime version download it the next time they open.`));
        console.log(chalk.dim("Undo it with: ferome updates rollback" + (updates[0].channelName ? ` --profile ${updates[0].channelName}` : "")));
        return;
      }
      spinner.text = `Exporting the update... (${Math.floor((Date.now() - started) / 60000)}m elapsed)`;
    } catch {
      // Network hiccup, keep polling
    }
  }

  spinner.fail("Timed out waiting for the update. Check it with: ferome updates list");
  process.exit(1);
}

// The channel to act on: --profile, else the project's default profile.
async function resolveChannelName(projectId: string, profile: string | undefined): Promise<string> {
  if (profile) return profile;
  const env = await getProjectEnv(projectId).catch(fail);
  const fallback = env.profiles.find((p) => p.isDefault);
  if (!fallback) fail("This project has no env profiles yet, so it has no update channels.");
  return fallback.name;
}

// ferome updates list
export async function updatesListCommand(opts: ChannelOptions): Promise<void> {
  requireLogin();
  const { projectIds } = await resolveExpoProjects("all");

  for (const projectId of projectIds) {
    const updates = await listUpdates({ projectId, channel: opts.profile, limit: 30 }).catch(fail);
    if (projectIds.length > 1 && updates[0]?.project) console.log(chalk.bold(updates[0].project.name));
    if (updates.length === 0) {
      console.log(chalk.dim(opts.profile ? `No updates on ${opts.profile} yet.` : "No updates yet. Publish one with: ferome update"));
      continue;
    }

    for (const update of updates) {
      const status = update.live
        ? chalk.green("LIVE")
        : update.status === "PUBLISHED"
          ? chalk.dim("published")
          : update.status === "FAILED"
            ? chalk.red("failed")
            : chalk.yellow(update.status.toLowerCase());
      const kind = update.kind === "PUBLISH" ? "" : chalk.magenta(`${update.kind.toLowerCase()} `);
      console.log(
        `${chalk.cyan(update.id)}  ${status.padEnd(9)}  ${chalk.bold(update.channelName)}  ${kind}${update.message ?? ""}`
      );
      console.log(chalk.dim(`  ${new Date(update.createdAt).toLocaleString()}  ${describeManifests(update)}`));
    }
  }
}

// ferome updates rollback -- undo the live update on a channel
export async function updatesRollbackCommand(opts: ChannelOptions): Promise<void> {
  requireLogin();
  const { projectIds } = await resolveExpoProjects("all");

  for (const projectId of projectIds) {
    const channel = await resolveChannelName(projectId, opts.profile);
    const updates = await listUpdates({ projectId, channel, limit: 50 }).catch(fail);
    const live = updates.find((u) => u.live);
    if (!live) {
      console.log(chalk.dim(`Nothing to roll back on ${channel}.`));
      continue;
    }

    console.log(`Live on ${chalk.bold(channel)}: ${chalk.cyan(live.id)} ${live.message ?? ""}`);
    if (!opts.yes) {
      const answer = (await prompt("Roll it back? Apps go back to the update before it, or to their build's own bundle if there was none. (y/N): ")).toLowerCase();
      if (answer !== "y" && answer !== "yes") {
        console.log("Cancelled.");
        return;
      }
    }

    const result = await rollbackUpdate(live.id).catch(fail);
    console.log(chalk.green(`Rolled back. ${describeManifests(result)}`));
  }
}

// ferome updates republish <id> -- make an older update live again
export async function updatesRepublishCommand(updateId: string): Promise<void> {
  requireLogin();
  const result = await republishUpdate(updateId).catch(fail);
  console.log(chalk.green(`Republished on ${result.channelName}: ${chalk.cyan(result.id)}`));
  console.log(`  ${describeManifests(result)}`);
}
