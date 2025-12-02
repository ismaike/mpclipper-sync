import { Notice, Plugin } from 'obsidian';
import { MainSettingTab } from './src/settings';
import { DocumentSyncer } from './src/sync';
import { DEFAULT_SETTINGS, DocumentSyncerSettings } from './src/types';

export default class DocumentSyncerPlugin extends Plugin {
    settings: DocumentSyncerSettings;
    private syncer: DocumentSyncer;
    private autoSyncIntervalId: number | null = null;
    private isSyncing: boolean = false; // 同步状态标志

    async onload() {
        await this.loadSettings();

        // 初始化同步器
        this.syncer = new DocumentSyncer(this.settings, this.app.vault);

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
        console.log('MpClipper Sync 插件已加载');
    }

    onunload() {
        this.stopAutoSync();
    }

    async loadSettings() {
        const data = await this.loadData();
        
        // 合并默认设置和用户设置，确保向后兼容
        this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
        
        // 向后兼容：确保新字段有默认值
        if (!this.settings.concurrentDownloads) {
            this.settings.concurrentDownloads = 3;
        }
        
        if (!this.settings.syncStats) {
            this.settings.syncStats = {
                totalSyncs: 0,
                lastSyncDuration: 0,
                averageSyncDuration: 0,
                totalFilesDownloaded: 0,
                totalBytesDownloaded: 0
            };
        }
        
        if (!this.settings.fileETags) {
            this.settings.fileETags = {};
        }
        
        // 清理过期的断点续传状态（超过1小时的）
        if (this.settings.resumeState && 
            Date.now() - this.settings.resumeState.timestamp > 60 * 60 * 1000) {
            console.log('清理过期的断点续传状态');
            this.settings.resumeState = undefined;
            await this.saveSettings();
        }
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }

    /**
     * 同步文档
     * 从服务器或 S3 同步文档，并保存同步进度
     */
    async syncDocuments(): Promise<boolean> {
        // 检查是否有同步任务正在运行
        if (this.isSyncing) {
            new Notice('正在同步中，请稍后再试');
            return false;
        }
        
        try {
            // 设置同步状态为正在同步
            this.isSyncing = true;
            
            // 在同步前显示通知
            new Notice('开始同步文档...');
            
            // 重新创建同步器以使用最新设置
            this.syncer = new DocumentSyncer(this.settings, this.app.vault);
            
            // 执行同步
            const success = await this.syncer.syncDocuments();
            
            // 如果同步成功，保存设置（包含更新的ETag映射表和统计信息）
            if (success) {
                await this.saveSettings();
            }
            
            return success;
        } catch (error) {
            console.error('同步文档失败:', error);
            new Notice(`同步文档失败: ${error.message}`);
            return false;
        } finally {
            // 无论同步成功还是失败，都重置同步状态
            this.isSyncing = false;
        }
    }

    /**
     * 获取当前同步进度
     */
    public getSyncProgress() {
        return this.syncer?.getCurrentProgress() || null;
    }

    /**
     * 中止同步
     */
    public abortSync(): void {
        if (this.syncer && this.isSyncing) {
            this.syncer.abortSync();
        }
    }

    /**
     * 启动自动同步
     */
    startAutoSync() {
        if (this.autoSyncIntervalId !== null) {
            this.stopAutoSync();
        }

        const intervalMs = this.settings.autoSyncInterval * 60 * 1000;
        this.autoSyncIntervalId = window.setInterval(() => {
            this.syncDocuments();
        }, intervalMs);
    }

    /**
     * 停止自动同步
     */
    stopAutoSync() {
        if (this.autoSyncIntervalId !== null) {
            window.clearInterval(this.autoSyncIntervalId);
            this.autoSyncIntervalId = null;
        }
    }

    /**
     * 重启自动同步（用于更新间隔时间）
     */
    restartAutoSync() {
        this.stopAutoSync();
        this.startAutoSync();
    }
}
