# 项目修改历史

## 2025-07-09 - 移动端加密兼容性问题修复

### 改动点1：增强CryptoUtils.ts的polyfill安装验证机制 (src/CryptoUtils.ts:109-144)
**改动原因：**
- 原有polyfill安装缺乏验证步骤，可能导致安装失败但程序继续执行
- 增加了polyfill安装后的验证逻辑，确保SubtleCrypto API确实可用
- 改进错误处理，提供更详细的错误信息帮助调试

**具体改动：**
- 添加polyfillCrypto变量获取正确的polyfill实例
- 在安装后验证window.crypto.subtle.digest函数是否可用
- 增加详细的日志输出区分完整安装和部分安装
- 改进错误处理，在验证失败时正确设置_polyfillInstalled为false

### 改动点2：增强MobileCompatibleAwsS3Client的初始化重试机制 (src/MobileCompatibleAwsS3Client.ts:33-64)
**改动原因：**
- 移动端环境中polyfill安装可能需要额外时间，原有单次检查可能过早失败
- 用户反馈移动端仍有加密相关错误，需要更健壮的初始化流程
- 需要提供更详细的诊断信息帮助排查问题

**具体改动：**
- 添加重试机制，最多重试3次，每次间隔200ms
- 在初始化失败时输出详细的诊断信息
- 改进错误消息，包含环境信息帮助调试
- 增加更详细的日志记录跟踪初始化过程

### 问题背景
用户反馈在手机Obsidian中使用插件时出现加密处理问题，经分析是移动端WebView环境对Web Cryptography API支持不完整导致的AWS SDK兼容性问题。

### 解决效果
- 提高了polyfill安装的成功率和可靠性
- 增强了移动端环境下的错误处理和诊断能力
- 为用户提供了更清晰的错误信息和故障排除依据
- 确保加密环境在使用前完全就绪，减少运行时错误