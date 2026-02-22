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
import { 
    Entity, 
    SyncResult, 
    ExecutionProgress, 
    ConflictAction 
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
export type SyncStatus = 'idle' | 'listing' | 'scanning' | 'calculating' | 'syncing' | 'completed' | 'failed';

/**
 * 同步进度信息
 */
export interface SyncProgress {
    status: SyncStatus;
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

    constructor(settings: DocumentSyncerSettings, vault: Vault, options?: SyncEngineOptions) {
        this.settings = settings;
        this.vault = vault;
        this.s3Client = new S3ApiClient(settings);
        this.snapshotManager = new SnapshotManager(vault);
        this.localScanner = new LocalScanner(vault);
        
        // 初始化差异计算器
        this.diffCalculator = new DiffCalculator({
            conflictAction: options?.conflictAction || settings.conflictAction || 'keep_newer',
            protectedPaths: ['.obsidian/', 'bookmarks.json']
        });

        // 初始化执行器
        this.planExecutor = new SyncPlanExecutor(
            vault,
            this.s3Client,
            {
                concurrency: options?.concurrency || settings.concurrentDownloads || 3,
                maxRetries: options?.maxRetries || 3,
                syncFolder: settings.syncFolder
            }
        );
    }

    /**
     * 执行同步
     * @returns 同步结果
     */
    async sync(): Promise<SyncResult> {
        const startTime = Date.now();
        this.isAborted = false;

        try {
            // 确保同步文件夹存在
            await this.ensureSyncFolderExists();

            // 1. 列举远端文件
            const listingStartTime = Date.now();
            this.updateProgress({ status: 'listing', message: '正在获取远端文件列表...' });
            new Notice('📋 正在获取文件列表...');
            
            const remoteEntities = await this.listRemoteEntities();
            if (this.isAborted) return this.abortedResult(startTime);

            if (remoteEntities.length === 0) {
                new Notice('存储桶中没有文档');
                return {
                    success: true,
                    duration: Date.now() - startTime,
                    stats: { downloaded: 0, skipped: 0, failed: 0, total: 0 }
                };
            }

            logger.debug('SyncEngine', `远端文件数: ${remoteEntities.length}`);

            // 2. 扫描本地文件（使用与远端相同的 groupByDate 设置，确保 key 匹配）
            this.updateProgress({ status: 'scanning', message: '正在扫描本地文件...' });
            const localEntities = await this.localScanner.scanLocalFiles(
                this.settings.syncFolder,
                { groupByDate: this.settings.groupByDate }
            );
            if (this.isAborted) return this.abortedResult(startTime);

            logger.debug('SyncEngine', `本地文件数: ${localEntities.filter(e => !e.isFolder).length}`);

            // 3. 加载上次快照
            this.updateProgress({ status: 'calculating', message: '正在计算同步差异...' });
            const prevSnapshot = await this.snapshotManager.loadPrevSnapshot();
            
            const isFirstSync = !prevSnapshot;
            if (isFirstSync) {
                logger.debug('SyncEngine', '首次同步，将下载所有远端文件');
            }

            // 设置上次同步时间戳（用于判断文件是否在上次同步之后创建）
            if (prevSnapshot) {
                this.diffCalculator.setLastSyncTimestamp(prevSnapshot.timestamp);
            }

            // 4. 构建混合态并计算决策
            const mixedEntities = this.diffCalculator.buildMixedEntities(
                localEntities,
                remoteEntities,
                prevSnapshot
            );
            const decisions = this.diffCalculator.calculateDecisions(mixedEntities);
            if (this.isAborted) return this.abortedResult(startTime);

            // 5. 生成执行计划
            const plan = this.planExecutor.generatePlan(decisions);
            
            if (plan.length === 0) {
                new Notice('没有新文档需要同步');
                // 仍然保存快照（更新时间戳）
                const newSnapshot = this.snapshotManager.buildSnapshotFromEntities(remoteEntities, listingStartTime);
                await this.snapshotManager.saveSnapshot(newSnapshot);
                
                return {
                    success: true,
                    duration: Date.now() - startTime,
                    stats: { downloaded: 0, skipped: decisions.length, failed: 0, total: decisions.length }
                };
            }

            // 6. 执行同步计划
            const downloadCount = plan.filter(p => p.action === 'download').length;
            this.updateProgress({ 
                status: 'syncing', 
                message: `正在同步 ${downloadCount} 个文件...`,
                totalFiles: downloadCount
            });
            new Notice(`${isFirstSync ? '首次' : '增量'}同步：准备同步 ${downloadCount} 个文档...`);

            const execResult = await this.planExecutor.executePlan(plan, (progress: ExecutionProgress) => {
                this.updateProgress({
                    status: 'syncing',
                    completedFiles: progress.completed,
                    failedFiles: progress.failed,
                    totalFiles: progress.total,
                    currentFile: progress.currentFile
                });
            });

            if (this.isAborted) return this.abortedResult(startTime);

            // 7. 保存新快照（排除下载失败的文件，确保下次同步会重试）
            const syncEndTime = Date.now(); // 毫秒，DiffCalculator.setLastSyncTimestamp() 内部会转换为秒
            const failedKeys = new Set(execResult.failed.map(f => f.key));
            const successfulRemoteEntities = failedKeys.size > 0
                ? remoteEntities.filter(e => !failedKeys.has(e.key))
                : remoteEntities;
            if (failedKeys.size > 0) {
                logger.debug('SyncEngine', `快照排除 ${failedKeys.size} 个下载失败的文件，下次同步将重试`);
            }
            const newSnapshot = this.snapshotManager.buildSnapshotFromEntities(successfulRemoteEntities, syncEndTime);
            await this.snapshotManager.saveSnapshot(newSnapshot);

            // 8. 完成
            this.updateProgress({ status: 'completed', message: '同步完成' });

            // 统计本地已移除的文件数
            const localRemovedCount = decisions.filter(d => d.change === 'local_removed').length;

            const result: SyncResult = {
                success: true,
                duration: Date.now() - startTime,
                stats: {
                    downloaded: execResult.success.length,
                    skipped: execResult.skipped.length + decisions.filter(d => d.decision === 'skip').length,
                    failed: execResult.failed.length,
                    total: decisions.length,
                    localRemoved: localRemovedCount,
                    bytesDownloaded: execResult.bytesDownloaded
                }
            };

            // 显示结果通知
            this.showResultNotice(result);

            return result;

        } catch (error) {
            logger.error('SyncEngine', '同步失败:', error);
            this.updateProgress({ status: 'failed', message: `同步失败: ${(error as Error).message}` });
            new Notice(`同步失败: ${(error as Error).message}`);

            return {
                success: false,
                duration: Date.now() - startTime,
                error: (error as Error).message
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

        logger.debug('SyncEngine', '开始转换S3对象到Entity', {
            inputCount: s3Objects.length,
            s3FilePath: this.settings.s3FilePath,
            groupByDate: this.settings.groupByDate
        });

        for (const obj of s3Objects) {
            let relativePath = obj.key;
            if (this.settings.s3FilePath && relativePath.startsWith(this.settings.s3FilePath)) {
                relativePath = relativePath.substring(this.settings.s3FilePath.length);
            }
            if (relativePath.startsWith('/')) {
                relativePath = relativePath.substring(1);
            }

            if (!this.settings.groupByDate) {
                const pathSegments = relativePath.split('/');
                relativePath = pathSegments.pop() || '';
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
                    logger.debug('SyncEngine', '重复key保留较新版本', {
                        key: relativePath,
                        oldMtime: existing.mtime,
                        newMtime: entity.mtime,
                        oldKeyRaw: existing.keyRaw,
                        newKeyRaw: entity.keyRaw
                    });
                    entityMap.set(relativePath, entity);
                }
            } else {
                entityMap.set(relativePath, entity);
            }
        }

        const result = Array.from(entityMap.values());
        logger.debug('SyncEngine', 'S3对象转换完成', {
            inputCount: s3Objects.length,
            outputCount: result.length,
            deduplicated: s3Objects.length - result.length
        });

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
     * 更新进度
     */
    private updateProgress(progress: Partial<SyncProgress>): void {
        this.currentProgress = {
            ...this.currentProgress,
            ...progress
        } as SyncProgress;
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
     * 返回中止结果
     */
    private abortedResult(startTime: number): SyncResult {
        return {
            success: false,
            duration: Date.now() - startTime,
            error: '同步被中止'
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
    async getSnapshotInfo(): Promise<{ timestamp: number; entityCount: number } | null> {
        return await this.snapshotManager.getSnapshotInfo();
    }
}
