# MpClipper Sync

One-way incremental Markdown sync plugin for **Obsidian** (Desktop & Mobile). Designed for inbox-style clipping workflows where external services write `.md` files to your S3-compatible cloud storage and Obsidian pulls new documents safely without ever overwriting or deleting your local notes.

一款面向桌面端与移动端的 Obsidian 单向增量同步插件：将云端对象存储（AWS S3 / Cloudflare R2 / 阿里云 OSS / 腾讯云 COS / MinIO）中的新 Markdown 剪藏安全拉取到 Obsidian，内置「同步中心」工作区视图与「创建 Obsidian Base 数据库」能力，始终保护本地笔记不被覆盖或删除。

## Features / 核心特性

- **Multi-Cloud Object Storage**: Supports AWS S3, Cloudflare R2, Aliyun OSS, Tencent COS, MinIO, and other S3-compatible services.
- **One-Way Local-Safe Incremental Sync**: Uses a snapshot-based set-difference model (`snapshot.json`) with `keyRaw` fallback and automatic retry for failed downloads (`failedKeys`). Never overwrites local edits, never deletes local files, and never re-downloads notes you moved out of your inbox folder.
- **Sync Center Dashboard**: Click the left ribbon sync icon to open a dedicated workspace tab featuring a 4-stage live progress pipeline, abort control, persistent sync history (`sync-history.json`), inbox triage list, and one-click note opening.
- **Obsidian Base Generator**: Create a ready-to-use `.base` database from the Sync Center by discovering shared YAML frontmatter properties across local synced notes (or read-only sampling the 10 most recent cloud notes if the local folder is empty, without touching sync state).
- **High Performance & Cross-Platform**: Zero-I/O local scanning via Obsidian's in-memory `TFile.stat`, max-page cloud listing (`MaxKeys = 1000` on desktop / `500` on mobile), concurrent worker pool downloads, and Android WebView `SubtleCrypto` compatibility.
- **Safe Config Backup & Migration**: Export/import settings via clipboard or file with optional secret redaction (`***REDACTED***`) and real-time JSON schema validation.

## Privacy & Network Disclosure / 隐私与网络说明

- **Direct Storage Connection Only**: This plugin connects **directly** from your device to the cloud storage endpoint you configure (AWS S3, Aliyun OSS, Tencent COS, MinIO, or S3-compatible). There is **no** intermediary server, proxy, or backend operated by the plugin author.
- **No Telemetry or Tracking**: The plugin does not collect, log, or transmit any analytics, usage metrics, or note contents to third parties.
- **Local Credential Storage**: Your Access Key and Secret Key are stored solely in your local Obsidian plugin settings (`<configDir>/plugins/mpclipper-sync/data.json`). We recommend creating a dedicated read-only sub-account/IAM user with only `ListBucket` and `GetObject` permissions.
- **Local State Files**: Incremental sync state and run history are stored locally in `<configDir>/plugins/mpclipper-sync/snapshot.json` and `sync-history.json`.

## Usage / 使用方法

1. Open **Settings → Community Plugins → MpClipper Sync** and configure your cloud storage provider, bucket, endpoint, and read-only credentials. Click **Test Connection** to verify CORS and permissions.
2. Configure your **Cloud Prefix** (optional), **Local Sync Folder** (recommended as an inbox folder such as `Inbox/MpClipper`), and **Preserve Date Subfolders** using the live path preview.
3. Click the **Sync** icon in Obsidian's left ribbon (or run command **Open MpClipper Sync Center**) to view sync progress, history, synced files, and create an Obsidian Base (`.base`).
4. Optionally enable **Auto Sync** to pull new documents periodically in the background.

## Installation / 安装

### From Obsidian Community Plugins (Recommended)

1. Open **Settings → Community Plugins → Browse**.
2. Search for **MpClipper Sync**, install, and enable it.

### Manual Installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/ismaike/mpclipper-sync/releases).
2. Copy them into `<your-vault>/.obsidian/plugins/mpclipper-sync/`.
3. Reload Obsidian and enable **MpClipper Sync** in Community Plugins.

## Development / 本地开发

Requires Node.js 16+ and `pnpm`:

```bash
pnpm install
pnpm run dev      # Watch mode with inline sourcemaps
pnpm run build    # Type-check + minified production bundle (main.js)
```

Install locally to a test vault:

```bash
OBSIDIAN_VAULT_PATH="/path/to/your/vault" ./install-plugin.sh
```

## License

Released under the [MIT License](LICENSE).
