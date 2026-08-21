export const WORKFLOW_FILES: Record<
  "EXPO" | "XCODE" | "FLUTTER" | "REACT_NATIVE" | "MAUI" | "KMP",
  string
> = {
  EXPO: "expo-ios-build.yml",
  XCODE: "xcode-ios-build.yml",
  FLUTTER: "flutter-ios-build.yml",
  REACT_NATIVE: "react-native-ios-build.yml",
  MAUI: "maui-ios-build.yml",
  KMP: "kmp-ios-build.yml",
};

/**
 * The Ferome API's workflow_dispatch payload and the YAML `inputs:` block
 * must stay in sync. GitHub returns HTTP 422 ("Unexpected inputs provided")
 * when the API sends a key the workflow does not declare — that happened
 * when `build_number` shipped on the API before the CLI template.
 *
 * `API_DISPATCH_INPUT_NAMES` is the contract with the backend.
 * `COMMON_WORKFLOW_INPUTS` is what every generated workflow declares.
 * Tests assert the former ⊆ the latter, and that rendered YAML contains
 * every declared name.
 */

export interface WorkflowInputSpec {
  name: string;
  required: boolean;
  type: "string" | "boolean" | "number";
  default?: string | boolean | number;
}

/** Keys the Ferome API is known to send on workflow_dispatch. */
export const API_DISPATCH_INPUT_NAMES = [
  "project_url",
  "apple_api_key_id",
  "apple_issuer_id",
  "apple_api_key_content",
  "app_identifier",
  "scheme",
  "build_id",
  "callback_url",
  "upload_url",
  "auto_submit",
  "build_number",
] as const;

export const COMMON_WORKFLOW_INPUTS: WorkflowInputSpec[] = [
  { name: "project_url", required: true, type: "string" },
  { name: "apple_api_key_id", required: true, type: "string" },
  { name: "apple_issuer_id", required: true, type: "string" },
  { name: "apple_api_key_content", required: true, type: "string" },
  { name: "app_identifier", required: true, type: "string" },
  { name: "scheme", required: false, type: "string" },
  { name: "build_id", required: true, type: "string" },
  { name: "callback_url", required: true, type: "string" },
  { name: "upload_url", required: true, type: "string" },
  { name: "auto_submit", required: false, type: "boolean", default: false },
  { name: "build_number", required: false, type: "string", default: "1" },
];

export function renderCommonInputs(): string {
  return COMMON_WORKFLOW_INPUTS.map((input) => {
    const lines = [
      `      ${input.name}:`,
      `        required: ${input.required}`,
      `        type: ${input.type}`,
    ];
    if (input.default !== undefined) {
      lines.push(`        default: ${formatYamlScalar(input.default)}`);
    }
    return lines.join("\n");
  }).join("\n");
}

function formatYamlScalar(value: string | boolean | number): string {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  return JSON.stringify(value);
}

export function missingWorkflowInputs(
  declared: readonly string[],
  required: readonly string[] = API_DISPATCH_INPUT_NAMES
): string[] {
  const set = new Set(declared);
  return required.filter((name) => !set.has(name));
}

/**
 * Pulls `workflow_dispatch.inputs` key names out of a GitHub Actions YAML
 * file without a full YAML parser (the templates are indentation-regular).
 */
export function parseWorkflowDispatchInputs(yaml: string): string[] {
  const lines = yaml.split(/\r?\n/);
  let inDispatch = false;
  let inInputs = false;
  let inputsIndent = -1;
  const names: string[] = [];

  for (const line of lines) {
    if (/^"?on"?:/.test(line)) {
      inDispatch = false;
      inInputs = false;
      continue;
    }

    if (!inDispatch && /^\s+workflow_dispatch:\s*$/.test(line)) {
      inDispatch = true;
      continue;
    }

    if (inDispatch && !inInputs && /^\s+inputs:\s*$/.test(line)) {
      inInputs = true;
      inputsIndent = line.search(/\S/);
      continue;
    }

    if (!inInputs) continue;

    const indent = line.search(/\S/);
    if (indent === -1) continue;

    if (indent <= inputsIndent) {
      break;
    }

    const match = line.match(/^(\s+)([A-Za-z0-9_]+):\s*$/);
    if (match && match[1].length === inputsIndent + 2) {
      names.push(match[2]);
    }
  }

  return names;
}
