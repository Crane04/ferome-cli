import assert from "node:assert/strict";
import test from "node:test";
import {
  API_DISPATCH_INPUT_NAMES,
  COMMON_WORKFLOW_INPUTS,
  missingWorkflowInputs,
  parseWorkflowDispatchInputs,
  renderCommonInputs,
} from "./workflow-inputs.js";
import { workflowTemplate } from "./commands/workflow.js";

const PROJECT_TYPES = ["EXPO", "XCODE", "FLUTTER", "REACT_NATIVE", "MAUI", "KMP"] as const;

test("API dispatch keys are a subset of the shared workflow input contract", () => {
  const declared = COMMON_WORKFLOW_INPUTS.map((input) => input.name);
  assert.deepEqual(missingWorkflowInputs(declared, API_DISPATCH_INPUT_NAMES), []);
  assert.ok(declared.includes("build_number"));
});

test("rendered commonInputs YAML declares every contract input", () => {
  const names = parseWorkflowDispatchInputs(`"on":
  workflow_dispatch:
    inputs:
${renderCommonInputs()}
jobs:
  build:
    runs-on: macos-latest
`);
  assert.deepEqual(names, COMMON_WORKFLOW_INPUTS.map((input) => input.name));
});

for (const type of PROJECT_TYPES) {
  test(`${type} workflow declares every API dispatch input`, () => {
    const yaml = workflowTemplate(type);
    const declared = parseWorkflowDispatchInputs(yaml);
    assert.deepEqual(
      missingWorkflowInputs(declared, API_DISPATCH_INPUT_NAMES),
      [],
      `${type} missing ${missingWorkflowInputs(declared, API_DISPATCH_INPUT_NAMES).join(", ")}`
    );
  });
}

test("native xcodebuild workflows archive unsigned and sign only at export", () => {
  for (const type of ["XCODE", "FLUTTER", "REACT_NATIVE", "KMP"] as const) {
    const yaml = workflowTemplate(type);
    const archive = yaml.split("- name: Build archive")[1]?.split("- name: Export IPA")[0] ?? "";
    assert.ok(archive.includes("CODE_SIGNING_ALLOWED=NO"), `${type} archive should disable signing`);
    assert.equal(
      archive.includes("PROVISIONING_PROFILE="),
      false,
      `${type} archive must not pass PROVISIONING_PROFILE (it is inherited by CocoaPods targets)`
    );
    assert.ok(yaml.includes("iPhone Distribution"), `${type} export should use iPhone Distribution`);
    assert.ok(yaml.includes("FEROME_PROFILE_NAME"), `${type} export should use the profile name`);
    assert.ok(yaml.includes("<key>teamID</key>"), `${type} ExportOptions should set teamID`);
  }
});

test("Flutter workflow generates unsigned config and disables SwiftPM", () => {
  const yaml = workflowTemplate("FLUTTER");
  assert.ok(yaml.includes("flutter config --no-enable-swift-package-manager"));
  assert.ok(yaml.includes("--config-only --release --no-codesign"));
  assert.ok(yaml.includes("Release-$SCHEME") || yaml.includes("Release-${SCHEME}") || yaml.includes('FLAVOR_CONFIG="Release-$SCHEME"'));
  assert.ok(yaml.includes("FEROME_APP_DIR"));
});
