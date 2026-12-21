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
  envImportCommand,
  envListCommand,
  envProfileCreateCommand,
  envProfileDefaultCommand,
  envProfileDeleteCommand,
  envProfileListCommand,
  envProfileRenameCommand,
  envSetCommand,
  envUnsetCommand,
} from "./commands/env.js";
import {
  addKeystoreCommand,
  exportKeystoreCommand,
  listKeystoresCommand,
  removeKeystoreCommand,
} from "./commands/keystore.js";
import {
  updateCommand,
  updatesListCommand,
  updatesRepublishCommand,
  updatesRollbackCommand,
} from "./commands/update.js";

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

const env = program
  .command("env")
  .description("Manage build-time environment variables and env profiles");

const projectOption = "--project <id>";
const projectHelp = "Ferome project ID (default: this directory's, created if it has none yet)";
const platformOption = "--platform <platform>";
const platformHelp = "ios or android: which app's project to create, if its IDs differ per platform";

env
  .command("list")
  .description("Show shared variables and each profile's (secret values are never shown)")
  .option(projectOption, projectHelp)
  .option(platformOption, platformHelp)
  .option("--profile <name>", "Show only this profile")
  .action(envListCommand);

env
  .command("set <KEY=VALUE...>")
  .description("Set variables (a bare KEY prompts for its value). Default target: the default profile")
  .option(projectOption, projectHelp)
  .option(platformOption, platformHelp)
  .option("--profile <name>", "Set in this profile")
  .option("--shared", "Set in the shared layer, used by every profile")
  .option("--plain", "Not secret: shown in the dashboard and not masked in build logs")
  .action(envSetCommand);

env
  .command("unset <KEY...>")
  .description("Remove variables. Default target: the default profile")
  .option(projectOption, projectHelp)
  .option(platformOption, platformHelp)
  .option("--profile <name>", "Remove from this profile")
  .option("--shared", "Remove from the shared layer")
  .action(envUnsetCommand);

env
  .command("import <file>")
  .description("Import every variable in a .env file. Default target: the default profile")
  .option(projectOption, projectHelp)
  .option(platformOption, platformHelp)
  .option("--profile <name>", "Import into this profile")
  .option("--shared", "Import into the shared layer")
  .option("--plain", "Import as plain (not secret) values")
  .action(envImportCommand);

const envProfile = env
  .command("profile")
  .description("Manage env profiles (staging, preview, production...)");

envProfile
  .command("list")
  .description("List env profiles")
  .option(projectOption, projectHelp)
  .option(platformOption, platformHelp)
  .action(envProfileListCommand);

envProfile
  .command("create <name>")
  .description("Create an env profile")
  .option(projectOption, projectHelp)
  .option(platformOption, platformHelp)
  .option("--copy-from <name>", "Start with a copy of another profile's variables")
  .action(envProfileCreateCommand);

envProfile
  .command("rename <name> <newName>")
  .description("Rename an env profile")
  .option(projectOption, projectHelp)
  .option(platformOption, platformHelp)
  .action(envProfileRenameCommand);

envProfile
  .command("default <name>")
  .description("Make a profile the default, used by builds without --profile")
  .option(projectOption, projectHelp)
  .option(platformOption, platformHelp)
  .action(envProfileDefaultCommand);

envProfile
  .command("delete <name>")
  .description("Delete an env profile and its variables")
  .option(projectOption, projectHelp)
  .option(platformOption, platformHelp)
  .option("--yes", "Skip the confirmation prompt")
  .action(envProfileDeleteCommand);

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
  .option("--profile <name>", "Env profile to build with (default: the project's default profile)")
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
      profile: opts.profile,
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
  .command("update")
  .description("Publish an over-the-air update of your Expo app's JavaScript and assets")
  .option("--profile <name>", "Env profile (and update channel) to publish to (default: the project's default profile)")
  .option("-m, --message <message>", "Short description of the update")
  .option("--platform <platform>", "ios, android or all (default: all)")
  .option("--no-wait", "Return once the update has started instead of waiting for it to publish")
  .action((opts) => updateCommand({ profile: opts.profile, message: opts.message, platform: opts.platform, wait: opts.wait }));

const updates = program
  .command("updates")
  .description("List, roll back and republish over-the-air updates");

updates
  .command("list")
  .description("List this app's updates; the live one on each channel is marked LIVE")
  .option("--profile <name>", "Only this channel")
  .action((opts) => updatesListCommand({ profile: opts.profile }));

updates
  .command("rollback")
  .description("Undo the live update on a channel")
  .option("--profile <name>", "Channel to roll back (default: the project's default profile)")
  .option("-y, --yes", "Don't ask for confirmation")
  .action((opts) => updatesRollbackCommand({ profile: opts.profile, yes: opts.yes }));

updates
  .command("republish <updateId>")
  .description("Make an older update live again on its channel")
  .action(updatesRepublishCommand);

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
