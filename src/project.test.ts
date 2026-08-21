import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  collectFlutterPathDependencies,
  commonPathAncestor,
  findGitRoot,
  parseIosPlatformVersion,
  parsePubspecPathDeps,
  resolveFlutterZipLayout,
} from "./project.js";

test("parsePubspecPathDeps reads path: entries", () => {
  const yaml = `
dependencies:
  flutter:
    sdk: flutter
  core:
    path: ../packages/core
  ui:
    path: "../packages/ui"
`;
  assert.deepEqual(parsePubspecPathDeps(yaml), ["../packages/core", "../packages/ui"]);
});

test("parseIosPlatformVersion reads Podfile and pbxproj forms", () => {
  assert.equal(parseIosPlatformVersion("platform :ios, '13.0'\n"), 13);
  assert.equal(parseIosPlatformVersion('platform :ios, "15.0"\n'), 15);
  assert.equal(parseIosPlatformVersion("IPHONEOS_DEPLOYMENT_TARGET = 12.0;"), 12);
  assert.equal(parseIosPlatformVersion("nothing here"), null);
});

test("commonPathAncestor returns the shared prefix", () => {
  const root = path.join(os.tmpdir(), "ferome-ancestor");
  const a = path.join(root, "client_app");
  const b = path.join(root, "packages", "core");
  assert.equal(commonPathAncestor([a, b]), root);
});

test("resolveFlutterZipLayout includes sibling path packages", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ferome-zip-"));
  const appDir = path.join(root, "client_app");
  const pkgDir = path.join(root, "packages", "core");
  fs.mkdirSync(appDir, { recursive: true });
  fs.mkdirSync(pkgDir, { recursive: true });
  fs.writeFileSync(
    path.join(appDir, "pubspec.yaml"),
    "name: app\ndependencies:\n  core:\n    path: ../packages/core\n"
  );
  fs.writeFileSync(path.join(pkgDir, "pubspec.yaml"), "name: core\n");

  const layout = resolveFlutterZipLayout(appDir);
  assert.equal(layout.zipRoot, root);
  assert.equal(layout.appRelPath, "client_app");
  assert.ok(layout.includeDirs.includes(pkgDir));

  const deps = collectFlutterPathDependencies(appDir);
  assert.ok(deps.includes(pkgDir));

  fs.rmSync(root, { recursive: true, force: true });
});

test("findGitRoot walks up to .git", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ferome-git-"));
  const nested = path.join(root, "client_app");
  fs.mkdirSync(nested, { recursive: true });
  fs.mkdirSync(path.join(root, ".git"));
  assert.equal(findGitRoot(nested), root);
  fs.rmSync(root, { recursive: true, force: true });
});
