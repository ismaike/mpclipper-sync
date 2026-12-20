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

export class SyncPlanExecutor {
    private vault: Vault;
    private s3Client: ICloudStorageClient;
    private options: SyncPlanExecutorOptions;
    private readonly textEncoder = new TextEncoder();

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
        const debugEnabled = logger.isDebugEnabled();

        if (debugEnabled) {
            logger.debug('SyncPlanExecutor', '开始生成执行计划', {
                totalEntities: entities.length
            });
        }

        for (let i = 0; i < entities.length; i++) {
            const entity = entities[i];
            if (entity.decision === 'skip' || entity.decision === 'conflict_keep_local') {
                continue;
            }

            if (entity.decision === 'pull' || entity.decision === 'conflict_keep_remote') {
                if (entity.remote?.isFolder) {
                    foldersToCreate.add(entity.key);
                    if (debugEnabled) {
                        logger.debug('SyncPlanExecutor', '添加目录创建任务', {
                            key: entity.key,
                            decision: entity.decision
                        });
                    }
                } else {
                    plan.push({
                        key: entity.key,
                        action: 'download',
                        entity,
                        priority: 2
                    });
                    if (debugEnabled) {
                        logger.debug('SyncPlanExecutor', '添加文件下载任务', {
                            key: entity.key,
                            keyRaw: entity.remote?.keyRaw,
                            decision: entity.decision,
                            branch: entity.decisionBranch
                        });
                    }

                    const parentPath = this.getParentPath(entity.key);
                    if (parentPath) {
                        foldersToCreate.add(parentPath);
                    }
                }
            }
        }

        const downloadCount = plan.length;
        if (foldersToCreate.size > 0) {
            const folderItems: SyncPlanItem[] = [];
            for (const folderPath of foldersToCreate) {
                folderItems.push({
                    key: folderPath,
                    action: 'create_folder',
                    entity: { key: folderPath },
                    priority: 1
                });
            }
            // 将目录任务前置，避免对整个计划做 O(N log N) 排序
            plan.unshift(...folderItems);
        }

        if (debugEnabled) {
            const folderCount = foldersToCreate.size;
            logger.debug('SyncPlanExecutor', `生成计划: ${folderCount} 个目录, ${downloadCount} 个文件`);
            logger.debug('SyncPlanExecutor', '执行计划生成完成', {
                totalTasks: plan.length,
                folders: folderCount,
                downloads: downloadCount,
                downloadKeys: plan.slice(folderCount).map(p => p.key)
            });
        }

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
        onProgress?: ProgressCallback,
        shouldAbort?: () => boolean
    ): Promise<ExecutionResult> {
        const result: ExecutionResult = {
            success: [],
            downloadedFiles: [],
            failed: [],
            failedFolders: [],
            skipped: [],
            bytesDownloaded: 0
        };

        if (plan.length === 0) {
            logger.debug('SyncPlanExecutor', '无需执行任何操作');
            return result;
        }

        // 单次遍历分离目录和文件任务
        const folderTasks: SyncPlanItem[] = [];
        const downloadTasks: SyncPlanItem[] = [];
        for (let i = 0; i < plan.length; i++) {
            const item = plan[i];
            if (item.action === 'create_folder') {
                folderTasks.push(item);
            } else {
                downloadTasks.push(item);
            }
        }

        // 记录本次已确认存在的完整目录路径，避免下载阶段重复递归检查
        const createdFolders = new Set<string>();

        // 1. 按目录层级并行创建目录（同层并行，父层先于子层）
        if (folderTasks.length > 0) {
            const levels = new Map<number, string[]>();
            const seenFullPaths = new Set<string>();
            let maxDepth = 0;

            for (let i = 0; i < folderTasks.length; i++) {
                const fullPath = this.getFullPath(folderTasks[i].key);
                // 展开所有祖先目录，保证多级目录按层创建
                let slashIdx = fullPath.indexOf('/');
                let depth = 0;
                while (slashIdx !== -1) {
                    const ancestor = fullPath.slice(0, slashIdx);
                    if (!seenFullPaths.has(ancestor)) {
                        seenFullPaths.add(ancestor);
                        let bucket = levels.get(depth);
                        if (!bucket) {
                            bucket = [];
                            levels.set(depth, bucket);
                        }
                        bucket.push(ancestor);
                        if (depth > maxDepth) maxDepth = depth;
                    }
                    depth++;
                    slashIdx = fullPath.indexOf('/', slashIdx + 1);
                }
                if (!seenFullPaths.has(fullPath)) {
                    seenFullPaths.add(fullPath);
                    let bucket = levels.get(depth);
                    if (!bucket) {
                        bucket = [];
                        levels.set(depth, bucket);
                    }
                    bucket.push(fullPath);
                    if (depth > maxDepth) maxDepth = depth;
                }
            }

            for (let depth = 0; depth <= maxDepth; depth++) {
                const dirs = levels.get(depth);
                if (!dirs) continue;
                await Promise.all(dirs.map(async (fullPath) => {
                    try {
                        await this.createFolderByFullPath(fullPath, createdFolders);
                    } catch (error) {
                        logger.warn('SyncPlanExecutor', `创建目录失败: ${fullPath}`, error);
                        result.failedFolders.push({ key: fullPath, error: `创建目录失败: ${(error as Error).message}` });
                    }
                }));
            }
        }

        // 2. 固定大小工作池并发下载文件（O(1) 调度，避免创建海量等待 Promise 和 O(N^2) shift）
        const totalDownloads = downloadTasks.length;
        if (totalDownloads > 0) {
            const workerCount = Math.min(Math.max(1, this.options.concurrency), totalDownloads);
            let nextIndex = 0;
            let downloadedCount = 0;
            let skippedCount = 0;
            let failedCount = 0;

            const worker = async (): Promise<void> => {
                while (nextIndex < totalDownloads) {
                    if (shouldAbort?.()) {
                        return;
                    }
                    const task = downloadTasks[nextIndex++];
                    try {
                        const downloadResult = await this.downloadFileWithRetry(task, createdFolders);

                        switch (downloadResult.status) {
                            case 'success':
                                result.success.push(task.key);
                                result.downloadedFiles.push({
                                    key: task.key,
                                    localPath: downloadResult.localPath || this.getFullPath(task.key),
                                    size: downloadResult.bytes,
                                    mtime: task.entity.remote?.mtime ?? Math.floor(Date.now() / 1000)
                                });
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
                            total: totalDownloads,
                            currentFile: task.key
                        });
                    } catch (error) {
                        const errorMessage = error instanceof Error ? error.message : String(error);
                        result.failed.push({ key: task.key, error: errorMessage });
                        failedCount++;
                    }
                }
            };

            const workers: Promise<void>[] = [];
            for (let i = 0; i < workerCount; i++) {
                workers.push(worker());
            }
            await Promise.all(workers);
        }

        logger.debug('SyncPlanExecutor', `执行完成: 新增 ${result.success.length}, 跳过 ${result.skipped.length}, 失败 ${result.failed.length}`);
        return result;
    }

    /**
     * 创建目录（按完整路径）
     */
    private async createFolderByFullPath(fullPath: string, createdFolders: Set<string>): Promise<void> {
        if (createdFolders.has(fullPath)) {
            return;
        }
        const existing = this.vault.getAbstractFileByPath(fullPath);
        if (existing instanceof TFolder) {
            createdFolders.add(fullPath);
            return;
        }

        try {
            await this.vault.createFolder(fullPath);
            createdFolders.add(fullPath);
        } catch (error) {
            const errorMessage = (error as Error).message?.toLowerCase() || '';
            if (errorMessage.includes('already exists') || errorMessage.includes('folder exists')) {
                createdFolders.add(fullPath);
                return;
            }
            throw error;
        }
    }

    private async downloadFileWithRetry(
        task: SyncPlanItem,
        createdFolders: Set<string>
    ): Promise<{ status: 'success' | 'skipped' | 'failed'; bytes: number; localPath?: string; error?: string }> {
        const maxRetries = this.options.maxRetries;
        let lastError: string | undefined;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                const result = await this.downloadFile(task, createdFolders);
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

    private async downloadFile(
        task: SyncPlanItem,
        createdFolders: Set<string>
    ): Promise<{ status: 'success' | 'skipped'; bytes: number; localPath?: string }> {
        const { entity } = task;
        const remoteKey = entity.remote?.keyRaw || entity.key;
        const fullPath = this.getFullPath(entity.key);

        const existing = this.vault.getAbstractFileByPath(fullPath);
        if (existing instanceof TFile) {
            return { status: 'skipped', bytes: 0 };
        }

        const lastSlash = fullPath.lastIndexOf('/');
        if (lastSlash > 0) {
            const parentPath = fullPath.slice(0, lastSlash);
            if (!createdFolders.has(parentPath)) {
                await this.ensureFolderExists(parentPath, createdFolders);
            }
        }

        const content = await this.s3Client.downloadFile(remoteKey);
        if (content === null || content === undefined) {
            // downloadFile now throws on real S3 errors; this guards against empty file edge case
            throw new Error(`下载文件内容为空: ${remoteKey}`);
        }

        const bytes = this.textEncoder.encode(content).length;

        try {
            await this.vault.create(fullPath, content);
            return { status: 'success', bytes, localPath: fullPath };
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
    private async ensureFolderExists(folderPath: string, createdFolders: Set<string>): Promise<void> {
        if (createdFolders.has(folderPath)) {
            return;
        }

        const existing = this.vault.getAbstractFileByPath(folderPath);
        if (existing instanceof TFolder) {
            createdFolders.add(folderPath);
            return;
        }

        // 递归创建父目录
        const lastSlash = folderPath.lastIndexOf('/');
        if (lastSlash > 0) {
            const parentPath = folderPath.slice(0, lastSlash);
            if (!createdFolders.has(parentPath)) {
                await this.ensureFolderExists(parentPath, createdFolders);
            }
        }

        try {
            await this.vault.createFolder(folderPath);
            createdFolders.add(folderPath);
        } catch (error) {
            const errorMessage = (error as Error).message?.toLowerCase() || '';
            if (errorMessage.includes('already exists') || errorMessage.includes('folder exists')) {
                createdFolders.add(folderPath);
                return;
            }
            throw error;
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

