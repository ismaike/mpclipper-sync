# MpClipper Sync

<p>
  <img src="https://img.shields.io/github/stars/ismaike/mpclipper-sync" alt="GitHub stars" vspace="4">
  <img src="https://img.shields.io/github/v/release/ismaike/mpclipper-sync" alt="GitHub release" vspace="4">
  <img src="https://img.shields.io/badge/Obsidian-0.15.0+-7C3AED?logo=obsidian&logoColor=white" alt="Obsidian 0.15.0+" vspace="4">
  <img src="https://img.shields.io/badge/Platform-Desktop%20%7C%20Mobile-blue" alt="Desktop and Mobile" vspace="4">
  <img src="https://img.shields.io/github/license/ismaike/mpclipper-sync" alt="MIT License" vspace="4">
</p>

English | [简体中文](README.zh.md)

An Obsidian plugin for one-way incremental sync of Markdown notes from S3-compatible cloud storage (AWS S3, Cloudflare R2, Aliyun OSS, Tencent COS, and MinIO) into your vault. Built for inbox-style clipping workflows where external services write `.md` files to cloud storage and Obsidian pulls new notes safely without ever overwriting or deleting your local edits.

## Features & Usage

Click the sync icon in Obsidian's left ribbon (or run **Open MpClipper Sync Center** from the command palette) to open the Sync Center workspace tab.

**Sync Center Dashboard** — Inspect a 4-stage live progress pipeline (list & scan, diff, concurrent download, snapshot), abort in-progress syncs instantly, review persistent sync history, filter runs by newly added or failed items, and click any synced note to open it directly in Obsidian.

**One-Way Local-Safe Incremental Sync** — Uses a snapshot-based set-difference model (`snapshot.json`) with original cloud key (`keyRaw`) fallback and persistent failure tracking (`failedKeys`). Local edits are never overwritten, local files are never deleted, notes you move out of your inbox folder are never re-downloaded, and failed downloads automatically retry on the next sync.

**Obsidian Base Generator** — Create a ready-to-use `.base` database directly from the Sync Center. The generator scans shared YAML frontmatter properties across all notes in your local sync folder — or performs a read-only sample of the 10 most recent cloud notes if your local folder is empty, without touching sync state or writing Markdown files — and generates table and cards views with live YAML preview.

**Multi-Cloud Object Storage** — Connect directly to AWS S3, Cloudflare R2, Aliyun OSS, Tencent COS, MinIO, or other S3-compatible buckets. Provider-aware settings automatically adapt endpoint placeholders and region detection.

**Live Path Mapping & Inbox Workflow** — Configure an optional cloud prefix, a local sync folder (recommended as an inbox such as `Inbox/MpClipper`), and whether to preserve date subfolders, with a real-time cloud-to-local path preview in settings.

**High Performance & Auto Sync** — Uses Obsidian's in-memory `TFile.stat` and direct folder subtree traversal for zero-I/O local scanning, max-page cloud listing (`MaxKeys = 1000` on desktop, `500` on mobile), compact stat-cached snapshots, fixed-size worker-pool downloads, and configurable background auto-sync intervals.

**Safe Config Backup & Migration** — Export settings to clipboard or file with optional Secret Key redaction (`***REDACTED***`), and import JSON configurations with real-time schema validation that preserves existing local secrets when importing redacted backups.

**Cross-Platform (Desktop & Mobile)** — Works on macOS, Windows, Linux, Android, and iOS with built-in Android WebView `SubtleCrypto` compatibility and container-query responsive layouts.

## Requirements

- An S3-compatible cloud storage bucket (AWS S3, Cloudflare R2, Aliyun OSS, Tencent COS, or MinIO)
- Read-only credentials with `ListBucket` and `GetObject` permissions
- Bucket CORS configured to allow `GET` and `HEAD` requests from Obsidian (`app://obsidian.md` or `*`)
- Obsidian v0.15.0+ (Obsidian Bases core plugin required only if opening generated `.base` files)
- Desktop & Mobile (macOS, Windows, Linux, Android, iOS)

## Installation

### From Obsidian Community Plugins (recommended)

1. Open Obsidian → Settings → Community plugins → Browse
2. Search for **MpClipper Sync** and click **Install**
3. Enable the plugin

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/ismaike/mpclipper-sync/releases)
2. Copy the files into `<your-vault>/.obsidian/plugins/mpclipper-sync/`
3. Reload Obsidian and enable **MpClipper Sync** in Community plugins

### From source (development)

Requires Node.js 16+ and `pnpm`:

```bash
git clone https://github.com/ismaike/mpclipper-sync.git
cd mpclipper-sync
pnpm install
pnpm run build
```

Install into a local Obsidian vault:

```bash
OBSIDIAN_VAULT_PATH="/path/to/your/vault" ./install-plugin.sh
```

### Development

```bash
# Watch mode with inline sourcemaps
pnpm run dev

# Type-check and minified production bundle
pnpm run build
```

## Configuration

Open **Settings → Community plugins → MpClipper Sync**:

- **Storage Provider**: Choose AWS S3 / compatible, Aliyun OSS, Tencent COS, or MinIO.
- **Bucket, Endpoint & Credentials**: Enter your bucket name, full endpoint URL, and read-only Access Key / Secret Key, then click **Test Connection** to verify reachability and CORS.
- **Cloud Prefix & Local Sync Folder**: Restrict remote listing to a prefix (optional) and set the local inbox folder. Check the live path preview to confirm where notes will land.
- **Preserve Date Subfolders**: Keep cloud subdirectory structure or flatten `.md` files into the sync folder.
- **Auto Sync & Concurrency**: Enable periodic background sync (5–120 minutes) and tune download concurrency (desktop defaults to 6; mobile is capped at 3 for WebView stability).

Minimal recommended IAM permissions:

```text
s3:ListBucket
s3:GetObject
```

## Privacy & Data Use

- **Direct storage connections only**: All network requests go directly from your device to the cloud storage endpoint you configure. There is no intermediary server, proxy, or backend operated by the plugin author.
- **No telemetry or unsolicited network activity**: MpClipper Sync does not collect analytics, usage telemetry, or note contents. Network activity occurs only during explicit syncs, scheduled auto-syncs, connection tests, or read-only Base property sampling when the local folder is empty.
- **Local credentials & state**: Credentials are stored locally in `<configDir>/plugins/mpclipper-sync/data.json`. Incremental sync state and run history are stored locally in `<configDir>/plugins/mpclipper-sync/snapshot.json` and `sync-history.json`.

## Troubleshooting

- **Connection test fails or reports CORS error**: Ensure your bucket CORS policy allows `GET` and `HEAD` from `app://obsidian.md` (or `*`) and that your IAM key has `ListBucket` and `GetObject` permissions.
- **Moved or deleted a note and want to pull it again**: Moving or deleting a synced note is respected by design. To re-pull missing cloud notes without overwriting files still in your sync folder, open **Settings → Advanced & Backup → Reset Snapshot**.
- **Need detailed sync diagnostics**: Enable **Debug Mode** in **Settings → Advanced & Backup**, or click **Copy Diagnostic Summary** in the Sync Center (secrets are never included).

If you run into a bug or have a feature request, please [submit a GitHub issue](https://github.com/ismaike/mpclipper-sync/issues).

## Architecture

```text
mpclipper-sync/
├── main.ts                                # Plugin entry, commands, ribbon, view & lifecycle wiring
├── styles.css                             # Scoped Obsidian-native & responsive styles
└── src/
    ├── types.ts                           # Settings schema & defaults
    ├── releaseNotes.ts                    # Offline version release notes & startup trigger logic
    ├── CryptoUtils.ts                     # Platform detection & Android WebView SubtleCrypto polyfill
    ├── Logger.ts                          # Modular debug logger
    ├── core/
    │   ├── SyncEngine.ts                  # Sync orchestrator, parallel I/O & 4-stage telemetry
    │   ├── DiffCalculator.ts              # Set-diff decision engine with keyRaw fallback & failedKeys
    │   ├── LocalScanner.ts                # Zero-I/O local vault subtree scanner (TFile.stat)
    │   ├── SnapshotManager.ts             # Compact snapshot persistence with stat-validated cache
    │   ├── SyncPlanExecutor.ts            # Depth-parallel folder creator & O(1) download worker pool
    │   ├── SyncHistoryManager.ts          # Recent sync run history persistence (sync-history.json)
    │   ├── BaseGenerator.ts               # Read-only property discovery & Obsidian .base YAML builder
    │   └── types.ts                       # Core entity, snapshot, history & execution types
    ├── storage/
    │   ├── ICloudStorageClient.ts         # Unified cloud storage interface
    │   ├── CloudStorageClientFactory.ts   # Provider & platform-aware client factory
    │   ├── BaseAwsS3Client.ts             # Shared S3 listing (MaxKeys=1000) & download logic
    │   ├── AwsS3Client.ts                 # Desktop AWS S3 / R2 / MinIO client
    │   ├── MobileCompatibleAwsS3Client.ts # Android/mobile WebView-safe S3 client
    │   ├── AliyunOSSClient.ts             # Aliyun OSS client
    │   ├── TencentCOSClient.ts            # Tencent COS client
    │   └── S3ApiClient.ts                 # Lazy client wrapper
    └── ui/
        ├── SyncCenterView.ts              # Custom Obsidian ItemView (Sync Center Dashboard)
        ├── SettingTab.ts                  # Tabbed settings UI with live path preview & validation
        ├── CreateBaseModal.ts             # Obsidian Base creation modal
        ├── ImportConfigModal.ts           # JSON config import modal with live schema validation
        ├── ConfirmResetModal.ts           # Snapshot reset confirmation modal
        ├── ConfirmClearHistoryModal.ts    # History clear confirmation modal
        └── ReleaseNotesModal.ts           # Offline upgrade release notes modal
```

## Contributing

Issues and focused pull requests are welcome. Please describe the problem, reproduction steps, environment (desktop/mobile and storage provider), and how the change was verified.

## License

Licensed under the [MIT License](LICENSE).
