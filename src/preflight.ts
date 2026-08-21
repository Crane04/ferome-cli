import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import {
  collectFlutterPathDependencies,
  findGitRoot,
  findIosDeploymentTarget,
  FLUTTER_STABLE_MIN_IOS,
  ProjectType,
} from "./project.js";
import {
  missingWorkflowInputs,
  parseWorkflowDispatchInputs,
  WORKFLOW_FILES,
} from "./workflow-inputs.js";

export interface PreflightWarning {
  message: string;
}

export interface PreflightFailure {
  message: string;
}

export interface PreflightResult {
  failures: PreflightFailure[];
  warnings: PreflightWarning[];
}

export function localWorkflowPath(cwd: string, type: Exclude<ProjectType, "UNKNOWN">): string {
  const root = findGitRoot(cwd) ?? cwd;
  return path.join(root, ".github", "workflows", WORKFLOW_FILES[type]);
}

export function checkLocalWorkflowInputs(
  yaml: string,
  filename: string
): PreflightFailure | null {
  const missing = missingWorkflowInputs(parseWorkflowDispatchInputs(yaml));
  if (missing.length === 0) return null;
  return {
    message:
      `Workflow ${filename} is missing inputs: ${missing.join(", ")}. ` +
      `GitHub will reject the dispatch with HTTP 422. Run: ferome init --force, then commit and push.`,
  };
}

export function checkFlutterPathDependencies(appDir: string): PreflightFailure[] {
  const failures: PreflightFailure[] = [];
  for (const dep of collectFlutterPathDependencies(appDir)) {
    if (!fs.existsSync(dep)) {
      failures.push({
        message:
          `pubspec.yaml depends on path package "${dep}" which does not exist. ` +
          `Ferome uploads a zip of the project; a missing path package will fail on the runner during flutter pub get.`,
      });
    }
  }
  return failures;
}

export function checkFlutterIosDeploymentTarget(appDir: string): PreflightWarning | null {
  const version = findIosDeploymentTarget(appDir);
  if (version == null || version >= FLUTTER_STABLE_MIN_IOS) return null;
  return {
    message:
      `iOS deployment target is ${version}, but current Flutter stable requires iOS ${FLUTTER_STABLE_MIN_IOS}+. ` +
      `CocoaPods will fail with "Specs satisfying the Flutter dependency were found, but they required a higher minimum deployment target." ` +
      `Set \`platform :ios, '${FLUTTER_STABLE_MIN_IOS}.0'\` in ios/Podfile.`,
  };
}

export async function checkRemoteWorkflow(opts: {
  repo: string;
  type: Exclude<ProjectType, "UNKNOWN">;
}): Promise<{ failures: PreflightFailure[]; warnings: PreflightWarning[] }> {
  const filename = WORKFLOW_FILES[opts.type];
  const filePath = `.github/workflows/${filename}`;
  const remote = await fetchRemoteWorkflow(opts.repo, filePath);

  if (remote.status === "unavailable") {
    return {
      failures: [],
      warnings: [
        {
          message:
            `Could not verify workflow ${filePath} on ${opts.repo} (${remote.detail ?? "GitHub API unavailable"}). ` +
            `If dispatch fails with 404 or 422, run ferome init --force, commit, and push.`,
        },
      ],
    };
  }

  if (remote.status === "forbidden") {
    return {
      failures: [
        {
          message:
            `No access to ${opts.repo} (${remote.detail ?? "forbidden"}). ` +
            `Ferome can only dispatch workflows on a repo the GitHub login can write to. ` +
            `Use a personal fork, or grant this account write access. Org repos often need the org to approve the GitHub App / OAuth.`,
        },
      ],
      warnings: [],
    };
  }

  if (remote.status === "not_found") {
    return {
      failures: [
        {
          message:
            `Workflow ${filePath} was not found on ${opts.repo}. ` +
            `GitHub Actions only loads files from the repository root. Run ferome init, commit, and push to ${opts.repo}.`,
        },
      ],
      warnings: [],
    };
  }

  if (remote.status === "ok") {
    const warnings: PreflightWarning[] = [];
    if (remote.noPush) {
      warnings.push({
        message:
          `GitHub CLI user cannot push to ${opts.repo}. Ferome dispatches with the account from \`ferome login\`, which may differ. ` +
          `If dispatch fails, use a repo that account can write to (often a personal fork rather than an org repo).`,
      });
    }
    const stale = checkLocalWorkflowInputs(remote.content, filePath);
    return { failures: stale ? [stale] : [], warnings };
  }

  return { failures: [], warnings: [] };
}

type RemoteWorkflowResult =
  | { status: "ok"; content: string; noPush?: boolean }
  | { status: "not_found" }
  | { status: "forbidden"; detail?: string }
  | { status: "unavailable"; detail?: string };

async function fetchRemoteWorkflow(repo: string, filePath: string): Promise<RemoteWorkflowResult> {
  const fromGh = fetchRemoteWorkflowWithGh(repo, filePath);
  if (fromGh) return fromGh;

  return fetchRemoteWorkflowPublic(repo, filePath);
}

function fetchRemoteWorkflowWithGh(repo: string, filePath: string): RemoteWorkflowResult | null {
  if (!commandExists("gh")) return null;

  try {
    const repoJson = execFileSync("gh", ["api", `repos/${repo}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const parsed = JSON.parse(repoJson) as {
      default_branch?: string;
      permissions?: { push?: boolean; admin?: boolean };
    };

    const noPush =
      Boolean(parsed.permissions) &&
      parsed.permissions?.push !== true &&
      parsed.permissions?.admin !== true;

    const branch = parsed.default_branch ?? "main";
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const contentJson = execFileSync(
      "gh",
      ["api", `repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
    );
    const content = JSON.parse(contentJson) as { content?: string; encoding?: string };
    if (!content.content) return { status: "not_found" };
    const decoded = Buffer.from(content.content.replace(/\n/g, ""), "base64").toString("utf8");
    return { status: "ok", content: decoded, noPush };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/\b404\b/.test(message) || /Not Found/i.test(message)) return { status: "not_found" };
    if (/\b403\b/.test(message) || /Resource not accessible/i.test(message)) {
      return { status: "forbidden", detail: message.split("\n")[0] };
    }
    return null;
  }
}

async function fetchRemoteWorkflowPublic(repo: string, filePath: string): Promise<RemoteWorkflowResult> {
  try {
    const repoRes = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: { "User-Agent": "ferome-cli", Accept: "application/vnd.github+json" },
    });
    if (repoRes.status === 404) {
      return {
        status: "unavailable",
        detail: "repo not found or private — install GitHub CLI (`gh auth login`) to verify",
      };
    }
    if (repoRes.status === 403) return { status: "unavailable", detail: "GitHub API rate limit or private repo" };
    if (!repoRes.ok) return { status: "unavailable", detail: `HTTP ${repoRes.status}` };

    const repoJson = (await repoRes.json()) as { default_branch?: string };
    const branch = repoJson.default_branch ?? "main";
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const fileRes = await fetch(
      `https://api.github.com/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
      { headers: { "User-Agent": "ferome-cli", Accept: "application/vnd.github+json" } }
    );
    if (fileRes.status === 404) return { status: "not_found" };
    if (fileRes.status === 403) return { status: "unavailable", detail: "GitHub API rate limit or private repo" };
    if (!fileRes.ok) return { status: "unavailable", detail: `HTTP ${fileRes.status}` };

    const content = (await fileRes.json()) as { content?: string };
    if (!content.content) return { status: "not_found" };
    return { status: "ok", content: Buffer.from(content.content.replace(/\n/g, ""), "base64").toString("utf8") };
  } catch (err) {
    return { status: "unavailable", detail: err instanceof Error ? err.message : String(err) };
  }
}

function commandExists(name: string): boolean {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [name], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export async function runPreflight(opts: {
  cwd: string;
  type: ProjectType;
  repo: string;
}): Promise<PreflightResult> {
  const result: PreflightResult = { failures: [], warnings: [] };
  if (opts.type === "UNKNOWN") return result;

  const filename = WORKFLOW_FILES[opts.type];
  const localPath = localWorkflowPath(opts.cwd, opts.type);
  const localYaml = fs.existsSync(localPath) ? fs.readFileSync(localPath, "utf8") : null;
  const localStale = localYaml ? checkLocalWorkflowInputs(localYaml, filename) : null;

  const remote = await checkRemoteWorkflow({ repo: opts.repo, type: opts.type });
  result.warnings.push(...remote.warnings);

  if (remote.failures.length > 0) {
    result.failures.push(...remote.failures);
  } else if (remote.warnings.length > 0) {
    if (localStale) result.failures.push(localStale);
    else if (!localYaml) {
      result.failures.push({
        message:
          `Could not confirm that ${filename} exists on ${opts.repo}, and it is not present locally. ` +
          `Run ferome init, commit, and push before building.`,
      });
    }
  } else if (localStale) {
    result.warnings.push({
      message: `Local ${filename} is missing inputs, but the copy on ${opts.repo} looks current.`,
    });
  }

  if (opts.type === "FLUTTER") {
    result.failures.push(...checkFlutterPathDependencies(opts.cwd));
    const iosWarn = checkFlutterIosDeploymentTarget(opts.cwd);
    if (iosWarn) result.warnings.push(iosWarn);
  }

  return result;
}
