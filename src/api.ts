import { getToken, SERVER_URL } from "./config.js";

async function request<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken();
  const url = `${SERVER_URL}${path}`;

  const res = await fetch(url, {
    ...options,
    headers: {
      ...(options.headers ?? {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  if (!res.ok) {
    const body = await res.text();
    let message = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(body) as { error?: unknown };
      message = formatApiError(parsed.error) ?? message;
    } catch {}
    throw new Error(message);
  }

  return res.json() as Promise<T>;
}

function formatApiError(error: unknown): string | null {
  if (!error) return null;
  if (typeof error === "string") return error;
  if (Array.isArray(error)) return error.map(String).join(", ");

  if (typeof error === "object") {
    const flattened = error as {
      formErrors?: unknown[];
      fieldErrors?: Record<string, unknown[]>;
    };
    const messages: string[] = [];

    for (const item of flattened.formErrors ?? []) {
      messages.push(String(item));
    }

    for (const [field, items] of Object.entries(flattened.fieldErrors ?? {})) {
      for (const item of items ?? []) {
        messages.push(`${field}: ${String(item)}`);
      }
    }

    if (messages.length > 0) return messages.join("\n");
    return JSON.stringify(error);
  }

  return String(error);
}

export type ProjectTypeName = "EXPO" | "XCODE" | "FLUTTER" | "REACT_NATIVE" | "MAUI" | "KMP" | "GRADLE";

export interface Build {
  id: string;
  projectId?: string;
  status: "QUEUED" | "STARTED" | "SUCCESS" | "FAILED";
  type: ProjectTypeName;
  platform?: "IOS" | "ANDROID"; // absent from servers that predate Android builds
  bundleId?: string;
  project?: {
    id: string;
    name: string;
    githubOwner: string;
    githubRepo: string;
  };
  githubRunId?: string | null;
  githubRunUrl?: string | null;
  githubWorkflowUrl?: string | null;
  buildNumber?: number | null;
  envProfileName?: string | null;
  ipaUrl?: string; // download URL of the artifact: .ipa (iOS), .aab or .apk (Android)
  logs?: string;
  submittedAt?: string | null;
  submitError?: string | null;
  createdAt: string;
}

export interface Project {
  id: string;
  name: string;
  type: ProjectTypeName;
  bundleId: string;
  githubOwner: string;
  githubRepo: string;
  defaultScheme?: string | null;
  appleKeyId: string | null;
  createdAt: string;
  updatedAt: string;
  _count: { builds: number };
  builds: Array<{ id: string; status: Build["status"]; createdAt: string }>;
}

export interface AppleApiKey {
  name?: string | null;
  appleKeyId: string;
  issuerId: string;
  createdAt: string;
}

export interface AndroidKeystoreSummary {
  applicationId: string;
  keyAlias: string;
  generated: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AndroidKeystoreExport {
  applicationId: string;
  keyAlias: string;
  keystoreBase64: string;
  storePassword: string;
  keyPassword: string;
  generated: boolean;
}

export async function triggerBuild(
  formData: FormData
): Promise<{
  buildId: string;
  projectId: string;
  status: string;
  keystoreGenerated?: boolean;
  envProfile?: { name: string; isDefault: boolean };
}> {
  return request("/builds", {
    method: "POST",
    body: formData,
  });
}

export async function getBuild(buildId: string): Promise<Build> {
  return request<Build>(`/builds/${buildId}`);
}

export async function listBuilds(): Promise<Build[]> {
  return request<Build[]>("/builds");
}

export async function listProjects(): Promise<Project[]> {
  return request<Project[]>("/builds/projects");
}

export async function listAppleKeys(): Promise<AppleApiKey[]> {
  return request<AppleApiKey[]>("/builds/keys");
}

export async function saveAppleKey(data: {
  appleKeyId: string;
  issuerId: string;
  p8Content: string;
  name?: string;
}): Promise<void> {
  return request("/builds/keys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function renameAppleKey(appleKeyId: string, name: string): Promise<void> {
  return request(`/builds/keys/${encodeURIComponent(appleKeyId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export async function deleteAppleKey(appleKeyId: string): Promise<void> {
  return request(`/builds/keys/${encodeURIComponent(appleKeyId)}`, { method: "DELETE" });
}

export async function listKeystores(): Promise<AndroidKeystoreSummary[]> {
  return request<AndroidKeystoreSummary[]>("/builds/keystores");
}

export async function saveKeystore(data: {
  applicationId: string;
  keystoreBase64: string;
  keyAlias: string;
  storePassword: string;
  keyPassword?: string;
  replace?: boolean;
}): Promise<void> {
  return request("/builds/keystores", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function exportKeystore(applicationId: string): Promise<AndroidKeystoreExport> {
  return request<AndroidKeystoreExport>(`/builds/keystores/${encodeURIComponent(applicationId)}/export`);
}

export async function deleteKeystore(applicationId: string): Promise<void> {
  return request(`/builds/keystores/${encodeURIComponent(applicationId)}`, { method: "DELETE" });
}

// Creates (or finds) the project for this repo + bundle/application ID without
// building it, so env variables can be set before the first build.
export async function registerProject(data: {
  type: ProjectTypeName;
  platform: "IOS" | "ANDROID";
  bundleId: string;
  githubRepo: string;
  projectName?: string;
}): Promise<{ projectId: string; name: string; created: boolean }> {
  return request("/builds/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

// ---- Env profiles and variables ----

export interface EnvVariableView {
  key: string;
  secret: boolean;
  value: string | null; // null for secret variables: they're write-only
  updatedAt: string;
}

export interface ProjectEnv {
  shared: EnvVariableView[];
  profiles: Array<{ name: string; isDefault: boolean; variables: EnvVariableView[] }>;
}

function envPath(projectId: string, rest = ""): string {
  return `/builds/projects/${encodeURIComponent(projectId)}/env${rest}`;
}

export async function getProjectEnv(projectId: string): Promise<ProjectEnv> {
  return request<ProjectEnv>(envPath(projectId));
}

export async function setEnvVariables(
  projectId: string,
  profile: string | null, // null = shared
  variables: Array<{ key: string; value: string; secret?: boolean }>
): Promise<void> {
  return request(envPath(projectId, "/variables"), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profile, variables }),
  });
}

export async function deleteEnvVariable(projectId: string, profile: string | null, key: string): Promise<void> {
  const query = profile ? `?profile=${encodeURIComponent(profile)}` : "";
  return request(envPath(projectId, `/variables/${encodeURIComponent(key)}${query}`), { method: "DELETE" });
}

export async function createEnvProfile(projectId: string, name: string, copyFrom?: string): Promise<void> {
  return request(envPath(projectId, "/profiles"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, copyFrom }),
  });
}

export async function updateEnvProfile(projectId: string, name: string, data: { name?: string; isDefault?: true }): Promise<void> {
  return request(envPath(projectId, `/profiles/${encodeURIComponent(name)}`), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function deleteEnvProfile(projectId: string, name: string): Promise<void> {
  return request(envPath(projectId, `/profiles/${encodeURIComponent(name)}`), { method: "DELETE" });
}

// ---- Over-the-air updates ----

export interface UpdateView {
  id: string;
  projectId: string;
  channelName: string;
  kind: "PUBLISH" | "REPUBLISH" | "ROLLBACK";
  status: "QUEUED" | "STARTED" | "PUBLISHED" | "FAILED";
  message: string | null;
  sourceUpdateId: string | null;
  githubRunId: string | null;
  logs: string | null;
  createdAt: string;
  live?: boolean; // only from listUpdates
  manifests: Array<{ id: string; platform: "IOS" | "ANDROID"; runtimeVersion: string; rollBackToEmbedded: boolean }>;
  project?: { githubOwner: string; githubRepo: string; name: string };
}

export async function createUpdate(
  formData: FormData
): Promise<{ updates: Array<{ id: string; projectId: string; channel: string; status: string }> }> {
  return request("/updates", { method: "POST", body: formData });
}

export async function listUpdates(params: { projectId?: string; channel?: string; limit?: number } = {}): Promise<UpdateView[]> {
  const query = new URLSearchParams();
  if (params.projectId) query.set("projectId", params.projectId);
  if (params.channel) query.set("channel", params.channel);
  if (params.limit) query.set("limit", String(params.limit));
  return request(`/updates?${query}`);
}

export async function getUpdate(updateId: string): Promise<UpdateView> {
  return request(`/updates/${encodeURIComponent(updateId)}`);
}

export async function rollbackUpdate(updateId: string): Promise<UpdateView> {
  return request(`/updates/${encodeURIComponent(updateId)}/rollback`, { method: "POST" });
}

export async function republishUpdate(updateId: string): Promise<UpdateView> {
  return request(`/updates/${encodeURIComponent(updateId)}/republish`, { method: "POST" });
}
