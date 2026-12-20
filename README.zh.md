# MpClipper Sync

<p>
  <img src="https://img.shields.io/github/stars/ismaike/mpclipper-sync" alt="GitHub stars" vspace="4">
  <img src="https://img.shields.io/github/v/release/ismaike/mpclipper-sync" alt="GitHub release" vspace="4">
  <img src="https://img.shields.io/badge/Obsidian-0.15.0+-7C3AED?logo=obsidian&logoColor=white" alt="Obsidian 0.15.0+" vspace="4">
  <img src="https://img.shields.io/badge/Platform-Desktop%20%7C%20Mobile-blue" alt="Desktop and Mobile" vspace="4">
  <img src="https://img.shields.io/github/license/ismaike/mpclipper-sync" alt="MIT License" vspace="4">
</p>

[English](README.md) | 简体中文

一款支持桌面端与移动端的 Obsidian 单向增量同步插件，用于将云端对象存储（AWS S3、Cloudflare R2、阿里云 OSS、腾讯云 COS、MinIO）中的 Markdown 剪藏安全拉取到本地笔记库。专为「收集箱」工作流设计：外部剪藏服务持续写入云端，Obsidian 只拉取新文档，绝不覆盖或删除你的本地笔记。

## 功能特性与使用

点击 Obsidian 左侧功能栏的同步图标（或在命令面板运行 **打开 MpClipper 同步中心**），即可在主工作区打开专属的「MpClipper 同步中心」页面。

**MpClipper 同步中心** — 提供 4 阶段实时可观测进度面板（列举与扫描、差异对比、并发下载、更新快照）、即时中止、持久化历史同步记录、按「有新增 / 有失败」筛选批次、收集箱待整理清单，以及点击文档直接打开笔记。

**单向本地安全增量同步** — 采用基于快照的集合差集模型（`snapshot.json`），结合原始云端路径（`keyRaw`）兜底与失败列表（`failedKeys`）追踪。绝不覆盖本地修改、绝不删除本地文档、已移出收集箱或本地删除的文章不会重复拉取，下载失败的文件将在下次同步自动重试。

**一键创建 Obsidian Base 数据库** — 直接在同步中心点击「创建数据库」，自动分析本地同步文件夹中所有文档的共有 YAML Frontmatter 属性（若本地尚无文档，则只读采样云端近 10 篇文档，不影响同步记录与快照），一键生成符合官方规范的 `.base` 表格与卡片视图并直接打开。

**多云对象存储支持** — 原生支持 AWS S3、Cloudflare R2、阿里云 OSS、腾讯云 COS、MinIO 及其他 S3 兼容存储；切换厂商时自动联动 Endpoint 示例与 Region 显隐。

**实时路径映射预览** — 在设置页修改云端路径前缀、本地同步文件夹或「保留云端日期子目录」开关时，实时预览云端对象到 Obsidian 本地路径的映射效果。

**极致性能与定时自动同步** — 基于 Obsidian 内存 `TFile.stat` 与子树遍历实现零磁盘 I/O 本地扫描，云端分页拉满至协议上限（桌面端 1000 / 移动端 500），配合紧凑指纹缓存快照与固定大小工作池并发下载；支持后台定时自动同步与倒计时展示。

**安全配置备份与迁移** — 支持复制到剪贴板或保存文件，默认提供「脱敏密钥」开关（导入脱敏备份时自动保留本地已有密文），导入弹窗提供实时 JSON Schema 校验。

**全平台适配** — 同时支持 macOS、Windows、Linux、Android 与 iOS，内置 Android WebView `SubtleCrypto` 兼容层与容器查询响应式布局。

## 使用前提

- 一个 S3 兼容对象存储桶（AWS S3、Cloudflare R2、阿里云 OSS、腾讯云 COS 或 MinIO）
- 具备只读权限（`ListBucket` 与 `GetObject`）的访问密钥
- 存储桶已配置 CORS 跨域规则，允许来自 Obsidian（`app://obsidian.md` 或 `*`）的 `GET` 和 `HEAD` 请求
- Obsidian v0.15.0+（仅在打开生成的 `.base` 文件时需要启用 Obsidian 核心插件 Bases）
- 桌面端与移动端均支持（macOS、Windows、Linux、Android、iOS）

## 安装

### 通过 Obsidian 社区插件市场安装（推荐）

1. 打开 Obsidian → 设置 → 第三方插件 → 浏览
2. 搜索 **MpClipper Sync** 并点击 **安装**
3. 启用插件

### 手动安装

1. 从最新 [GitHub Release](https://github.com/ismaike/mpclipper-sync/releases) 下载 `main.js`、`manifest.json` 和 `styles.css`
2. 复制到 `<你的仓库>/.obsidian/plugins/mpclipper-sync/`
3. 重启 Obsidian 或刷新插件列表，启用 **MpClipper Sync**

### 从源码构建

需要 Node.js 16+ 与 `pnpm`：

```bash
git clone https://github.com/ismaike/mpclipper-sync.git
cd mpclipper-sync
pnpm install
pnpm run build
```

安装到本地 Obsidian 仓库：

```bash
OBSIDIAN_VAULT_PATH="/你的/Obsidian/仓库路径" ./install-plugin.sh
```

### 开发命令

```bash
# 开发监听模式（带 inline sourcemap）
pnpm run dev

# 类型检查 + 生产压缩打包
pnpm run build
```

## 配置说明

打开 **设置 → 第三方插件 → MpClipper Sync**：

- **存储服务商**：选择 AWS S3 / 兼容、阿里云 OSS、腾讯云 COS 或 MinIO。
- **连接凭证**：填写存储桶名称、完整 Endpoint URL 与只读 Access Key / Secret Key，点击「测试连接」验证连通性与 CORS。
- **目录映射**：按需配置云端路径前缀、本地同步文件夹（建议设为独立收集箱如 `Inbox/MpClipper`）及是否保留云端日期子目录，并通过下方实时路径预览核对落盘位置。
- **定时同步与并发**：开启后台自动同步（5～120 分钟），按需调整并发下载数（桌面端默认 6，移动端自动限流 ≤ 3 以保障稳定）。

推荐授予子账号的最小只读权限：

```text
s3:ListBucket
s3:GetObject
```

## 隐私与数据说明

- **仅直连你配置的云存储**：所有网络请求均从本地设备直连你自行填写的对象存储端点，不存在任何插件作者运营的中转服务器或后端服务。
- **零遥测与零数据收集**：插件不收集任何使用统计、日志或笔记内容；仅在手动同步、定时自动同步、测试连接，以及本地为空时创建数据库采样云端近 10 篇属性时产生网络请求。
- **本地凭证与状态存储**：密钥仅保存在本地 `<configDir>/plugins/mpclipper-sync/data.json`；同步快照与历史记录保存在本地同目录的 `snapshot.json` 与 `sync-history.json`。

## 常见问题

- **连接测试失败或提示 CORS 错误**：请确认存储桶 CORS 规则放行了 `app://obsidian.md`（或 `*`）的 `GET`、`HEAD` 方法，且子账号具备 `ListBucket` 与 `GetObject` 权限。
- **移出收集箱或误删的文档想重新拉回**：插件默认尊重用户的移动/删除操作不会重复拉取；如需重拉缺失文档（不会覆盖仍留在同步目录的本地文件），可在「设置 → 高级与备份」中执行「重置快照」。
- **如何排查同步异常**：可在「设置 → 高级与备份」中开启调试日志模式，或在同步中心点击「复制诊断摘要」（不含密钥）。

遇到问题或有功能建议，欢迎提交 [GitHub Issue](https://github.com/ismaike/mpclipper-sync/issues)。

## 项目架构

```text
mpclipper-sync/
├── main.ts                                # 插件入口、命令、功能栏图标、视图注册与生命周期管理
├── styles.css                             # 作用域隔离的 Obsidian 原生与响应式样式
└── src/
    ├── types.ts                           # 插件配置类型与默认值
    ├── releaseNotes.ts                    # 离线版本更新说明与升级触发判断
    ├── CryptoUtils.ts                     # 平台检测与 Android WebView SubtleCrypto 兼容层
    ├── Logger.ts                          # 模块化调试日志器
    ├── core/
    │   ├── SyncEngine.ts                  # 同步编排、三路并行 I/O 与 4 阶段耗时追踪
    │   ├── DiffCalculator.ts              # 集合差集决策引擎（keyRaw 兜底 + failedKeys 重试）
    │   ├── LocalScanner.ts                # 零磁盘 I/O 本地子树扫描器（TFile.stat）
    │   ├── SnapshotManager.ts             # 紧凑快照持久化与指纹校验内存缓存
    │   ├── SyncPlanExecutor.ts            # 按层并发建目录与 O(1) 下载工作池
    │   ├── SyncHistoryManager.ts          # 最近 50 次同步历史持久化（sync-history.json）
    │   ├── BaseGenerator.ts               # 只读属性发现与 Obsidian .base YAML 生成器
    │   └── types.ts                       # 核心实体、快照、历史与执行类型定义
    ├── storage/
    │   ├── ICloudStorageClient.ts         # 云存储统一接口
    │   ├── CloudStorageClientFactory.ts   # 按厂商与平台自动适配的客户端工厂
    │   ├── BaseAwsS3Client.ts             # S3 基类（MaxKeys=1000 分页与下载）
    │   ├── AwsS3Client.ts                 # 桌面端 AWS S3 / R2 / MinIO 客户端
    │   ├── MobileCompatibleAwsS3Client.ts # Android / 移动端 WebView 兼容客户端
    │   ├── AliyunOSSClient.ts             # 阿里云 OSS 客户端
    │   ├── TencentCOSClient.ts            # 腾讯云 COS 客户端
    │   └── S3ApiClient.ts                 # 客户端延迟封装
    └── ui/
        ├── SyncCenterView.ts              # 自定义 Obsidian 工作区视图（同步中心）
        ├── SettingTab.ts                  # 三标签设置页（实时路径预览与失焦校验）
        ├── CreateBaseModal.ts             # 创建 Obsidian Base 数据库弹窗
        ├── ImportConfigModal.ts           # 带实时 Schema 校验的配置导入弹窗
        ├── ConfirmResetModal.ts           # 重置同步快照二次确认弹窗
        ├── ConfirmClearHistoryModal.ts    # 清空历史记录确认弹窗
        └── ReleaseNotesModal.ts           # 离线版本更新说明弹窗
```

## 参与贡献

欢迎提交 Issue 与聚焦的 Pull Request。提交 Issue 时请附带复现步骤、运行平台（桌面端/移动端）与使用的云存储类型，方便快速定位。

## 许可证

基于 [MIT 许可证](LICENSE) 开源。
