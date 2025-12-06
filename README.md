# MpClipper Sync

<p align="center">
  <img src="https://img.shields.io/badge/Obsidian-0.15.0+-7C3AED?logo=obsidian&logoColor=white" alt="Obsidian">
  <img src="https://img.shields.io/badge/Platform-Desktop%20%7C%20Mobile-blue" alt="Platform">
  <img src="https://img.shields.io/badge/License-MIT-green" alt="License">
</p>

一个功能强大的 Obsidian 插件，用于从云存储（AWS S3、阿里云 OSS、腾讯云 COS、MinIO）同步 Markdown 文档到 Obsidian 笔记软件。

## ✨ 功能特性

- 🔄 **多云存储支持** - 支持 AWS S3、阿里云 OSS、腾讯云 COS、MinIO 等主流对象存储
- 📱 **跨平台** - 同时支持桌面端和移动端（Android/iOS）
- ⚡ **增量同步** - 基于 ETag 的智能增量同步，只下载变更文件
- 🔁 **断点续传** - 同步中断后可从断点继续，无需重新开始
- 🚀 **并发下载** - 支持多文件并发下载，提升同步效率
- ⏰ **自动同步** - 可配置定时自动同步，保持文档实时更新
- 📊 **同步统计** - 记录同步次数、耗时、文件数量等统计信息

## 📦 安装

### 手动安装

1. 下载最新的 [Release](https://github.com/ismaike/mpclipper-sync/releases) 压缩包
2. 解压到 Obsidian 插件目录：`<vault>/.obsidian/plugins/mpclipper-sync/`
3. 重启 Obsidian
4. 在设置中启用 `MpClipper Sync` 插件

### 从源码构建

```bash
# 克隆仓库
git clone https://github.com/ismaike/mpclipper-sync.git
cd mpclipper-sync

# 安装依赖
pnpm install

# 构建插件
pnpm run build

# 安装到 Obsidian vault（需先配置 install-plugin.sh）
./install-plugin.sh
```

## ⚙️ 配置

在 Obsidian 设置 → 第三方插件 → MpClipper Sync 中配置以下选项：

### 云存储配置

| 配置项 | 说明 |
|--------|------|
| Endpoint | 云存储服务端点 URL |
| Region | 存储区域（如 `us-east-1`、`cn-hangzhou`） |
| Bucket | 存储桶名称 |
| Access Key | 访问密钥 ID |
| Secret Key | 访问密钥密码 |
| Prefix | 同步路径前缀（可选） |

### 同步配置

| 配置项 | 说明 | 默认值 |
|--------|------|--------|
| 同步文件夹 | 本地存储同步文件的目录 | `synced` |
| 并发下载数 | 同时下载的文件数量 | 3 |
| 自动同步 | 是否启用自动同步 | 关闭 |
| 同步间隔 | 自动同步的时间间隔（分钟） | 30 |
| 冲突策略 | 文件冲突时的处理方式 | 保留较新 |

## 🚀 使用方法

### 手动同步

- **命令面板**: 按 `Ctrl/Cmd + P`，搜索「同步文档」
- **功能区按钮**: 点击左侧边栏的同步图标
- **状态栏**: 点击底部状态栏的「MpClipper Sync」

### 自动同步

在设置中启用「自动同步」并设置同步间隔，插件将按设定的时间间隔自动同步云端文档。

## 🏗️ 项目架构

```
src/
├── core/                          # 核心同步引擎
│   ├── SyncEngine.ts             # 同步引擎主类
│   ├── SnapshotManager.ts        # 快照管理
│   ├── DiffCalculator.ts         # 差异计算
│   └── SyncPlanExecutor.ts       # 同步计划执行器
├── storage/                       # 云存储客户端
│   ├── ICloudStorageClient.ts    # 统一接口定义
│   ├── AwsS3Client.ts            # AWS S3 客户端
│   ├── AliyunOSSClient.ts        # 阿里云 OSS 客户端
│   ├── TencentCOSClient.ts       # 腾讯云 COS 客户端
│   └── CloudStorageClientFactory.ts  # 客户端工厂
├── settings.ts                    # 插件设置界面
├── sync.ts                        # 同步逻辑
└── types.ts                       # 类型定义
```

## 🛠️ 开发

### 环境要求

- Node.js 16+
- pnpm（推荐）

### 开发命令

```bash
# 开发模式（带 watch）
pnpm run dev

# 生产构建
pnpm run build

# 更新版本号
pnpm run version

# 打包插件
./package-plugin.sh
```

### 技术栈

- **语言**: TypeScript
- **构建工具**: esbuild
- **云存储 SDK**: 
  - `@aws-sdk/client-s3` - AWS S3
  - `ali-oss` - 阿里云 OSS
  - `cos-js-sdk-v5` - 腾讯云 COS

## 📋 支持的云存储

| 存储服务 | 状态 | 说明 |
|----------|------|------|
| AWS S3 | ✅ | 完全支持 |
| 阿里云 OSS | ✅ | 通过 endpoint 自动检测 |
| 腾讯云 COS | ✅ | 通过 endpoint 自动检测 |
| MinIO | ✅ | 使用 S3 兼容接口 |
| 其他 S3 兼容存储 | ✅ | 使用 S3 兼容接口 |

## 📱 移动端支持

插件完全支持 Obsidian 移动端：

- Android 设备自动使用兼容客户端
- 包含 SubtleCrypto polyfill 支持
- 移动端/WebView 环境自动适配

## 🤝 贡献

欢迎提交 Issue 和 Pull Request！

1. Fork 本仓库
2. 创建特性分支 (`git checkout -b feature/AmazingFeature`)
3. 提交更改 (`git commit -m 'feat: Add some AmazingFeature'`)
4. 推送到分支 (`git push origin feature/AmazingFeature`)
5. 提交 Pull Request

## 📄 许可证

本项目基于 [MIT 许可证](LICENSE) 开源。

## 👨‍💻 作者

**MK** - [@ismaike](https://github.com/ismaike)

## 🔗 相关链接

- [Obsidian](https://obsidian.md/)
- [Obsidian 插件开发文档](https://docs.obsidian.md/Plugins/Getting+started/Build+a+plugin)

---

<p align="center">
  如果这个插件对你有帮助，请给个 ⭐️ Star 支持一下！
</p>

<p align="center">
  <img src="src/img/dingyuehao.png" alt="微信公众号" width="400">
</p>

