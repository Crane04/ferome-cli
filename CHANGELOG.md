# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Fixed

- Native iOS archive no longer passes `PROVISIONING_PROFILE` on the `xcodebuild` command line. That setting was inherited by every CocoaPods target and failed with "does not support provisioning profiles."
- Archive is unsigned (`CODE_SIGNING_ALLOWED=NO`). The distribution certificate and Ferome profile are applied only at `exportArchive`, keyed by the app bundle id, using the profile **name** (not UUID) and `signingCertificate: iPhone Distribution`.
- Flutter config generation uses `flutter build ios --config-only --no-codesign` so the runner does not look for a development certificate Ferome never installs.
- Flutter CI disables Swift Package Manager. Plugins that are still CocoaPods-only (`sign_in_with_apple`, `flutter_image_compress_common`, and others) no longer get forced onto SPM.
- Workflow templates declare `build_number`. The Ferome API already sent it; GitHub rejected dispatch with HTTP 422 (`Unexpected inputs provided`).
- `ferome init` writes `.github/workflows` at the **git repository root**, not `cwd`. GitHub Actions only loads workflows from the repo root (nested Flutter apps under `client_app/` were a silent miss).
- Flutter `path:` packages outside the app directory are included in the upload zip. A `FEROME_APP_DIR` marker tells the runner where the app sits inside that zip.
- Flutter `--scheme prod` uses configuration `Release-prod` when that configuration exists, instead of hardcoding `Release`.
- `ferome builds` prints the full build id. `ferome status` accepts a unique prefix of that id.

### Added

- Preflight in `ferome build` before the macOS job: missing or stale workflow on the target repo, missing Flutter path packages, and a warning when the iOS deployment target is below 15 (current Flutter stable).
- Tests for the workflow_dispatch input contract (API payload keys ⊆ YAML inputs), unsigned archive, path-package zip layout, preflight, and build-id prefixes.

### Changed

- `--auto-submit` is documented as running in the same macOS job after a successful build for all native project types, not Expo only.
