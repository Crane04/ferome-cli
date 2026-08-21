import assert from "node:assert/strict";
import test from "node:test";
import { checkLocalWorkflowInputs, checkFlutterIosDeploymentTarget } from "./preflight.js";
import { workflowTemplate } from "./commands/workflow.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("checkLocalWorkflowInputs accepts the current Flutter template", () => {
  assert.equal(checkLocalWorkflowInputs(workflowTemplate("FLUTTER"), "flutter-ios-build.yml"), null);
});

test("checkLocalWorkflowInputs fails when build_number is missing", () => {
  const stale = `"on":
  workflow_dispatch:
    inputs:
      project_url:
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
      callback_url:
        required: true
        type: string
      upload_url:
        required: true
        type: string
      auto_submit:
        required: false
        type: boolean
        default: false
jobs:
  build:
    runs-on: macos-latest
`;
  const result = checkLocalWorkflowInputs(stale, "flutter-ios-build.yml");
  assert.ok(result);
  assert.match(result.message, /build_number/);
  assert.match(result.message, /ferome init --force/);
});

test("checkFlutterIosDeploymentTarget warns below iOS 15", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ferome-ios-"));
  fs.mkdirSync(path.join(root, "ios"));
  fs.writeFileSync(path.join(root, "ios", "Podfile"), "platform :ios, '13.0'\n");
  const warning = checkFlutterIosDeploymentTarget(root);
  assert.ok(warning);
  assert.match(warning.message, /13/);
  assert.match(warning.message, /15/);
  fs.rmSync(root, { recursive: true, force: true });
});
