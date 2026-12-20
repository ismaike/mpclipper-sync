/**
 * 主同步引擎
 * 整合所有模块，提供统一的同步入口
 */

import { Vault, TFolder, Notice } from 'obsidian';
import { S3ApiClient } from '../storage';
import { DocumentSyncerSettings, S3Object } from '../types';
import { SnapshotManager } from './SnapshotManager';
import { LocalScanner } from './LocalScanner';
import { DiffCalculator } from './DiffCalculator';
import { SyncPlanExecutor } from './SyncPlanExecutor';
import { logger } from '../Logger';
import { PlatformDetector } from '../CryptoUtils';
import { 
    Entity, 
    SyncResult, 
    ExecutionProgress, 
    ConflictAction,
    SyncTrigger,
    SyncStageTimings,
    SyncHistoryRecord,
    SyncHistoryDownloadedFile
} from './types';

/**
 * 同步引擎配置
 */
interface SyncEngineOptions {
    /** 冲突处理策略 */
    conflictAction?: ConflictAction;
    /** 并发下载数量 */
    concurrency?: number;
    /** 最大重试次数 */
    maxRetries?: number;
}

/**
 * 同步进度状态
 */
export type SyncStatus = 'idle' | 'listing' | 'scanning' | 'calculating' | 'syncing' | 'saving' | 'completed' | 'failed';

/**
 * 同步进度信息
 */
export interface SyncProgress {
    status: SyncStatus;
    stage?: 1 | 2 | 3 | 4;
    stages?: SyncStageTimings;
    message?: string;
    totalFiles?: number;
    completedFiles?: number;
    failedFiles?: number;
    currentFile?: string;
}

export class SyncEngine {
    private settings: DocumentSyncerSettings;
    private vault: Vault;
    private s3Client: S3ApiClient;
    private snapshotManager: SnapshotManager;
    private localScanner: LocalScanner;
    private diffCalculator: DiffCalculator;
    private planExecutor: SyncPlanExecutor;
    
    private currentProgress: SyncProgress | null = null;
    private isAborted = false;
    private progressListeners = new Set<(progress: SyncProgress) => void>();

    constructor(settings: DocumentSyncerSettings, vault: Vault, options?: SyncEngineOptions) {
        this.settings = settings;
        this.vault = vault;
        this.s3Client = new S3ApiClient(settings);
        this.snapshotManager = new SnapshotManager(vault);
        this.localScanner = new LocalScanner(vault);
        
        // 初始化差异计算器（动态保护用户的 vault.configDir 配置目录与 bookmarks.json）
        const configDir = (vault.configDir || '.obsidian').replace(/\/+$/, '');
        const protectedPaths = Array.from(new Set([`${configDir}/`, '.obsidian/', 'bookmarks.json']));
        this.diffCalculator = new DiffCalculator({
            conflictAction: options?.conflictAction || settings.conflictAction || 'keep_newer',
            protectedPaths
        });

        // 初始化执行器（移动端限制并发上限以保障 WebView 连接稳定性）
        const requestedConcurrency = options?.concurrency || settings.concurrentDownloads || 6;
        const effectiveConcurrency = PlatformDetector.isMobile()
            ? Math.min(requestedConcurrency, 3)
            : requestedConcurrency;

        this.planExecutor = new SyncPlanExecutor(
            vault,
            this.s3Client,
            {
                concurrency: effectiveConcurrency,
                maxRetries: options?.maxRetries || 3,
                syncFolder: settings.syncFolder
            }
        );
    }

    /**
     * 执行同步
     * @param trigger 触发方式（手动 / 自动 / 失败重试）
     * @returns 同步结果
     */
    async sync(trigger: SyncTrigger = 'manual'): Promise<SyncResult> {
        const startTime = Date.now();
        this.isAborted = false;
        const stages: SyncStageTimings = {};

        try {
            // 确保同步文件夹存在
            await this.ensureSyncFolderExists();

            // 1~3. 并行执行远端列举、本地扫描与快照加载，隐藏本地 I/O 延迟
            const listingStartTime = Date.now();
            this.updateProgress({
                status: 'listing',
                stage: 1,
                stages: { ...stages },
                message: '正在并行列举云端列表与扫描本地...',
                completedFiles: 0,
                failedFiles: 0,
                totalFiles: 0,
                currentFile: undefined
            });
            new Notice('📋 正在获取文件列表...');

            const [remoteEntities, localEntities, prevSnapshot] = await Promise.all([
                this.listRemoteEntities(),
                this.localScanner.scanLocalFiles(
                    this.settings.syncFolder,
                    { groupByDate: this.settings.groupByDate }
                ),
                this.snapshotManager.loadPrevSnapshot()
            ]);
            stages.listingMs = Date.now() - listingStartTime;

            if (this.isAborted) return this.abortedResult(startTime, trigger, stages);

            if (remoteEntities.length === 0) {
                new Notice('存储桶中没有文档');
                const duration = Date.now() - startTime;
                const historyRecord = this.buildHistoryRecord({
                    startedAt: startTime,
                    durationMs: duration,
                    trigger,
                    status: 'success',
                    stages,
                    stats: { downloaded: 0, skipped: 0, failed: 0, localRemoved: 0, bytesDownloaded: 0, total: 0 },
                    downloadedFiles: [],
                    failedFiles: []
                });
                this.updateProgress({ status: 'completed', stage: 4, stages: { ...stages }, message: '存储桶中没有文档' });
                return {
                    success: true,
                    duration,
                    stats: { downloaded: 0, skipped: 0, failed: 0, total: 0, localRemoved: 0, bytesDownloaded: 0 },
                    historyRecord
                };
            }

            const isFirstSync = !prevSnapshot;
            if (logger.isDebugEnabled()) {
                let localFileCount = 0;
                for (let i = 0; i < localEntities.length; i++) {
                    if (!localEntities[i].isFolder) localFileCount++;
                }
                logger.debug('SyncEngine', `远端文件数: ${remoteEntities.length}, 本地文件数: ${localFileCount}`);
                if (isFirstSync) {
                    logger.debug('SyncEngine', '首次同步，将下载所有远端文件');
                }
                if (prevSnapshot?.failedKeys?.length) {
                    logger.debug('SyncEngine', `上次同步有 ${prevSnapshot.failedKeys.length} 个失败文件待重试`);
                }
            }

            // 4. 构建混合态并计算决策
            const diffStartTime = Date.now();
            this.updateProgress({
                status: 'calculating',
                stage: 2,
                stages: { ...stages },
                message: '正在计算本地 / 云端 / 快照差异...'
            });
            const mixedEntities = this.diffCalculator.buildMixedEntities(
                localEntities,
                remoteEntities,
                prevSnapshot
            );
            const decisions = this.diffCalculator.calculateDecisions(mixedEntities);
            if (this.isAborted) return this.abortedResult(startTime, trigger, stages);

            // 5. 生成执行计划
            const plan = this.planExecutor.generatePlan(decisions);
            stages.diffMs = Date.now() - diffStartTime;

            let localRemovedCount = 0;
            let decisionSkippedCount = 0;
            for (let i = 0; i < decisions.length; i++) {
                const d = decisions[i];
                if (d.change === 'local_removed') localRemovedCount++;
                if (d.decision === 'skip') decisionSkippedCount++;
            }
            
            if (plan.length === 0) {
                stages.downloadMs = 0;
                const snapStart = Date.now();
                this.updateProgress({ status: 'saving', stage: 4, stages: { ...stages }, message: '正在校对增量快照...' });
                new Notice('没有新文档需要同步');
                // 仅当快照实体或失败记录有变化时才写盘，避免空转同步反复写大文件
                if (!this.snapshotManager.isSnapshotUnchanged(prevSnapshot, remoteEntities)) {
                    const newSnapshot = this.snapshotManager.buildSnapshotFromEntities(remoteEntities, listingStartTime);
                    await this.snapshotManager.saveSnapshot(newSnapshot);
                    stages.snapshotMs = Date.now() - snapStart;
                } else {
                    stages.snapshotMs = 0;
                }

                const duration = Date.now() - startTime;
                const historyRecord = this.buildHistoryRecord({
                    startedAt: startTime,
                    durationMs: duration,
                    trigger,
                    status: 'success',
                    stages,
                    stats: {
                        downloaded: 0,
                        skipped: decisions.length,
                        failed: 0,
                        localRemoved: localRemovedCount,
                        bytesDownloaded: 0,
                        total: decisions.length
                    },
                    downloadedFiles: [],
                    failedFiles: []
                });
                this.updateProgress({ status: 'completed', stage: 4, stages: { ...stages }, message: '同步完成，无新增文档' });
                
                return {
                    success: true,
                    duration,
                    stats: {
                        downloaded: 0,
                        skipped: decisions.length,
                        failed: 0,
                        total: decisions.length,
                        localRemoved: localRemovedCount,
                        bytesDownloaded: 0
                    },
                    historyRecord
                };
            }

            // 6. 执行同步计划
            let downloadCount = 0;
            for (let i = 0; i < plan.length; i++) {
                if (plan[i].action === 'download') downloadCount++;
            }
            const downloadStartTime = Date.now();
            this.updateProgress({ 
                status: 'syncing',
                stage: 3,
                stages: { ...stages },
                message: `正在同步 ${downloadCount} 个文件...`,
                totalFiles: downloadCount,
                completedFiles: 0,
                failedFiles: 0
            });
            new Notice(`${isFirstSync ? '首次' : '增量'}同步：准备同步 ${downloadCount} 个文档...`);

            const execResult = await this.planExecutor.executePlan(
                plan,
                (progress: ExecutionProgress) => {
                    this.updateProgress({
                        status: 'syncing',
                        stage: 3,
                        stages: { ...stages },
                        completedFiles: progress.completed,
                        failedFiles: progress.failed,
                        totalFiles: progress.total,
                        currentFile: progress.currentFile
                    });
                },
                () => this.isAborted
            );
            stages.downloadMs = Date.now() - downloadStartTime;

            if (this.isAborted) {
                return this.abortedResult(startTime, trigger, stages, execResult.downloadedFiles, execResult.bytesDownloaded, localRemovedCount, decisions.length);
            }

            // 7. 保存新快照（排除下载失败的文件并记录到 failedKeys，确保下次同步会重试）
            const snapStart = Date.now();
            this.updateProgress({ status: 'saving', stage: 4, stages: { ...stages }, message: '正在保存增量快照...' });
            const failedKeysList = execResult.failed.map(f => f.key);
            const failedKeys = new Set(failedKeysList);
            const successfulRemoteEntities = failedKeys.size > 0
                ? remoteEntities.filter(e => !failedKeys.has(e.key))
                : remoteEntities;
            if (failedKeys.size > 0) {
                logger.debug('SyncEngine', `快照排除 ${failedKeys.size} 个下载失败的文件并记录到 failedKeys，下次同步将重试`);
            }
            const newSnapshot = this.snapshotManager.buildSnapshotFromEntities(
                successfulRemoteEntities,
                listingStartTime,
                failedKeysList
            );
            await this.snapshotManager.saveSnapshot(newSnapshot);
            stages.snapshotMs = Date.now() - snapStart;

            // 8. 完成
            this.updateProgress({ status: 'completed', stage: 4, stages: { ...stages }, message: '同步完成' });

            const duration = Date.now() - startTime;
            const totalSkipped = execResult.skipped.length + decisionSkippedCount;
            const historyRecord = this.buildHistoryRecord({
                startedAt: startTime,
                durationMs: duration,
                trigger,
                status: execResult.failed.length > 0 ? 'partial' : 'success',
                stages,
                stats: {
                    downloaded: execResult.success.length,
                    skipped: totalSkipped,
                    failed: execResult.failed.length,
                    localRemoved: localRemovedCount,
                    bytesDownloaded: execResult.bytesDownloaded,
                    total: decisions.length
                },
                downloadedFiles: execResult.downloadedFiles,
                failedFiles: execResult.failed
            });

            const result: SyncResult = {
                success: true,
                duration,
                stats: {
                    downloaded: execResult.success.length,
                    skipped: totalSkipped,
                    failed: execResult.failed.length,
                    total: decisions.length,
                    localRemoved: localRemovedCount,
                    bytesDownloaded: execResult.bytesDownloaded
                },
                historyRecord
            };

            // 显示结果通知
            this.showResultNotice(result);

            return result;

        } catch (error) {
            logger.error('SyncEngine', '同步失败:', error);
            const errMsg = (error as Error).message;
            this.updateProgress({ status: 'failed', stages: { ...stages }, message: `同步失败: ${errMsg}` });
            new Notice(`同步失败: ${errMsg}`);

            const duration = Date.now() - startTime;
            const historyRecord = this.buildHistoryRecord({
                startedAt: startTime,
                durationMs: duration,
                trigger,
                status: 'failed',
                stages,
                stats: { downloaded: 0, skipped: 0, failed: 0, localRemoved: 0, bytesDownloaded: 0, total: 0 },
                downloadedFiles: [],
                failedFiles: [],
                error: errMsg
            });

            return {
                success: false,
                duration,
                error: errMsg,
                historyRecord
            };
        }
    }

    /**
     * 列举远端文件并转换为 Entity
     */
    private async listRemoteEntities(): Promise<Entity[]> {
        const s3Objects = await this.s3Client.listAllFiles();
        return this.convertS3ObjectsToEntities(s3Objects);
    }

    /**
     * 将 S3Object 转换为 Entity
     * 注意：当 groupByDate 为 false 时，会去重同名文件（保留最新的）
     */
    private convertS3ObjectsToEntities(s3Objects: S3Object[]): Entity[] {
        const entityMap = new Map<string, Entity>();
        const debugEnabled = logger.isDebugEnabled();
        const prefix = this.settings.s3FilePath;
        const prefixLen = prefix ? prefix.length : 0;
        const groupByDate = this.settings.groupByDate;

        if (debugEnabled) {
            logger.debug('SyncEngine', '开始转换S3对象到Entity', {
                inputCount: s3Objects.length,
                s3FilePath: prefix,
                groupByDate
            });
        }

        for (let i = 0; i < s3Objects.length; i++) {
            const obj = s3Objects[i];
            let relativePath = obj.key;
            if (prefixLen > 0 && relativePath.startsWith(prefix)) {
                relativePath = relativePath.slice(prefixLen);
            }
            if (relativePath.charCodeAt(0) === 47) {
                relativePath = relativePath.slice(1);
            }

            if (!groupByDate) {
                const lastSlash = relativePath.lastIndexOf('/');
                if (lastSlash >= 0) {
                    relativePath = relativePath.slice(lastSlash + 1);
                }
            }

            if (!relativePath) continue;

            const entity: Entity = {
                key: relativePath,
                keyRaw: obj.key,
                mtime: Math.floor(obj.lastModified.getTime() / 1000),
                size: obj.size,
                etag: obj.eTag,
                isFolder: false
            };

            const existing = entityMap.get(relativePath);
            if (existing) {
                if (entity.mtime > existing.mtime) {
                    if (debugEnabled) {
                        logger.debug('SyncEngine', '重复key保留较新版本', {
                            key: relativePath,
                            oldMtime: existing.mtime,
                            newMtime: entity.mtime,
                            oldKeyRaw: existing.keyRaw,
                            newKeyRaw: entity.keyRaw
                        });
                    }
                    entityMap.set(relativePath, entity);
                }
            } else {
                entityMap.set(relativePath, entity);
            }
        }

        const result = Array.from(entityMap.values());
        if (debugEnabled) {
            logger.debug('SyncEngine', 'S3对象转换完成', {
                inputCount: s3Objects.length,
                outputCount: result.length,
                deduplicated: s3Objects.length - result.length
            });
        }

        return result;
    }

    /**
     * 确保同步文件夹存在
     */
    private async ensureSyncFolderExists(): Promise<void> {
        if (!this.settings.syncFolder) {
            return;
        }

        const folder = this.vault.getAbstractFileByPath(this.settings.syncFolder);
        if (folder instanceof TFolder) {
            return;
        }

        try {
            await this.vault.createFolder(this.settings.syncFolder);
            logger.debug('SyncEngine', `创建同步文件夹: ${this.settings.syncFolder}`);
        } catch (error) {
            const errorMessage = (error as Error).message?.toLowerCase() || '';
            if (!errorMessage.includes('already exists') && !errorMessage.includes('folder exists')) {
                throw new Error(`创建同步文件夹失败: ${(error as Error).message}`);
            }
        }
    }

    /**
     * 更新进度并通知订阅者
     */
    private updateProgress(progress: Partial<SyncProgress>): void {
        this.currentProgress = {
            ...this.currentProgress,
            ...progress
        } as SyncProgress;
        for (const listener of this.progressListeners) {
            try {
                listener(this.currentProgress);
            } catch {
                // 忽略单个 UI 监听器异常，避免中断同步流程
            }
        }
    }

    /**
     * 订阅同步进度变化
     */
    public onProgress(listener: (progress: SyncProgress) => void): () => void {
        this.progressListeners.add(listener);
        return () => {
            this.progressListeners.delete(listener);
        };
    }

    /**
     * 获取当前进度
     */
    public getCurrentProgress(): SyncProgress | null {
        return this.currentProgress;
    }

    /**
     * 中止同步
     */
    public abort(): void {
        this.isAborted = true;
        new Notice('⏸️ 同步已中止');
    }

    /**
     * 构造单次同步历史记录
     */
    private buildHistoryRecord(input: Omit<SyncHistoryRecord, 'id'>): SyncHistoryRecord {
        return {
            id: `sync-${input.startedAt}-${Math.random().toString(36).slice(2, 7)}`,
            ...input
        };
    }

    /**
     * 返回中止结果
     */
    private abortedResult(
        startTime: number,
        trigger: SyncTrigger,
        stages: SyncStageTimings,
        downloadedFiles: SyncHistoryDownloadedFile[] = [],
        bytesDownloaded = 0,
        localRemoved = 0,
        total = 0
    ): SyncResult {
        const duration = Date.now() - startTime;
        const historyRecord = this.buildHistoryRecord({
            startedAt: startTime,
            durationMs: duration,
            trigger,
            status: 'aborted',
            stages,
            stats: {
                downloaded: downloadedFiles.length,
                skipped: 0,
                failed: 0,
                localRemoved,
                bytesDownloaded,
                total
            },
            downloadedFiles,
            failedFiles: [],
            error: '同步被用户中止'
        });
        return {
            success: false,
            duration,
            error: '同步被中止',
            historyRecord
        };
    }

    /**
     * 显示结果通知
     */
    private showResultNotice(result: SyncResult): void {
        if (!result.stats) return;

        const { downloaded, skipped, failed, total, localRemoved } = result.stats;
        const duration = result.duration;
        const durationText = duration > 60000 
            ? `${Math.round(duration / 60000)} 分钟` 
            : `${Math.round(duration / 1000)} 秒`;

        let message: string;
        
        if (downloaded === 0 && failed === 0) {
            // 没有新增也没有失败，说明所有文档都是跳过的
            message = `✅ 同步完成 (耗时 ${durationText})\n无新增文档，共 ${total} 个文档已是最新`;
        } else {
            message = `✅ 同步完成 (耗时 ${durationText})：`;
            
            if (downloaded > 0) {
                message += `\n• 新增文档：${downloaded} 个`;
            }
            if (skipped > 0) {
                message += `\n• 跳过文档：${skipped} 个`;
            }
            if (failed > 0) {
                message += `\n• 失败文档：${failed} 个`;
            }
        }

        // 如果有本地已移除的文件，额外提示
        if (localRemoved && localRemoved > 0) {
            message += `\n\n💡 ${localRemoved} 个文档因本地已移除而跳过`;
        }

        new Notice(message);

        if (failed > 0) {
            logger.warn('SyncEngine', `有 ${failed} 个文件同步失败，建议重新同步`);
        }
        
        if (localRemoved && localRemoved > 0) {
            logger.debug('SyncEngine', `${localRemoved} 个文件因本地已移除而跳过（如需重新同步，请使用"重置同步状态"功能）`);
        }
    }

    /**
     * 重置同步状态（清除快照）
     */
    async resetSyncState(): Promise<void> {
        await this.snapshotManager.clearSnapshot();
        new Notice('同步快照已重置，下次同步将进行全量同步');
    }

    /**
     * 获取快照信息
     */
    async getSnapshotInfo(): Promise<{ timestamp: number; entityCount: number; failedCount: number } | null> {
        return await this.snapshotManager.getSnapshotInfo();
    }
}
