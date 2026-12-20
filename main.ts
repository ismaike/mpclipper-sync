import { Notice, Plugin, TFolder } from 'obsidian';
import { MainSettingTab, SyncCenterView, VIEW_TYPE_SYNC_CENTER, CreateBaseModal, ReleaseNotesModal } from './src/ui';
import { SyncEngine, SyncProgress } from './src/core/SyncEngine';
import { SyncHistoryManager } from './src/core/SyncHistoryManager';
import { LocalScanner } from './src/core/LocalScanner';
import { SyncHistoryRecord, SyncTrigger } from './src/core/types';
import { DEFAULT_SETTINGS, DocumentSyncerSettings } from './src/types';
import { shouldShowReleaseNotesOnStartup } from './src/releaseNotes';
import { logger } from './src/Logger';
import { CryptoUtils } from './src/CryptoUtils';

export default class DocumentSyncerPlugin extends Plugin {
    settings: DocumentSyncerSettings;
    private syncEngine: SyncEngine | null = null;
    private historyManager: SyncHistoryManager | null = null;
    private hadExistingData = false;
    private autoSyncIntervalId: number | null = null;
    private nextAutoSyncAt: number | null = null;
    private isSyncing: boolean = false; // 同步状态标志
    private saveSettingsTimer: ReturnType<typeof setTimeout> | null = null; // 防抖定时器
    private pendingEngineReset: boolean = false; // 同步中收到设置变更，延迟重置引擎
    private statusBarItemEl: HTMLElement | null = null;
    private progressListeners = new Set<(progress: SyncProgress | null, isSyncing: boolean) => void>();
    private historyListeners = new Set<(records: SyncHistoryRecord[]) => void>();

    async onload() {
        await this.loadSettings();

        logger.setDebugEnabled(this.settings.debugMode || false);

        // 同步引擎将在需要时初始化（延迟初始化）

        this.historyManager = new SyncHistoryManager(this.app.vault);

        // 注册「MpClipper 同步中心」自定义工作区视图
        this.registerView(
            VIEW_TYPE_SYNC_CENTER,
            (leaf) => new SyncCenterView(leaf, this)
        );

        // 添加设置选项卡
        this.addSettingTab(new MainSettingTab(this.app, this));

        // 添加命令：直接同步 & 打开同步中心
        this.addCommand({
            id: 'sync-documents',
            name: '同步文档',
            callback: async () => {
                await this.syncDocuments('manual');
            },
        });

        this.addCommand({
            id: 'open-sync-center',
            name: '打开 MpClipper 同步中心',
            callback: async () => {
                await this.activateSyncCenterView();
            },
        });

        this.addCommand({
            id: 'show-release-notes',
            name: '查看更新说明',
            callback: () => {
                this.openReleaseNotesModal();
            },
        });

        // 左侧功能区同步图标：默认打开或聚焦「MpClipper 同步中心」页面
        this.addRibbonIcon('sync', '打开 MpClipper 同步中心', async () => {
            await this.activateSyncCenterView();
        });

        // 添加状态栏项：点击打开同步中心
        this.statusBarItemEl = this.addStatusBarItem();
        this.statusBarItemEl.setText('MpClipper Sync');
        this.statusBarItemEl.onClickEvent(() => {
            void this.activateSyncCenterView();
        });

        // 如果启用了自动同步，启动自动同步
        if (this.settings.autoSync) {
            this.startAutoSync();
        }

        // 等工作区布局就绪后检测版本更新，仅老用户升级时弹出一次更新说明
        this.app.workspace.onLayoutReady(() => {
            void this.checkAndShowReleaseNotes();
        });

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
        this.hadExistingData = !!data && typeof data === 'object' && Object.keys(data).length > 0;
        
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
            this.syncEngine.onProgress((progress) => {
                this.updateStatusBar(progress);
                this.notifyProgressListeners(progress);
            });
        }
        return this.syncEngine;
    }

    private updateStatusBar(progress: SyncProgress | null): void {
        if (!this.statusBarItemEl) return;
        if (!this.isSyncing || !progress) {
            this.statusBarItemEl.setText('MpClipper Sync');
            return;
        }
        if (progress.status === 'syncing' && progress.totalFiles && progress.totalFiles > 0) {
            const done = (progress.completedFiles ?? 0) + (progress.failedFiles ?? 0);
            this.statusBarItemEl.setText(`MpClipper Sync · ${done}/${progress.totalFiles}`);
        } else if (progress.status === 'listing' || progress.status === 'scanning' || progress.status === 'calculating') {
            this.statusBarItemEl.setText('MpClipper Sync · 同步中...');
        } else {
            this.statusBarItemEl.setText('MpClipper Sync');
        }
    }

    private notifyProgressListeners(progress: SyncProgress | null): void {
        for (const listener of this.progressListeners) {
            try {
                listener(progress, this.isSyncing);
            } catch {
                // 忽略单个 UI 监听器错误
            }
        }
    }

    public isSyncingNow(): boolean {
        return this.isSyncing;
    }

    public subscribeSyncProgress(listener: (progress: SyncProgress | null, isSyncing: boolean) => void): () => void {
        this.progressListeners.add(listener);
        return () => {
            this.progressListeners.delete(listener);
        };
    }

    public subscribeHistory(listener: (records: SyncHistoryRecord[]) => void): () => void {
        this.historyListeners.add(listener);
        return () => {
            this.historyListeners.delete(listener);
        };
    }

    private notifyHistoryListeners(records: SyncHistoryRecord[]): void {
        for (const listener of this.historyListeners) {
            try {
                listener(records);
            } catch {
                // 忽略单个 UI 监听器错误
            }
        }
    }

    public async getHistory(): Promise<SyncHistoryRecord[]> {
        if (!this.historyManager) {
            this.historyManager = new SyncHistoryManager(this.app.vault);
        }
        return await this.historyManager.loadHistory();
    }

    public async clearHistory(): Promise<void> {
        if (!this.historyManager) {
            this.historyManager = new SyncHistoryManager(this.app.vault);
        }
        await this.historyManager.clearHistory();
        this.notifyHistoryListeners([]);
    }

    public async activateSyncCenterView(): Promise<void> {
        const { workspace } = this.app;
        const existingLeaves = workspace.getLeavesOfType(VIEW_TYPE_SYNC_CENTER);
        if (existingLeaves.length > 0) {
            await workspace.revealLeaf(existingLeaves[0]);
            return;
        }

        const leaf = workspace.getLeaf('tab');
        await leaf.setViewState({
            type: VIEW_TYPE_SYNC_CENTER,
            active: true
        });
        await workspace.revealLeaf(leaf);
    }

    public openPluginSettings(): void {
        const appWithSetting = this.app as unknown as {
            setting?: { open: () => void; openTabById: (id: string) => void };
        };
        if (appWithSetting.setting) {
            appWithSetting.setting.open();
            appWithSetting.setting.openTabById(this.manifest.id);
        } else {
            new Notice('请在 Obsidian 设置 → 第三方插件 中打开 MpClipper Sync');
        }
    }

    public openCreateBaseModal(): void {
        new CreateBaseModal(this.app, this.settings).open();
    }

    public openReleaseNotesModal(previousVersion?: string): void {
        new ReleaseNotesModal(this.app, {
            currentVersion: this.manifest.version,
            previousVersion,
            showReleaseNotes: this.settings.showReleaseNotes !== false,
            onToggleAutoShow: (enabled) => {
                this.settings.showReleaseNotes = enabled;
                void this.saveData(this.settings);
            },
            onOpenSyncCenter: () => {
                void this.activateSyncCenterView();
            }
        }).open();
    }

    private async checkAndShowReleaseNotes(): Promise<void> {
        const decision = shouldShowReleaseNotesOnStartup({
            currentVersion: this.manifest.version,
            lastSeenVersion: this.settings.lastSeenVersion || '',
            hadExistingData: this.hadExistingData,
            showReleaseNotes: this.settings.showReleaseNotes !== false
        });

        if (decision.shouldPersistVersion) {
            this.settings.lastSeenVersion = this.manifest.version;
            await this.saveData(this.settings);
        }

        if (decision.shouldShow) {
            this.openReleaseNotesModal(decision.previousVersion);
        }
    }

    public revealSyncFolderInExplorer(): void {
        const folderPath = (this.settings.syncFolder || '').replace(/\/$/, '');
        if (!folderPath) {
            new Notice('当前同步目录为 Vault 根目录');
            return;
        }
        const folder = this.app.vault.getAbstractFileByPath(folderPath);
        if (!(folder instanceof TFolder)) {
            new Notice(`同步目录尚未创建：${folderPath}`);
            return;
        }
        const explorerLeaves = this.app.workspace.getLeavesOfType('file-explorer');
        if (explorerLeaves.length > 0) {
            const view = explorerLeaves[0].view as unknown as { revealInFolder?: (f: TFolder) => void };
            view.revealInFolder?.(folder);
            void this.app.workspace.revealLeaf(explorerLeaves[0]);
        } else {
            new Notice(`同步目录路径：${folderPath}`);
        }
    }

    public async scanInboxFiles(): Promise<Array<{ name: string; path: string; size: number; mtime: number }>> {
        const scanner = new LocalScanner(this.app.vault);
        const entities = await scanner.scanLocalFiles(this.settings.syncFolder, { groupByDate: true });
        const files: Array<{ name: string; path: string; size: number; mtime: number }> = [];
        for (let i = 0; i < entities.length; i++) {
            const e = entities[i];
            if (e.isFolder) continue;
            const lastSlash = e.keyRaw.lastIndexOf('/');
            files.push({
                name: lastSlash >= 0 ? e.keyRaw.slice(lastSlash + 1) : e.keyRaw,
                path: e.keyRaw,
                size: e.size,
                mtime: e.mtime
            });
        }
        files.sort((a, b) => b.mtime - a.mtime);
        return files;
    }

    public getNextAutoSyncAt(): number | null {
        return this.nextAutoSyncAt;
    }

    async syncDocuments(trigger: SyncTrigger = 'manual'): Promise<boolean> {
        // 检查是否有同步任务正在运行
        if (this.isSyncing) {
            new Notice('正在同步中，请稍后再试');
            return false;
        }
        
        try {
            // 设置同步状态为正在同步
            this.isSyncing = true;
            this.updateStatusBar({ status: 'listing', stage: 1, message: '正在获取文件列表...' });
            this.notifyProgressListeners({ status: 'listing', stage: 1, message: '正在获取文件列表...' });
            
            // 获取同步引擎（如未初始化则创建）
            const engine = this.getOrCreateSyncEngine();
            
            // 执行同步
            const result = await engine.sync(trigger);

            // 持久化单次同步历史记录并通知同步中心刷新
            if (result.historyRecord) {
                if (!this.historyManager) {
                    this.historyManager = new SyncHistoryManager(this.app.vault);
                }
                const updatedRecords = await this.historyManager.appendRecord(result.historyRecord);
                this.notifyHistoryListeners(updatedRecords);
            }
            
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
            if (this.settings.autoSync && this.settings.autoSyncInterval > 0) {
                this.nextAutoSyncAt = Date.now() + this.settings.autoSyncInterval * 60 * 1000;
            }
            this.updateStatusBar(null);
            this.notifyProgressListeners(this.syncEngine?.getCurrentProgress() ?? null);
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

    public async getSnapshotInfo(): Promise<{ timestamp: number; entityCount: number; failedCount: number } | null> {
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
        this.nextAutoSyncAt = Date.now() + intervalMs;
        this.autoSyncIntervalId = this.registerInterval(
            window.setInterval(() => {
                this.nextAutoSyncAt = Date.now() + intervalMs;
                void this.syncDocuments('auto');
            }, intervalMs)
        );
    }

    stopAutoSync() {
        if (this.autoSyncIntervalId !== null) {
            window.clearInterval(this.autoSyncIntervalId);
            this.autoSyncIntervalId = null;
        }
        this.nextAutoSyncAt = null;
    }

    restartAutoSync() {
        this.stopAutoSync();
        this.startAutoSync();
    }
}
