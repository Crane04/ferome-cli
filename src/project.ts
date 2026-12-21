import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import archiver from "archiver";

export type ProjectType = "EXPO" | "XCODE" | "FLUTTER" | "REACT_NATIVE" | "MAUI" | "KMP" | "GRADLE" | "UNKNOWN";
export type Platform = "ios" | "android";
export type AndroidFormat = "aab" | "apk";

export interface FeromeProjectConfig {
  projectId?: string;
  projectName?: string;
  type?: Exclude<ProjectType, "UNKNOWN">;
  platform?: Platform; // last platform built, the default for the next build
  bundleId?: string; // iOS
  githubRepo?: string;
  appleKeyId?: string; // iOS
  scheme?: string; // iOS
  applicationId?: string; // Android
  androidFormat?: AndroidFormat; // Android
}

const FEROME_DIR = ".ferome";
const FEROME_CONFIG = "config.json";

export function detectProjectType(dir: string): ProjectType {
  // Expo: has app.json or app.config.js/ts with expo field, or eas.json
  const appJson = path.join(dir, "app.json");
  const easJson = path.join(dir, "eas.json");

  if (fs.existsSync(easJson)) return "EXPO";

  if (fs.existsSync(appJson)) {
    try {
      const json = JSON.parse(fs.readFileSync(appJson, "utf8"));
      if (json.expo) return "EXPO";
    } catch {}
  }

  // Flutter: has pubspec.yaml and an ios/ Xcode project (Runner.xcodeproj/.xcworkspace)
  // and/or an android/ Gradle project
  const pubspecYaml = path.join(dir, "pubspec.yaml");
  if (fs.existsSync(pubspecYaml)) {
    if (hasIosDir(dir) || hasAndroidDir(dir)) return "FLUTTER";
  }

  // Bare React Native: package.json depends on react-native, with an ios/ Xcode
  // project and/or an android/ Gradle project
  const packageJson = path.join(dir, "package.json");
  if (fs.existsSync(packageJson)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(packageJson, "utf8"));
      const hasReactNative = Boolean(pkg.dependencies?.["react-native"] ?? pkg.devDependencies?.["react-native"]);
      if (hasReactNative && (hasIosDir(dir) || hasAndroidDir(dir))) return "REACT_NATIVE";
    } catch {}
  }

  // .NET MAUI: a .csproj (root or one level down) with <UseMaui>true</UseMaui>
  if (findMauiProjectFile(dir)) return "MAUI";

  // Kotlin Multiplatform: a Gradle root with a module using kotlin("multiplatform"),
  // and an iosApp/ Xcode project (the JetBrains-wizard direct-framework-embedding
  // layout) and/or an Android application module.
  const isGradleRoot = fs.existsSync(path.join(dir, "settings.gradle.kts")) || fs.existsSync(path.join(dir, "settings.gradle"));
  if (isGradleRoot && hasKotlinMultiplatformModule(dir)) {
    if (hasKmpIosApp(dir) || hasAndroidApplicationModule(dir)) return "KMP";
  }

  // Xcode: has a .xcodeproj or .xcworkspace
  if (hasXcodeProject(dir)) return "XCODE";

  // Native Android: a Gradle root with a com.android.application module
  if (isGradleRoot && hasAndroidApplicationModule(dir)) return "GRADLE";

  return "UNKNOWN";
}

function hasIosDir(dir: string): boolean {
  const iosDir = path.join(dir, "ios");
  return fs.existsSync(iosDir) && hasXcodeProject(iosDir);
}

function hasAndroidDir(dir: string): boolean {
  const androidDir = path.join(dir, "android");
  return (
    fs.existsSync(path.join(androidDir, "settings.gradle")) ||
    fs.existsSync(path.join(androidDir, "settings.gradle.kts")) ||
    fs.existsSync(path.join(androidDir, "app", "build.gradle")) ||
    fs.existsSync(path.join(androidDir, "app", "build.gradle.kts"))
  );
}

function hasKmpIosApp(dir: string): boolean {
  const iosAppDir = path.join(dir, "iosApp");
  return fs.existsSync(iosAppDir) && hasXcodeProject(iosAppDir);
}

// Covers the classic plugin id (id("com.android.application") / apply plugin:
// 'com.android.application') and the version-catalog alias the current Android
// Studio and KMP templates use (alias(libs.plugins.android.application)), whose
// real id only appears in gradle/libs.versions.toml.
function hasAndroidApplicationModule(dir: string): boolean {
  const catalog = path.join(dir, "gradle", "libs.versions.toml");
  const catalogDeclaresApp = fs.existsSync(catalog) && fs.readFileSync(catalog, "utf8").includes("com.android.application");

  return findGradleBuildFiles(dir).some((file) => {
    const content = fs.readFileSync(file, "utf8");
    if (content.includes("com.android.application")) return true;
    return catalogDeclaresApp && /alias\(\s*libs\.plugins\.[A-Za-z.]*android[A-Za-z.]*application\s*\)/i.test(content);
  });
}

// Which platforms a detected project can be built for, based on what's on disk.
export function supportedPlatforms(dir: string, type: Exclude<ProjectType, "UNKNOWN">): Platform[] {
  switch (type) {
    case "XCODE":
      return ["ios"];
    case "GRADLE":
      return ["android"];
    case "EXPO":
      return ["ios", "android"]; // managed projects generate both native projects
    case "FLUTTER":
    case "REACT_NATIVE": {
      const platforms: Platform[] = [];
      if (hasIosDir(dir)) platforms.push("ios");
      if (hasAndroidDir(dir)) platforms.push("android");
      return platforms;
    }
    case "KMP": {
      const platforms: Platform[] = [];
      if (hasKmpIosApp(dir)) platforms.push("ios");
      if (hasAndroidApplicationModule(dir)) platforms.push("android");
      return platforms;
    }
    case "MAUI": {
      const csproj = findMauiProjectFile(dir);
      const content = csproj ? fs.readFileSync(csproj, "utf8") : "";
      const platforms: Platform[] = [];
      if (/net\d+\.\d+-ios/.test(content)) platforms.push("ios");
      if (/net\d+\.\d+-android/.test(content)) platforms.push("android");
      return platforms;
    }
  }
}

function findCsprojFiles(dir: string): string[] {
  const results: string[] = [];

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".csproj")) {
      results.push(path.join(dir, entry.name));
    } else if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules" && entry.name !== "bin" && entry.name !== "obj") {
      const nested = path.join(dir, entry.name);
      for (const nestedEntry of fs.readdirSync(nested, { withFileTypes: true })) {
        if (nestedEntry.isFile() && nestedEntry.name.endsWith(".csproj")) {
          results.push(path.join(nested, nestedEntry.name));
        }
      }
    }
  }

  return results;
}

export function findMauiProjectFile(dir: string): string | null {
  for (const csproj of findCsprojFiles(dir)) {
    const content = fs.readFileSync(csproj, "utf8");
    if (/<UseMaui>\s*true\s*<\/UseMaui>/i.test(content)) return csproj;
  }
  return null;
}

function findGradleBuildFiles(dir: string): string[] {
  const results: string[] = [];

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && (entry.name === "build.gradle.kts" || entry.name === "build.gradle")) {
      results.push(path.join(dir, entry.name));
    } else if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules" && entry.name !== "build" && entry.name !== "iosApp") {
      const nested = path.join(dir, entry.name);
      for (const nestedEntry of fs.readdirSync(nested, { withFileTypes: true })) {
        if (nestedEntry.isFile() && (nestedEntry.name === "build.gradle.kts" || nestedEntry.name === "build.gradle")) {
          results.push(path.join(nested, nestedEntry.name));
        }
      }
    }
  }

  return results;
}

function hasKotlinMultiplatformModule(dir: string): boolean {
  // Covers both the classic DSL (kotlin("multiplatform") / id("org.jetbrains.kotlin.multiplatform"))
  // and the Gradle version-catalog convention used by the current JetBrains KMP wizard/template,
  // where build.gradle.kts only has an alias (e.g. alias(libs.plugins.kotlinMultiplatform)) and the
  // actual plugin id lives in gradle/libs.versions.toml.
  const filesToCheck = [...findGradleBuildFiles(dir), path.join(dir, "gradle", "libs.versions.toml")];

  for (const file of filesToCheck) {
    if (!fs.existsSync(file)) continue;
    const content = fs.readFileSync(file, "utf8");
    if (/kotlin\(\s*["']multiplatform["']\s*\)/.test(content) || content.includes("org.jetbrains.kotlin.multiplatform")) {
      return true;
    }
  }
  return false;
}

function hasXcodeProject(dir: string): boolean {
  const entries = fs.readdirSync(dir);
  return entries.some((e) => e.endsWith(".xcodeproj") || e.endsWith(".xcworkspace"));
}

export function findXcodeScheme(dir: string): string | null {
  const entries = fs.readdirSync(dir);
  const xcodeproj = entries.find((e) => e.endsWith(".xcodeproj"));
  if (xcodeproj) return path.basename(xcodeproj, ".xcodeproj");
  return null;
}

export function findBundleId(dir: string, type: ProjectType): string | null {
  if (type === "EXPO") return findExpoBundleId(dir);
  if (type === "XCODE") return findXcodeBundleId(dir);
  if (type === "FLUTTER" || type === "REACT_NATIVE") return findXcodeBundleId(path.join(dir, "ios"));
  if (type === "MAUI") return findMauiBundleId(dir);
  if (type === "KMP") return findKmpBundleId(dir) ?? findXcodeBundleId(path.join(dir, "iosApp"));
  return null;
}

// Accepts owner/repo, a github.com URL or an SSH remote, and returns owner/repo.
export function normalizeGitHubRepo(input: string): string {
  const trimmed = input.trim();
  const withoutProtocol = trimmed.replace(/^https?:\/\//, "").replace(/^git@github\.com:/, "github.com/");
  const withoutHost = withoutProtocol.replace(/^github\.com\//, "");
  return withoutHost.replace(/\.git$/, "").replace(/^\/+|\/+$/g, "");
}

// Falls back to the local git remote when no .ferome config has a saved repo yet
// (e.g. a fresh clone, or a project type like MAUI that has no package.json to
// infer anything from in the first place).
export function detectGitHubRepo(dir: string): string | null {
  let remoteUrl: string;
  try {
    remoteUrl = execSync("git remote get-url origin", { cwd: dir, stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return null;
  }

  if (!remoteUrl) return null;

  const withoutProtocol = remoteUrl.replace(/^https?:\/\//, "").replace(/^git@github\.com:/, "github.com/");
  const withoutHost = withoutProtocol.replace(/^github\.com\//, "");
  const repo = withoutHost.replace(/\.git$/, "").replace(/^\/+|\/+$/g, "");

  return /^[^/]+\/[^/]+$/.test(repo) ? repo : null;
}

export function readProjectConfig(dir: string): FeromeProjectConfig {
  const configPath = path.join(dir, FEROME_DIR, FEROME_CONFIG);
  if (!fs.existsSync(configPath)) return {};

  try {
    return JSON.parse(fs.readFileSync(configPath, "utf8")) as FeromeProjectConfig;
  } catch {
    return {};
  }
}

export function saveProjectConfig(dir: string, config: FeromeProjectConfig): void {
  const configDir = path.join(dir, FEROME_DIR);
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(
    path.join(configDir, FEROME_CONFIG),
    `${JSON.stringify(config, null, 2)}\n`,
    "utf8"
  );
}

export function resetProjectConfig(dir: string): boolean {
  const configPath = path.join(dir, FEROME_DIR, FEROME_CONFIG);
  if (!fs.existsSync(configPath)) return false;

  fs.unlinkSync(configPath);
  return true;
}

function findExpoBundleId(dir: string): string | null {
  const appJson = path.join(dir, "app.json");
  if (fs.existsSync(appJson)) {
    try {
      const json = JSON.parse(fs.readFileSync(appJson, "utf8"));
      const bundleId = json.expo?.ios?.bundleIdentifier ?? json.ios?.bundleIdentifier;
      if (typeof bundleId === "string" && bundleId.trim()) return bundleId.trim();
    } catch {}
  }

  for (const filename of ["app.config.js", "app.config.ts"]) {
    const configPath = path.join(dir, filename);
    if (!fs.existsSync(configPath)) continue;

    const content = fs.readFileSync(configPath, "utf8");
    const match = content.match(/bundleIdentifier\s*:\s*["']([^"']+)["']/);
    if (match?.[1]) return match[1].trim();
  }

  return null;
}

function findMauiBundleId(dir: string): string | null {
  const csproj = findMauiProjectFile(dir);
  if (!csproj) return null;

  const content = fs.readFileSync(csproj, "utf8");

  // Prefer an iOS-specific override (Condition mentioning "ios") over the shared default.
  const iosSpecific = [...content.matchAll(/<ApplicationId\s+Condition="[^"]*ios[^"]*"[^>]*>([^<]+)<\/ApplicationId>/gi)];
  if (iosSpecific[0]?.[1]) return iosSpecific[0][1].trim();

  return findMauiGenericApplicationId(content);
}

function findMauiGenericApplicationId(content: string): string | null {

  const generic = content.match(/<ApplicationId>([^<]+)<\/ApplicationId>/i);
  if (generic?.[1]) return generic[1].trim();

  return null;
}

// The KMP wizard template externalizes the bundle ID into iosApp/Configuration/Config.xcconfig
// (BUNDLE_ID=...) and project.pbxproj just references it as an unresolved "${BUNDLE_ID}${TEAM_ID}"
// build-setting placeholder, so the normal pbxproj PRODUCT_BUNDLE_IDENTIFIER lookup doesn't work here.
function findKmpBundleId(dir: string): string | null {
  const xcconfig = path.join(dir, "iosApp", "Configuration", "Config.xcconfig");
  if (!fs.existsSync(xcconfig)) return null;

  const content = fs.readFileSync(xcconfig, "utf8");
  const match = content.match(/^BUNDLE_ID\s*=\s*(.+)$/m);
  return match?.[1]?.trim() || null;
}

// ---- Android ----

export function findApplicationId(dir: string, type: ProjectType): string | null {
  if (type === "EXPO") return findExpoAndroidPackage(dir);
  if (type === "FLUTTER" || type === "REACT_NATIVE") return findGradleApplicationId(path.join(dir, "android"));
  if (type === "KMP" || type === "GRADLE") return findGradleApplicationId(dir);
  if (type === "MAUI") return findMauiAndroidApplicationId(dir);
  return null;
}

// The versionCode the project's own files declare, if any. Sent with each build
// so Ferome never numbers a build below what the user has already shipped.
export function findVersionCode(dir: string, type: ProjectType): number | null {
  if (type === "EXPO") {
    const versionCode = readAppJson(dir)?.expo?.android?.versionCode;
    return Number.isInteger(versionCode) ? versionCode : null;
  }
  if (type === "FLUTTER") {
    const pubspec = path.join(dir, "pubspec.yaml");
    if (!fs.existsSync(pubspec)) return null;
    const match = fs.readFileSync(pubspec, "utf8").match(/^version:\s*[^+\s]+\+(\d+)\s*$/m);
    return match ? Number(match[1]) : null;
  }
  if (type === "REACT_NATIVE") return findGradleVersionCode(path.join(dir, "android"));
  if (type === "KMP" || type === "GRADLE") return findGradleVersionCode(dir);
  if (type === "MAUI") {
    const csproj = findMauiProjectFile(dir);
    const match = csproj ? fs.readFileSync(csproj, "utf8").match(/<ApplicationVersion>\s*(\d+)\s*<\/ApplicationVersion>/i) : null;
    return match ? Number(match[1]) : null;
  }
  return null;
}

function readAppJson(dir: string): any | null {
  const appJson = path.join(dir, "app.json");
  if (!fs.existsSync(appJson)) return null;
  try {
    return JSON.parse(fs.readFileSync(appJson, "utf8"));
  } catch {
    return null;
  }
}

function findExpoAndroidPackage(dir: string): string | null {
  const json = readAppJson(dir);
  const pkg = json?.expo?.android?.package ?? json?.android?.package;
  if (typeof pkg === "string" && pkg.trim()) return pkg.trim();

  for (const filename of ["app.config.js", "app.config.ts"]) {
    const configPath = path.join(dir, filename);
    if (!fs.existsSync(configPath)) continue;

    const match = fs.readFileSync(configPath, "utf8").match(/\bpackage\s*:\s*["']([^"']+)["']/);
    if (match?.[1]) return match[1].trim();
  }

  return null;
}

// Gradle build files of the Android application module(s) under dir: the ones
// that apply com.android.application (or its catalog alias), else any that set
// an applicationId.
function findAndroidAppBuildFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const files = findGradleBuildFiles(dir).map((file) => ({ file, content: fs.readFileSync(file, "utf8") }));
  const appModules = files.filter(({ content }) =>
    content.includes("com.android.application") ||
    /alias\(\s*libs\.plugins\.[A-Za-z.]*android[A-Za-z.]*application\s*\)/i.test(content) ||
    /\bapplicationId\b/.test(content)
  );
  return appModules.map(({ file }) => file);
}

function findGradleApplicationId(dir: string): string | null {
  for (const file of findAndroidAppBuildFiles(dir)) {
    const content = fs.readFileSync(file, "utf8");
    // applicationId "x" (Groovy) / applicationId = "x" (Kotlin DSL)
    const match = content.match(/\bapplicationId\s*=?\s*["']([^"']+)["']/);
    if (match?.[1]) return match[1].trim();
  }
  for (const file of findAndroidAppBuildFiles(dir)) {
    // No explicit applicationId: AGP falls back to the namespace.
    const match = fs.readFileSync(file, "utf8").match(/\bnamespace\s*=?\s*["']([^"']+)["']/);
    if (match?.[1]) return match[1].trim();
  }
  return null;
}

function findGradleVersionCode(dir: string): number | null {
  for (const file of findAndroidAppBuildFiles(dir)) {
    const match = fs.readFileSync(file, "utf8").match(/\bversionCode\s*=?\s*(\d+)/);
    if (match) return Number(match[1]);
  }
  return null;
}

function findMauiAndroidApplicationId(dir: string): string | null {
  const csproj = findMauiProjectFile(dir);
  if (!csproj) return null;

  const content = fs.readFileSync(csproj, "utf8");
  const androidSpecific = [...content.matchAll(/<ApplicationId\s+Condition="[^"]*android[^"]*"[^>]*>([^<]+)<\/ApplicationId>/gi)];
  if (androidSpecific[0]?.[1]) return androidSpecific[0][1].trim();

  return findMauiGenericApplicationId(content);
}

function findXcodeBundleId(dir: string): string | null {
  const entries = fs.readdirSync(dir);
  const xcodeproj = entries.find((entry) => entry.endsWith(".xcodeproj"));
  if (!xcodeproj) return null;

  const pbxproj = path.join(dir, xcodeproj, "project.pbxproj");
  if (!fs.existsSync(pbxproj)) return null;

  const content = fs.readFileSync(pbxproj, "utf8");
  const match = content.match(/PRODUCT_BUNDLE_IDENTIFIER\s*=\s*([^;]+);/);
  if (!match?.[1]) return null;

  return match[1].trim().replace(/^"|"$/g, "");
}

// Paths every upload skips: dependencies, VCS, caches and build outputs.
const COMMON_ZIP_IGNORES = [
  "node_modules/**",
  ".git/**",
  ".ferome/**",
  ".dart_tool/**",
  ".gradle/**",
  "**/.gradle/**",
  "**/build/**",
  ".kotlin/**",
  ".expo/**",
  "dist/**",
  "build/**",
  "bin/**",
  "obj/**",
  "**/bin/**",
  "**/obj/**",
  "linux/**",
  "macos/**",
  "web/**",
  "windows/**",
  "*.ipa",
  "*.aab",
  "*.apk",
  "*.zip",
];

// The other platform's native project is dead weight in the upload.
const IOS_ZIP_IGNORES = [
  "ios/Pods/**",
  "ios/.symlinks/**",
  "ios/Flutter/ephemeral/**",
  "ios/Flutter/Generated.xcconfig",
  "ios/Flutter/flutter_export_environment.sh",
  "ios/Flutter/App.framework/**",
  "ios/Flutter/Flutter.framework/**",
  "ios/Flutter/Flutter.podspec",
  "ios/Flutter/.last_build_id",
  "android/**",
];

const ANDROID_ZIP_IGNORES = [
  "ios/**",
  "iosApp/**",
  // local.properties holds this machine's sdk.dir (and flutter.sdk), which
  // would point Gradle at a path that doesn't exist on the runner.
  "**/local.properties",
  "**/.cxx/**",
  "**/.externalNativeBuild/**",
];

// Both platforms' native projects, minus their build outputs: an over-the-air
// update's runtime version can depend on either.
const ALL_PLATFORMS_ZIP_IGNORES = [
  ...IOS_ZIP_IGNORES.filter((pattern) => pattern !== "android/**"),
  ...ANDROID_ZIP_IGNORES.filter((pattern) => pattern !== "ios/**" && pattern !== "iosApp/**"),
];

// File the CLI adds to a Flutter upload with the Flutter version to build
// with. The workflows install exactly that version.
export const FLUTTER_VERSION_FILE = ".ferome-flutter-version";

// The Flutter version this project builds with locally: FVM's pin if there is
// one, else the flutter on PATH. Null if neither can be read.
export function findFlutterVersion(dir: string): string | null {
  const valid = (v: unknown) => (typeof v === "string" && /^\d+\.\d+\.\d+([-+.][0-9A-Za-z.]+)?$/.test(v.trim()) ? v.trim() : null);

  for (const [file, field] of [[".fvmrc", "flutter"], [".fvm/fvm_config.json", "flutterSdkVersion"]] as const) {
    try {
      const pinned = valid(JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"))[field]);
      if (pinned) return pinned;
    } catch {}
  }

  try {
    const out = execSync("flutter --version --machine", { cwd: dir, stdio: ["ignore", "pipe", "ignore"], timeout: 60000 }).toString();
    return valid((JSON.parse(out.slice(out.indexOf("{"))) as { frameworkVersion?: string }).frameworkVersion);
  } catch {
    return null;
  }
}

export function zipProject(
  dir: string,
  outputPath: string,
  platform: Platform | "all" = "ios",
  extraFiles: Record<string, string> = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outputPath);
    const archive = archiver("zip", { zlib: { level: 6 } });

    output.on("close", resolve);
    archive.on("error", reject);

    archive.pipe(output);

    // Add project files, skip common noise
    archive.glob("**/*", {
      cwd: dir,
      ignore: [
        ...COMMON_ZIP_IGNORES,
        ...(platform === "all" ? ALL_PLATFORMS_ZIP_IGNORES : platform === "android" ? ANDROID_ZIP_IGNORES : IOS_ZIP_IGNORES),
      ],
    });

    for (const [name, content] of Object.entries(extraFiles)) {
      archive.append(content, { name });
    }

    archive.finalize();
  });
}
