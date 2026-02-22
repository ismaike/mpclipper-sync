/**
 * 同步计划执行器
 * 负责生成执行计划并执行同步操作
 */

import { Vault, TFile, TFolder } from 'obsidian';
import { ICloudStorageClient } from '../storage';
import { logger } from '../Logger';
import { 
    MixedEntity, 
    SyncPlanItem, 
    ExecutionResult, 
    ExecutionProgress, 
    ProgressCallback 
} from './types';

/**
 * 执行器配置
 */
export interface SyncPlanExecutorOptions {
    /** 并发下载数量 */
    concurrency: number;
    /** 最大重试次数 */
    maxRetries: number;
    /** 同步文件夹路径 */
    syncFolder: string;
}

/**
 * 简单信号量实现
 * 用于控制并发数量
 */
class Semaphore {
    private permits: number;
    private waiting: Array<() => void> = [];

    constructor(permits: number) {
        this.permits = permits;
    }

    async acquire(): Promise<void> {
        if (this.permits > 0) {
            this.permits--;
            return;
        }

        return new Promise(resolve => {
            this.waiting.push(resolve);
        });
    }

    release(): void {
        if (this.waiting.length > 0) {
            const next = this.waiting.shift()!;
            next();
        } else {
            this.permits++;
        }
    }
}

export class SyncPlanExecutor {
    private vault: Vault;
    private s3Client: ICloudStorageClient;
    private options: SyncPlanExecutorOptions;

    constructor(
        vault: Vault, 
        s3Client: ICloudStorageClient, 
        options: SyncPlanExecutorOptions
    ) {
        this.vault = vault;
        this.s3Client = s3Client;
        this.options = options;
    }

    /**
     * 从决策结果生成执行计划
     * @param entities 带有决策的混合态实体列表
     * @returns 执行计划列表
     */
    generatePlan(entities: MixedEntity[]): SyncPlanItem[] {
        const plan: SyncPlanItem[] = [];
        const foldersToCreate = new Set<string>();

        logger.debug('SyncPlanExecutor', '开始生成执行计划', {
            totalEntities: entities.length
        });

        for (const entity of entities) {
            if (entity.decision === 'skip' || entity.decision === 'conflict_keep_local') {
                continue;
            }

            if (entity.decision === 'pull' || entity.decision === 'conflict_keep_remote') {
                if (entity.remote?.isFolder) {
                    foldersToCreate.add(entity.key);
                    logger.debug('SyncPlanExecutor', '添加目录创建任务', {
                        key: entity.key,
                        decision: entity.decision
                    });
                } else {
                    plan.push({
                        key: entity.key,
                        action: 'download',
                        entity,
                        priority: 2
                    });
                    logger.debug('SyncPlanExecutor', '添加文件下载任务', {
                        key: entity.key,
                        keyRaw: entity.remote?.keyRaw,
                        decision: entity.decision,
                        branch: entity.decisionBranch
                    });

                    const parentPath = this.getParentPath(entity.key);
                    if (parentPath) {
                        foldersToCreate.add(parentPath);
                    }
                }
            }
        }

        for (const folderPath of foldersToCreate) {
            plan.push({
                key: folderPath,
                action: 'create_folder',
                entity: { key: folderPath },
                priority: 1
            });
        }

        plan.sort((a, b) => a.priority - b.priority);

        const folderCount = plan.filter(p => p.action === 'create_folder').length;
        const downloadCount = plan.filter(p => p.action === 'download').length;
        
        logger.debug('SyncPlanExecutor', `生成计划: ${folderCount} 个目录, ${downloadCount} 个文件`);
        logger.debug('SyncPlanExecutor', '执行计划生成完成', {
            totalTasks: plan.length,
            folders: folderCount,
            downloads: downloadCount,
            downloadKeys: plan.filter(p => p.action === 'download').map(p => p.key)
        });

        return plan;
    }

    /**
     * 执行同步计划
     * @param plan 执行计划列表
     * @param onProgress 进度回调
     * @returns 执行结果
     */
    async executePlan(
        plan: SyncPlanItem[], 
        onProgress?: ProgressCallback
    ): Promise<ExecutionResult> {
        const result: ExecutionResult = {
            success: [],
            failed: [],
            failedFolders: [],
            skipped: [],
            bytesDownloaded: 0
        };

        if (plan.length === 0) {
            logger.debug('SyncPlanExecutor', '无需执行任何操作');
            return result;
        }

        // 分离目录和文件任务
        const folderTasks = plan.filter(p => p.action === 'create_folder');
        const downloadTasks = plan.filter(p => p.action === 'download');

        // 1. 先创建所有目录（顺序执行）
        for (const task of folderTasks) {
            try {
                await this.createFolder(task.key);
                // 目录创建成功不计入 success（避免 downloaded 统计偏高）
            } catch (error) {
                // 目录创建失败通常不是致命错误
                logger.warn('SyncPlanExecutor', `创建目录失败: ${task.key}`, error);
                result.failedFolders.push({ key: task.key, error: `创建目录失败: ${(error as Error).message}` });
            }
        }

        // 2. 并发下载文件
        const semaphore = new Semaphore(this.options.concurrency);
        let downloadedCount = 0;
        let skippedCount = 0;
        let failedCount = 0;

        const downloadPromises = downloadTasks.map(async (task) => {
            await semaphore.acquire();
            try {
                const downloadResult = await this.downloadFileWithRetry(task);

                switch (downloadResult.status) {
                    case 'success':
                        result.success.push(task.key);
                        result.bytesDownloaded += downloadResult.bytes;
                        downloadedCount++;
                        break;
                    case 'skipped':
                        result.skipped.push(task.key);
                        skippedCount++;
                        break;
                    case 'failed':
                        result.failed.push({ key: task.key, error: downloadResult.error || '下载失败' });
                        failedCount++;
                        break;
                }

                onProgress?.({
                    completed: downloadedCount,
                    failed: failedCount,
                    skipped: skippedCount,
                    total: downloadTasks.length,
                    currentFile: task.key
                });
            } catch (error) {
                const errorMessage = error instanceof Error ? error.message : String(error);
                result.failed.push({ key: task.key, error: errorMessage });
                failedCount++;
            } finally {
                semaphore.release();
            }
        });

        await Promise.all(downloadPromises);

        logger.debug('SyncPlanExecutor', `执行完成: 新增 ${result.success.length}, 跳过 ${result.skipped.length}, 失败 ${result.failed.length}`);
        return result;
    }

    /**
     * 创建目录
     */
    private async createFolder(relativePath: string): Promise<void> {
        const fullPath = this.getFullPath(relativePath);
        
        // 检查是否已存在
        const existing = this.vault.getAbstractFileByPath(fullPath);
        if (existing instanceof TFolder) {
            return; // 已存在
        }

        try {
            await this.vault.createFolder(fullPath);
        } catch (error) {
            const errorMessage = (error as Error).message?.toLowerCase() || '';
            // 如果是"已存在"错误，忽略
            if (errorMessage.includes('already exists') || errorMessage.includes('folder exists')) {
                return;
            }
            throw error;
        }
    }

    private async downloadFileWithRetry(task: SyncPlanItem): Promise<{ status: 'success' | 'skipped' | 'failed'; bytes: number; error?: string }> {
        const maxRetries = this.options.maxRetries;
        let lastError: string | undefined;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                const result = await this.downloadFile(task);
                return result;
            } catch (error) {
                lastError = error instanceof Error ? error.message : String(error);
                logger.warn('SyncPlanExecutor', `下载失败 (${attempt}/${maxRetries}): ${task.key}`, error);

                if (attempt < maxRetries) {
                    const delay = Math.pow(2, attempt) * 1000 + Math.random() * 500;
                    await this.sleep(delay);
                }
            }
        }

        return { status: 'failed', bytes: 0, error: lastError };
    }

    private async downloadFile(task: SyncPlanItem): Promise<{ status: 'success' | 'skipped'; bytes: number }> {
        const { entity } = task;
        const remoteKey = entity.remote?.keyRaw || entity.key;
        const fullPath = this.getFullPath(entity.key);

        const existing = this.vault.getAbstractFileByPath(fullPath);
        if (existing instanceof TFile) {
            return { status: 'skipped', bytes: 0 };
        }

        const parentPath = fullPath.substring(0, fullPath.lastIndexOf('/'));
        if (parentPath) {
            await this.ensureFolderExists(parentPath);
        }

        const content = await this.s3Client.downloadFile(remoteKey);
        if (content === null || content === undefined) {
            // downloadFile now throws on real S3 errors; this guards against empty file edge case
            throw new Error(`下载文件内容为空: ${remoteKey}`);
        }

        const bytes = new TextEncoder().encode(content).length;

        try {
            await this.vault.create(fullPath, content);
            return { status: 'success', bytes };
        } catch (error) {
            const errorMessage = (error as Error).message?.toLowerCase() || '';
            if (errorMessage.includes('already exists') || errorMessage.includes('file exists')) {
                return { status: 'skipped', bytes: 0 };
            }
            throw error;
        }
    }

    /**
     * 确保目录存在
     */
    private async ensureFolderExists(folderPath: string): Promise<void> {
        const existing = this.vault.getAbstractFileByPath(folderPath);
        if (existing instanceof TFolder) {
            return;
        }

        // 递归创建父目录
        const parentPath = folderPath.substring(0, folderPath.lastIndexOf('/'));
        if (parentPath) {
            await this.ensureFolderExists(parentPath);
        }

        try {
            await this.vault.createFolder(folderPath);
        } catch (error) {
            const errorMessage = (error as Error).message?.toLowerCase() || '';
            if (!errorMessage.includes('already exists') && !errorMessage.includes('folder exists')) {
                throw error;
            }
        }
    }

    /**
     * 获取完整路径（加上同步文件夹前缀）
     */
    private getFullPath(relativePath: string): string {
        if (this.options.syncFolder) {
            return `${this.options.syncFolder}/${relativePath}`;
        }
        return relativePath;
    }

    /**
     * 获取父目录路径
     */
    private getParentPath(path: string): string | null {
        const lastSlash = path.lastIndexOf('/');
        if (lastSlash > 0) {
            return path.substring(0, lastSlash);
        }
        return null;
    }

    /**
     * 睡眠
     */
    private sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

