import { Notice, Plugin } from 'obsidian';
import { MainSettingTab } from './src/ui';
import { SyncEngine } from './src/core/SyncEngine';
import { DEFAULT_SETTINGS, DocumentSyncerSettings } from './src/types';
import { logger } from './src/Logger';
import { CryptoUtils } from './src/CryptoUtils';

export default class DocumentSyncerPlugin extends Plugin {
    settings: DocumentSyncerSettings;
    private syncEngine: SyncEngine | null = null;
    private autoSyncIntervalId: number | null = null;
    private isSyncing: boolean = false; // 同步状态标志
    private saveSettingsTimer: ReturnType<typeof setTimeout> | null = null; // 防抖定时器
    private pendingEngineReset: boolean = false; // 同步中收到设置变更，延迟重置引擎

    async onload() {
        await this.loadSettings();

        logger.setDebugEnabled(this.settings.debugMode || false);

        // 同步引擎将在需要时初始化（延迟初始化）

        // 添加设置选项卡
        this.addSettingTab(new MainSettingTab(this.app, this));

        // 添加同步命令
        this.addCommand({
            id: 'sync-documents',
            name: '同步文档',
            callback: async () => {
                await this.syncDocuments();
            },
        });

        // 添加功能区按钮
        this.addRibbonIcon('sync', '同步文档到 Obsidian', async () => {
            await this.syncDocuments();
        });

        // 添加状态栏项
        const statusBarItemEl = this.addStatusBarItem();
        statusBarItemEl.setText('MpClipper Sync');
        statusBarItemEl.onClickEvent(() => {
            this.syncDocuments();
        });

        // 如果启用了自动同步，启动自动同步
        if (this.settings.autoSync) {
            this.startAutoSync();
        }

        // 插件加载完成（移除了加载通知，避免每次启动都弹窗）
        logger.debug('MpClipper', 'MpClipper Sync 插件已加载');
    }

    onunload() {
        // 清理防抖定时器
        if (this.saveSettingsTimer !== null) {
            clearTimeout(this.saveSettingsTimer);
            this.saveSettingsTimer = null;
        }
        this.stopAutoSync();
        if (this.syncEngine) {
            this.syncEngine.abort();
            this.syncEngine = null;
        }
        // 重置静态初始化标志，防止热重载后状态污染
        CryptoUtils.reset();
    }

    async loadSettings() {
        const data = await this.loadData();
        
        // 合并默认设置和用户设置，确保向后兼容
        this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
    }

    async saveSettings() {
        await this.saveData(this.settings);
        // 防抖：用户停止输入500ms后才重置引擎，避免每次按键都重置
        if (this.saveSettingsTimer !== null) {
            clearTimeout(this.saveSettingsTimer);
        }
        this.saveSettingsTimer = setTimeout(() => {
            if (!this.isSyncing) {
                this.syncEngine = null; // 设置变更后重置引擎，下次同步重新初始化
            } else {
                this.pendingEngineReset = true; // 同步中，延迟到同步完成后重置
            }
            this.saveSettingsTimer = null;
        }, 500);
    }

    private getOrCreateSyncEngine(): SyncEngine {
        if (!this.syncEngine) {
            this.syncEngine = new SyncEngine(this.settings, this.app.vault);
        }
        return this.syncEngine;
    }

    async syncDocuments(): Promise<boolean> {
        // 检查是否有同步任务正在运行
        if (this.isSyncing) {
            new Notice('正在同步中，请稍后再试');
            return false;
        }
        
        try {
            // 设置同步状态为正在同步
            this.isSyncing = true;
            
            // 获取同步引擎（如未初始化则创建）
            const engine = this.getOrCreateSyncEngine();
            
            // 执行同步
            const result = await engine.sync();
            
            // 更新同步统计信息
            if (result.success && result.stats) {
                this.settings.syncStats.totalSyncs++;
                this.settings.syncStats.lastSyncDuration = result.duration;
                this.settings.syncStats.totalFilesDownloaded += result.stats.downloaded;
                this.settings.syncStats.totalBytesDownloaded += result.stats.bytesDownloaded ?? 0;
                
                // 计算累积平均同步时间
                const n = this.settings.syncStats.totalSyncs;
                if (n === 1) {
                    this.settings.syncStats.averageSyncDuration = result.duration;
                } else {
                    this.settings.syncStats.averageSyncDuration = 
                        ((this.settings.syncStats.averageSyncDuration * (n - 1)) + result.duration) / n;
                }
                
                // 更新时间戳
                this.settings.lastSyncTime = new Date().toLocaleString();
                this.settings.lastSyncTimestamp = Date.now();
                
                await this.saveSettings();
            }
            
            return result.success;
        } catch (error) {
            logger.error('MpClipper', '同步文档失败:', error);
            new Notice(`同步文档失败: ${(error as Error).message}`);
            return false;
        } finally {
            // 无论同步成功还是失败，都重置同步状态
            this.isSyncing = false;
            // 若同步期间收到设置变更，现在安全地重置引擎
            if (this.pendingEngineReset) {
                this.syncEngine = null;
                this.pendingEngineReset = false;
            }
        }
    }

    public getSyncProgress() {
        return this.syncEngine?.getCurrentProgress() || null;
    }

    public abortSync(): void {
        if (this.syncEngine && this.isSyncing) {
            this.syncEngine.abort();
        }
    }

    public async resetSyncState(): Promise<void> {
        const engine = this.getOrCreateSyncEngine();
        await engine.resetSyncState();
    }

    public async getSnapshotInfo(): Promise<{ timestamp: number; entityCount: number } | null> {
        const engine = this.getOrCreateSyncEngine();
        return await engine.getSnapshotInfo();
    }

    startAutoSync() {
        if (this.autoSyncIntervalId !== null) {
            this.stopAutoSync();
        }

        const intervalMinutes = this.settings.autoSyncInterval;
        if (!intervalMinutes || intervalMinutes <= 0) {
            logger.warn('MpClipper', 'autoSyncInterval 无效，自动同步未启动');
            return;
        }

        const intervalMs = intervalMinutes * 60 * 1000;
        this.autoSyncIntervalId = this.registerInterval(
            window.setInterval(() => {
                this.syncDocuments();
            }, intervalMs)
        );
    }

    stopAutoSync() {
        if (this.autoSyncIntervalId !== null) {
            window.clearInterval(this.autoSyncIntervalId);
            this.autoSyncIntervalId = null;
        }
    }

    restartAutoSync() {
        this.stopAutoSync();
        this.startAutoSync();
    }
}
