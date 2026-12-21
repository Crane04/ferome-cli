import chalk from "chalk";
import fs from "fs";
import readline from "readline";
import {
  registerProject,
  createEnvProfile,
  deleteEnvProfile,
  deleteEnvVariable,
  EnvVariableView,
  getProjectEnv,
  ProjectEnv,
  setEnvVariables,
  updateEnvProfile,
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
  supportedPlatforms,
} from "../project.js";

interface ProjectOptions {
  project?: string;
  platform?: string;
}

interface TargetOptions extends ProjectOptions {
  profile?: string;
  shared?: boolean;
}

interface SetOptions extends TargetOptions {
  plain?: boolean;
}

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

// --project, else the project this directory last built or registered, else
// register one now from what's on disk (the same type, repo and bundle or
// application ID ferome build would send), so variables can be set before the
// first build and that build picks them up.
async function resolveProjectId(opts: ProjectOptions): Promise<string> {
  if (opts.project) return opts.project;

  const cwd = process.cwd();
  const config = readProjectConfig(cwd);
  if (config.projectId) return config.projectId;

  const type = detectProjectType(cwd);
  if (type === "UNKNOWN") {
    fail("No Ferome project for this directory, and no app detected here to create one for. Run this from your app's root, or pass --project <id> (see ferome projects).");
  }

  const available = supportedPlatforms(cwd, type);
  const ids: Record<Platform, string | null> = {
    ios: config.bundleId ?? findBundleId(cwd, type),
    android: config.applicationId ?? findApplicationId(cwd, type),
  };

  // A project is keyed by its bundle/application ID. When every platform
  // shares one ID there's only one project to create; otherwise ask which app.
  let platform: Platform;
  if (opts.platform) {
    const requested = opts.platform.toLowerCase();
    if (requested !== "ios" && requested !== "android") fail(`Unknown platform "${opts.platform}". Use ios or android.`);
    platform = requested;
  } else if (available.length === 1 || new Set(available.map((p) => ids[p])).size === 1) {
    platform = available[0] ?? "ios";
  } else {
    console.log(chalk.dim(`This app has a different ID per platform (iOS ${ids.ios}, Android ${ids.android}), so Ferome keeps a project for each.`));
    const answer = (await prompt("Set variables for which one, ios or android (ios): ")).toLowerCase() || "ios";
    if (answer !== "ios" && answer !== "android") fail("Enter ios or android.");
    platform = answer;
  }

  const idLabel = platform === "android" ? "Application ID" : "Bundle identifier";
  const bundleId = ids[platform] ?? await prompt(`${idLabel}: `);
  const repoDefault = config.githubRepo ?? detectGitHubRepo(cwd);
  const repoInput = repoDefault ?? await prompt("Your GitHub repo (owner/repo): ");
  const githubRepo = normalizeGitHubRepo(repoInput);

  if (!bundleId || !githubRepo) fail(`${idLabel} and GitHub repo are needed to create the project.`);

  const result = await registerProject({
    type,
    platform: platform === "android" ? "ANDROID" : "IOS",
    bundleId,
    githubRepo,
    projectName: config.projectName,
  }).catch(fail);

  console.log(
    result.created
      ? chalk.green(`Created Ferome project ${result.name} (${githubRepo}, ${bundleId}). Your first build will use it.`)
      : chalk.dim(`Using Ferome project ${result.name} (${githubRepo}, ${bundleId}).`)
  );

  saveProjectConfig(cwd, {
    ...config,
    projectId: result.projectId,
    type,
    githubRepo,
    ...(platform === "android" ? { applicationId: bundleId } : { bundleId }),
  });

  return result.projectId;
}

// Where a change goes: --shared, --profile <name>, else the default profile.
// Returns the profile name (null = shared) and a label to print.
async function resolveTarget(projectId: string, opts: TargetOptions): Promise<{ profile: string | null; label: string }> {
  if (opts.shared && opts.profile) fail("Pass either --shared or --profile, not both.");
  if (opts.shared) return { profile: null, label: "shared (all profiles)" };
  if (opts.profile) return { profile: opts.profile, label: `profile ${opts.profile}` };

  const env = await getProjectEnv(projectId);
  const defaultProfile = env.profiles.find((p) => p.isDefault);
  if (!defaultProfile) fail("This project has no default env profile.");
  return { profile: defaultProfile.name, label: `profile ${defaultProfile.name} (default)` };
}

function promptSecret(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const output = rl as unknown as { _writeToOutput: (text: string) => void };
  let asked = false;
  output._writeToOutput = (text: string) => {
    if (!asked) {
      process.stdout.write(text);
      asked = true;
    }
  };
  return new Promise((resolve) =>
    rl.question(question, (ans) => {
      rl.close();
      process.stdout.write("\n");
      resolve(ans);
    })
  );
}

function prompt(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (ans) => { rl.close(); resolve(ans.trim()); }));
}

// Parses a .env file: KEY=VALUE lines, optional "export ", # comments, and
// single, double or backtick quoted values (\n expands inside double quotes).
export function parseDotenv(content: string): Array<{ key: string; value: string }> {
  const variables: Array<{ key: string; value: string }> = [];
  const pattern = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:'([^']*)'|"((?:\\.|[^"\\])*)"|`([^`]*)`|([^#\r\n]*?))\s*(?:#.*)?$/;

  for (const line of content.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const match = line.match(pattern);
    if (!match) {
      console.log(chalk.yellow(`Skipping line that isn't KEY=VALUE: ${line.slice(0, 40)}`));
      continue;
    }
    const [, key, single, double, backtick, bare] = match;
    const value = single ?? backtick ?? (double !== undefined
      ? double.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\(["\\])/g, "$1")
      : bare ?? "");
    variables.push({ key, value });
  }

  return variables;
}

function printVariables(variables: EnvVariableView[], indent = "  "): void {
  if (variables.length === 0) {
    console.log(chalk.dim(`${indent}(none)`));
    return;
  }
  const width = Math.max(...variables.map((v) => v.key.length));
  for (const variable of variables) {
    const value = variable.secret ? chalk.dim("•••••••• (secret)") : variable.value;
    console.log(`${indent}${chalk.cyan(variable.key.padEnd(width))}  ${value}`);
  }
}

function printEnv(env: ProjectEnv, onlyProfile?: string): void {
  if (!onlyProfile) {
    console.log(`\n${chalk.bold("Shared")} ${chalk.dim("(every profile; a profile's own value wins)")}`);
    printVariables(env.shared);
  }

  const profiles = onlyProfile ? env.profiles.filter((p) => p.name === onlyProfile) : env.profiles;
  if (onlyProfile && profiles.length === 0) {
    fail(`No env profile named "${onlyProfile}". Profiles: ${env.profiles.map((p) => p.name).join(", ")}`);
  }

  for (const profile of profiles) {
    console.log(`\n${chalk.bold(profile.name)}${profile.isDefault ? chalk.green(" (default)") : ""}`);
    printVariables(profile.variables);
  }
  console.log("");
}

export async function envListCommand(opts: TargetOptions): Promise<void> {
  requireLogin();
  const projectId = await resolveProjectId(opts);
  try {
    printEnv(await getProjectEnv(projectId), opts.profile);
  } catch (err) {
    fail(err);
  }
}

// ferome env set KEY=VALUE [KEY=VALUE...]; a bare KEY prompts for its value
// without echoing it, which keeps secrets out of shell history.
export async function envSetCommand(pairs: string[], opts: SetOptions): Promise<void> {
  requireLogin();
  const projectId = await resolveProjectId(opts);

  const variables: Array<{ key: string; value: string; secret: boolean }> = [];
  for (const pair of pairs) {
    const separator = pair.indexOf("=");
    if (separator === -1) {
      variables.push({ key: pair, value: await promptSecret(`Value for ${pair}: `), secret: !opts.plain });
    } else {
      variables.push({ key: pair.slice(0, separator), value: pair.slice(separator + 1), secret: !opts.plain });
    }
  }

  try {
    const target = await resolveTarget(projectId, opts);
    await setEnvVariables(projectId, target.profile, variables);
    const kind = opts.plain ? "plain" : "secret";
    console.log(chalk.green(`Saved ${variables.map((v) => v.key).join(", ")} (${kind}) to ${target.label}.`));
  } catch (err) {
    fail(err);
  }
}

export async function envUnsetCommand(keys: string[], opts: TargetOptions): Promise<void> {
  requireLogin();
  const projectId = await resolveProjectId(opts);

  try {
    const target = await resolveTarget(projectId, opts);
    for (const key of keys) {
      await deleteEnvVariable(projectId, target.profile, key);
      console.log(chalk.green(`Removed ${key} from ${target.label}.`));
    }
  } catch (err) {
    fail(err);
  }
}

export async function envImportCommand(file: string, opts: SetOptions): Promise<void> {
  requireLogin();
  const projectId = await resolveProjectId(opts);

  if (!fs.existsSync(file)) fail(`File not found: ${file}`);
  const variables = parseDotenv(fs.readFileSync(file, "utf8")).map((v) => ({ ...v, secret: !opts.plain }));
  if (variables.length === 0) fail(`No KEY=VALUE lines found in ${file}.`);

  try {
    const target = await resolveTarget(projectId, opts);
    await setEnvVariables(projectId, target.profile, variables);
    console.log(chalk.green(`Imported ${variables.length} variable(s) from ${file} into ${target.label} as ${opts.plain ? "plain" : "secret"} values.`));
  } catch (err) {
    fail(err);
  }
}

export async function envProfileListCommand(opts: ProjectOptions): Promise<void> {
  requireLogin();
  const projectId = await resolveProjectId(opts);
  try {
    const env = await getProjectEnv(projectId);
    console.log("");
    for (const profile of env.profiles) {
      const count = `${profile.variables.length} variable(s)`;
      console.log(`${chalk.cyan(profile.name)}${profile.isDefault ? chalk.green(" (default)") : ""}  ${chalk.dim(count)}`);
    }
    console.log(chalk.dim(`\nShared: ${env.shared.length} variable(s)\n`));
  } catch (err) {
    fail(err);
  }
}

export async function envProfileCreateCommand(name: string, opts: ProjectOptions & { copyFrom?: string }): Promise<void> {
  requireLogin();
  const projectId = await resolveProjectId(opts);
  try {
    await createEnvProfile(projectId, name, opts.copyFrom);
    const copied = opts.copyFrom ? ` with a copy of ${opts.copyFrom}'s variables` : "";
    console.log(chalk.green(`Created env profile ${name}${copied}. Build with it: ferome build --profile ${name}`));
  } catch (err) {
    fail(err);
  }
}

export async function envProfileRenameCommand(name: string, newName: string, opts: ProjectOptions): Promise<void> {
  requireLogin();
  const projectId = await resolveProjectId(opts);
  try {
    await updateEnvProfile(projectId, name, { name: newName });
    console.log(chalk.green(`Renamed env profile ${name} to ${newName}.`));
  } catch (err) {
    fail(err);
  }
}

export async function envProfileDefaultCommand(name: string, opts: ProjectOptions): Promise<void> {
  requireLogin();
  const projectId = await resolveProjectId(opts);
  try {
    await updateEnvProfile(projectId, name, { isDefault: true });
    console.log(chalk.green(`${name} is now the default env profile. Builds without --profile use it.`));
  } catch (err) {
    fail(err);
  }
}

export async function envProfileDeleteCommand(name: string, opts: ProjectOptions & { yes?: boolean }): Promise<void> {
  requireLogin();
  const projectId = await resolveProjectId(opts);

  if (!opts.yes) {
    const answer = await prompt(`Delete env profile ${name} and all its variables? Type ${name} to confirm: `);
    if (answer !== name) {
      console.log(chalk.dim("Cancelled."));
      return;
    }
  }

  try {
    await deleteEnvProfile(projectId, name);
    console.log(chalk.green(`Deleted env profile ${name}.`));
  } catch (err) {
    fail(err);
  }
}
