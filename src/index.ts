#!/usr/bin/env node
import { Command } from "commander";
import chalk from "chalk";
import packageJson from "../package.json";
import { loginCommand } from "./commands/login.js";
import { buildCommand } from "./commands/build.js";
import { statusCommand, buildsCommand, projectsCommand } from "./commands/status.js";
import { addKeyCommand, listKeysCommand, renameKeyCommand, removeKeyCommand } from "./commands/keys.js";
import { workflowCommand } from "./commands/workflow.js";
import { resetCommand } from "./commands/reset.js";
import { expoTokenCommand } from "./commands/expo.js";
import {
  addKeystoreCommand,
  exportKeystoreCommand,
  listKeystoresCommand,
  removeKeystoreCommand,
} from "./commands/keystore.js";

const program = new Command();

program
  .name("ferome")
  .description(chalk.bold("Build and release pipeline for mobile apps. Works from any OS."))
  .version(packageJson.version);

program
  .command("login")
  .description("Authenticate with GitHub")
  .action(loginCommand);

const keys = program
  .command("keys")
  .description("Manage Apple API keys");

keys
  .command("add")
  .description("Save an Apple App Store Connect API key")
  .option("--name <name>", "Label for this key, e.g. \"Production team\"")
  .option("--key-id <id>", "Apple App Store Connect API key ID")
  .option("--issuer-id <id>", "Apple issuer ID")
  .option("--file <path>", "Path to the .p8 private key file")
  .action(addKeyCommand);

keys
  .command("list")
  .description("List saved Apple API keys")
  .action(listKeysCommand);

keys
  .command("rename <keyId> <name>")
  .description("Rename a saved Apple API key")
  .action(renameKeyCommand);

keys
  .command("remove <keyId>")
  .description("Delete a saved Apple API key")
  .action(removeKeyCommand);

const keystore = program
  .command("keystore")
  .description("Manage Android upload keystores");

keystore
  .command("add")
  .description("Save an existing Android upload keystore for an app")
  .option("--app-id <id>", "Android application ID, e.g. com.yourco.app")
  .option("--file <path>", "Path to the .jks or .keystore file")
  .option("--alias <alias>", "Key alias")
  .option("--store-password <password>", "Keystore password (prompted for if omitted)")
  .option("--key-password <password>", "Key password, if different from the keystore password")
  .option("--force", "Replace a keystore already saved for this app")
  .action(addKeystoreCommand);

keystore
  .command("list")
  .description("List saved Android upload keystores")
  .action(listKeystoresCommand);

keystore
  .command("export")
  .description("Download an app's upload keystore and its passwords")
  .option("--app-id <id>", "Android application ID, e.g. com.yourco.app")
  .option("--out <path>", "Where to write the keystore (default: ./<app-id>-upload.keystore)")
  .action(exportKeystoreCommand);

keystore
  .command("remove <appId>")
  .description("Delete an app's upload keystore from Ferome")
  .option("--yes", "Skip the confirmation prompt")
  .action(removeKeystoreCommand);

const expo = program
  .command("expo")
  .description("Expo helper commands");

expo
  .command("token")
  .description("Show how to create and save the EXPO_TOKEN secret")
  .action(expoTokenCommand);

program
  .command("build")
  .description("Trigger an iOS or Android build for the current project")
  .option("--platform <platform>", "ios or android")
  .option("--project-name <name>", "Name to use when creating/updating the Ferome project")
  .option("--bundle-id <id>", "iOS bundle identifier (e.g. com.yourco.app)")
  .option("--application-id <id>", "Android application ID (e.g. com.yourco.app)")
  .option("--format <format>", "Android output: aab (Google Play, default) or apk")
  .option("--repo <owner/repo>", "GitHub repo to run the workflow in")
  .option("--apple-key-id <id>", "Apple App Store Connect API key ID (iOS)")
  .option("--scheme <scheme>", "Xcode scheme (iOS)")
  .option("--auto-submit", "Submit the built app to App Store Connect after a successful build (iOS)")
  .action((opts) =>
    buildCommand({
      projectName: opts.projectName,
      platform: opts.platform,
      bundleId: opts.bundleId,
      applicationId: opts.applicationId,
      format: opts.format,
      repo: opts.repo,
      appleKeyId: opts.appleKeyId,
      scheme: opts.scheme,
      autoSubmit: opts.autoSubmit,
    })
  );

program
  .command("init")
  .description("Set up the current project for Ferome builds")
  .option("--force", "Overwrite existing Ferome workflows")
  .option("--type <type>", "Project type to set up: EXPO, FLUTTER, REACT_NATIVE, MAUI, KMP, XCODE or GRADLE")
  .option("--platform <platform>", "ios, android or all (default: every platform the project has)")
  .action(workflowCommand);

program
  .command("workflow")
  .description("Install the Ferome GitHub Actions workflows in the current project")
  .option("--force", "Overwrite existing Ferome workflows")
  .option("--type <type>", "Project type to install workflows for: EXPO, FLUTTER, REACT_NATIVE, MAUI, KMP, XCODE or GRADLE")
  .option("--platform <platform>", "ios, android or all (default: every platform the project has)")
  .action(workflowCommand);

program
  .command("reset")
  .description("Reset saved Ferome settings for the current project")
  .action(resetCommand);

program
  .command("status <buildId>")
  .description("Check the status of a build")
  .action(statusCommand);

program
  .command("builds")
  .description("List your recent builds")
  .action(buildsCommand);

program
  .command("projects")
  .description("List your Ferome projects")
  .action(projectsCommand);

program.parse(process.argv);
