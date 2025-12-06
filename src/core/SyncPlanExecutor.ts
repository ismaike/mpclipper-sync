/**
 * 同步计划执行器
 * 负责生成执行计划并执行同步操作
 */

import { Vault, TFile, TFolder } from 'obsidian';
import { ICloudStorageClient } from '../ICloudStorageClient';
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

        for (const entity of entities) {
            // 跳过不需要执行的实体
            if (entity.decision === 'skip' || entity.decision === 'conflict_keep_local') {
                continue;
            }

            // 需要下载的情况
            if (entity.decision === 'pull' || entity.decision === 'conflict_keep_remote') {
                if (entity.remote?.isFolder) {
                    // 目录：标记需要创建
                    foldersToCreate.add(entity.key);
                } else {
                    // 文件：添加下载任务
                    plan.push({
                        key: entity.key,
                        action: 'download',
                        entity,
                        priority: 2 // 文件优先级低于目录
                    });

                    // 确保父目录存在
                    const parentPath = this.getParentPath(entity.key);
                    if (parentPath) {
                        foldersToCreate.add(parentPath);
                    }
                }
            }
        }

        // 添加目录创建任务
        for (const folderPath of foldersToCreate) {
            plan.push({
                key: folderPath,
                action: 'create_folder',
                entity: { key: folderPath },
                priority: 1 // 目录优先级最高
            });
        }

        // 按优先级排序
        plan.sort((a, b) => a.priority - b.priority);

        console.log(`[SyncPlanExecutor] 生成计划: ${plan.filter(p => p.action === 'create_folder').length} 个目录, ${plan.filter(p => p.action === 'download').length} 个文件`);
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
            skipped: []
        };

        if (plan.length === 0) {
            console.log('[SyncPlanExecutor] 无需执行任何操作');
            return result;
        }

        // 分离目录和文件任务
        const folderTasks = plan.filter(p => p.action === 'create_folder');
        const downloadTasks = plan.filter(p => p.action === 'download');

        // 1. 先创建所有目录（顺序执行）
        console.log(`[SyncPlanExecutor] 开始创建 ${folderTasks.length} 个目录...`);
        for (const task of folderTasks) {
            try {
                await this.createFolder(task.key);
                result.success.push(task.key);
            } catch (error) {
                // 目录创建失败通常不是致命错误
                console.warn(`[SyncPlanExecutor] 创建目录失败: ${task.key}`, error);
            }
        }

        // 2. 并发下载文件
        console.log(`[SyncPlanExecutor] 开始下载 ${downloadTasks.length} 个文件，并发数: ${this.options.concurrency}`);
        const semaphore = new Semaphore(this.options.concurrency);
        let downloadedCount = 0;
        let skippedCount = 0;
        let failedCount = 0;

        const downloadPromises = downloadTasks.map(async (task) => {
            await semaphore.acquire();
            try {
                const downloadResult = await this.downloadFileWithRetry(task);
                
                switch (downloadResult) {
                    case 'success':
                        result.success.push(task.key);
                        downloadedCount++;
                        break;
                    case 'skipped':
                        result.skipped.push(task.key);
                        skippedCount++;
                        break;
                    case 'failed':
                        result.failed.push({ key: task.key, error: '下载失败' });
                        failedCount++;
                        break;
                }

                // 报告进度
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

        console.log(`[SyncPlanExecutor] 执行完成: 新增 ${result.success.length}, 跳过 ${result.skipped.length}, 失败 ${result.failed.length}`);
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
            console.log(`[SyncPlanExecutor] 创建目录: ${fullPath}`);
        } catch (error) {
            const errorMessage = (error as Error).message?.toLowerCase() || '';
            // 如果是"已存在"错误，忽略
            if (errorMessage.includes('already exists') || errorMessage.includes('folder exists')) {
                return;
            }
            throw error;
        }
    }

    /**
     * 下载文件（带重试）
     * @returns 'success' 新下载成功, 'skipped' 文件已存在被跳过, 'failed' 下载失败
     */
    private async downloadFileWithRetry(task: SyncPlanItem): Promise<'success' | 'skipped' | 'failed'> {
        const maxRetries = this.options.maxRetries;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                const result = await this.downloadFile(task);
                return result; // 'success' 或 'skipped'
            } catch (error) {
                console.warn(`[SyncPlanExecutor] 下载失败 (${attempt}/${maxRetries}): ${task.key}`, error);

                if (attempt < maxRetries) {
                    // 指数退避 + 随机抖动
                    const delay = Math.pow(2, attempt) * 1000 + Math.random() * 500;
                    await this.sleep(delay);
                }
            }
        }

        return 'failed';
    }

    /**
     * 下载结果类型
     */
    private static readonly DOWNLOAD_RESULT = {
        /** 下载成功（新文件） */
        SUCCESS: 'success',
        /** 文件已存在，跳过 */
        SKIPPED: 'skipped',
    } as const;

    /**
     * 下载单个文件
     * @returns 'success' 表示新下载成功，'skipped' 表示文件已存在被跳过
     */
    private async downloadFile(task: SyncPlanItem): Promise<'success' | 'skipped'> {
        const { entity } = task;
        const remoteKey = entity.remote?.keyRaw || entity.key;
        const fullPath = this.getFullPath(entity.key);

        // 再次检查本地是否已存在（双重保险）
        const existing = this.vault.getAbstractFileByPath(fullPath);
        if (existing instanceof TFile) {
            console.log(`[SyncPlanExecutor] 文件已存在，跳过: ${fullPath}`);
            return 'skipped';
        }

        // 确保父目录存在
        const parentPath = fullPath.substring(0, fullPath.lastIndexOf('/'));
        if (parentPath) {
            await this.ensureFolderExists(parentPath);
        }

        // 下载文件内容
        const content = await this.s3Client.downloadFile(remoteKey);
        if (!content) {
            throw new Error('下载内容为空');
        }

        // 创建文件
        try {
            await this.vault.create(fullPath, content);
            console.log(`[SyncPlanExecutor] 下载完成: ${fullPath}`);
            return 'success';
        } catch (error) {
            const errorMessage = (error as Error).message?.toLowerCase() || '';
            // 如果文件已存在，跳过而不是报错
            // 这可能发生在并发下载时，或者本地扫描和实际文件系统状态不一致时
            if (errorMessage.includes('already exists') || errorMessage.includes('file exists')) {
                console.log(`[SyncPlanExecutor] 文件已存在（并发冲突），跳过: ${fullPath}`);
                return 'skipped';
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

