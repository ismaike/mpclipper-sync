import { Notice, TFile, TFolder, Vault } from 'obsidian';
import { S3ApiClient } from './s3Client';
import { Document, DocumentSyncerSettings, S3Object, SyncProgress, SyncStatus, FileSyncResult, FileSyncStatus, ResumeState } from './types';

export class DocumentSyncer {
    private settings: DocumentSyncerSettings;
    private vault: Vault;
    private s3Client: S3ApiClient;
    private currentProgress: SyncProgress | null = null;
    private isAborted = false;

    constructor(settings: DocumentSyncerSettings, vault: Vault) {
        this.settings = settings;
        this.vault = vault;
        this.s3Client = new S3ApiClient(settings);
    }

    /**
     * 同步文档
     */
    async syncDocuments(): Promise<boolean> {
        try {
            return await this.syncFromS3();
        } catch (error) {
            console.error('同步文档失败:', error);
            new Notice(`同步文档失败: ${error.message}`);
            return false;
        }
    }
    
    /**
     * 从 S3 同步文档（优化版本）
     */
    private async syncFromS3(): Promise<boolean> {
        const startTime = Date.now();
        
        try {
            // 确保同步文件夹存在
            await this.ensureSyncFolderExists();
            
            // 初始化进度
            this.currentProgress = this.initializeProgress();
            this.updateProgress({ status: 'listing' });
            
            new Notice('📋 正在获取文件列表...');
            
            // 获取所有文件列表
            const allS3Objects = await this.s3Client.listAllFiles();
            
            if (allS3Objects.length === 0) {
                new Notice('存储桶中没有文档');
                this.updateProgress({ status: 'completed' });
                return true;
            }
            
            // 计算总字节数
            const totalBytes = allS3Objects.reduce((sum, obj) => sum + obj.size, 0);
            
            // 筛选出需要同步的文件
            const filesToSync = this.filterFilesToSync(allS3Objects);
            
            if (filesToSync.length === 0) {
                new Notice('没有新文档需要同步');
                this.updateProgress({ status: 'completed' });
                return true;
            }
            
            // 更新进度信息
            this.updateProgress({
                status: 'syncing',
                totalFiles: filesToSync.length,
                totalBytes: totalBytes
            });
            
            const isFirstSync = !this.settings.fileETags || Object.keys(this.settings.fileETags).length === 0;
            new Notice(`${isFirstSync ? '首次' : '增量'}同步：准备同步 ${filesToSync.length} 个文档...`);
            
            // 检查是否需要断点续传
            const startIndex = this.getResumeStartIndex(filesToSync);
            if (startIndex > 0) {
                new Notice(`🔄 检测到未完成的同步，从第 ${startIndex + 1} 个文件继续...`);
            }
            
            // 并发同步文件
            const results = await this.syncFilesWithConcurrency(filesToSync, startIndex);
            
            // 统计结果
            const stats = this.calculateSyncStats(results);
            
            // 更新同步统计
            await this.updateSyncStatistics(startTime, stats);
            
            // 清理断点续传状态
            this.settings.resumeState = undefined;
            
            // 完成同步
            this.updateProgress({ status: 'completed' });
            
            // 显示同步结果
            this.showSyncResults(stats);
            
            return true;
        } catch (error) {
            console.error('从 S3 同步文档失败:', error);
            this.updateProgress({ status: 'failed' });
            new Notice(`从 S3 同步文档失败: ${error.message}`);
            return false;
        } finally {
            this.currentProgress = null;
        }
    }

    /**
     * 筛选需要同步的文件
     */
    private filterFilesToSync(allS3Objects: S3Object[]): S3Object[] {
        const filesToSync: S3Object[] = [];
        
        // 如果没有ETag映射表，说明是首次同步，需要同步所有文件
        const isFirstSync = !this.settings.fileETags || Object.keys(this.settings.fileETags).length === 0;
        const localETagCount = this.settings.fileETags ? Object.keys(this.settings.fileETags).length : 0;
        
        console.log(`[同步诊断] 云端文件总数: ${allS3Objects.length}, 本地ETag记录数: ${localETagCount}, 是否首次同步: ${isFirstSync}`);
        
        if (isFirstSync) {
            console.log(`[同步诊断] 首次同步，将同步所有 ${allS3Objects.length} 个文件`);
            return [...allS3Objects];
        }
        
        // 增量同步，只同步新增或修改的文件
        let newFileCount = 0;
        let modifiedFileCount = 0;
        let unchangedFileCount = 0;
        
        for (const s3Obj of allS3Objects) {
            const localETag = this.settings.fileETags[s3Obj.key];
            // 如果本地没有该文件的ETag记录，或者ETag不匹配，说明是新增或修改的文件
            if (!localETag) {
                // 新文件（本地没有ETag记录）
                filesToSync.push(s3Obj);
                newFileCount++;
                console.log(`[同步诊断] 新文件: ${s3Obj.key} (云端ETag: ${s3Obj.eTag || 'undefined'})`);
            } else if (localETag !== s3Obj.eTag) {
                // 修改的文件（ETag不匹配）
                filesToSync.push(s3Obj);
                modifiedFileCount++;
                console.log(`[同步诊断] 已修改: ${s3Obj.key} (本地ETag: ${localETag}, 云端ETag: ${s3Obj.eTag || 'undefined'})`);
            } else {
                unchangedFileCount++;
            }
        }
        
        console.log(`[同步诊断] 增量同步结果 - 新文件: ${newFileCount}, 已修改: ${modifiedFileCount}, 未变化: ${unchangedFileCount}, 总计需同步: ${filesToSync.length}`);
        
        return filesToSync;
    }

    /**
     * 获取断点续传的起始索引
     */
    private getResumeStartIndex(filesToSync: S3Object[]): number {
        if (!this.settings.resumeState) {
            return 0;
        }
        
        const resumeState = this.settings.resumeState;
        const now = Date.now();
        
        // 如果断点续传状态超过1小时，则重新开始
        if (now - resumeState.timestamp > 60 * 60 * 1000) {
            console.log('断点续传状态过期，重新开始同步');
            return 0;
        }
        
        // 找到上次处理的位置
        return Math.max(0, resumeState.lastProcessedIndex);
    }

    /**
     * 并发同步文件
     */
    private async syncFilesWithConcurrency(filesToSync: S3Object[], startIndex: number): Promise<FileSyncResult[]> {
        const results: FileSyncResult[] = [];
        const concurrency = Math.min(this.settings.concurrentDownloads || 3, 5); // 最大5个并发
        const totalFiles = filesToSync.length;
        
        console.log(`开始并发同步，并发数: ${concurrency}，总文件数: ${totalFiles}，起始位置: ${startIndex}`);
        
        // 分批处理文件
        for (let i = startIndex; i < totalFiles && !this.isAborted; i += concurrency) {
            const batch = filesToSync.slice(i, Math.min(i + concurrency, totalFiles));
            
            // 并发处理当前批次
            const batchPromises = batch.map(async (s3Obj, batchIndex) => {
                const globalIndex = i + batchIndex;
                return await this.syncSingleFileWithRetry(s3Obj, globalIndex, totalFiles);
            });
            
            const batchResults = await Promise.allSettled(batchPromises);
            
            // 处理批次结果
            for (let j = 0; j < batchResults.length; j++) {
                const result = batchResults[j];
                const globalIndex = i + j;
                
                if (result.status === 'fulfilled') {
                    results.push(result.value);
                    
                    // 立即更新ETag（增量更新）
                    if (result.value.status === 'completed' || result.value.status === 'skipped') {
                        const s3Obj = batch[j];
                        if (s3Obj.eTag) {
                            this.settings.fileETags[s3Obj.key] = s3Obj.eTag;
                        }
                    }
                } else {
                    // 处理被拒绝的 Promise
                    const s3Obj = batch[j];
                    results.push({
                        key: s3Obj.key,
                        status: 'failed',
                        error: result.reason?.message || '未知错误'
                    });
                }
                
                // 更新断点续传状态
                await this.updateResumeState(globalIndex, results);
            }
            
            // 更新进度
            this.updateProgress({
                completedFiles: results.filter(r => r.status === 'completed').length,
                failedFiles: results.filter(r => r.status === 'failed').length,
                skippedFiles: results.filter(r => r.status === 'skipped').length
            });
            
            // 批次间添加小延迟，避免过载
            if (i + concurrency < totalFiles) {
                await new Promise(resolve => setTimeout(resolve, 100));
            }
        }
        
        return results;
    }

    /**
     * 同步单个文件（带重试机制）
     */
    private async syncSingleFileWithRetry(s3Obj: S3Object, index: number, total: number): Promise<FileSyncResult> {
        const maxRetries = 3;
        const startTime = Date.now();
        
        // 更新当前处理的文件
        this.updateProgress({ currentFile: s3Obj.key });
        
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                // 检查是否被中止
                if (this.isAborted) {
                    return { key: s3Obj.key, status: 'failed', error: '同步被中止' };
                }
                
                console.log(`[${index + 1}/${total}] ${attempt > 1 ? `重试${attempt-1}` : ''}下载: ${s3Obj.key}`);
                
                // 下载文件内容
                const content = await this.s3Client.downloadFile(s3Obj.key);
                if (!content) {
                    throw new Error('文件内容为空');
                }
                
                // 构建文档对象
                const fileName = s3Obj.key.split('/').pop() || '';
                const title = fileName.replace(/\.md$/, '');
                const doc: Document = {
                    id: s3Obj.key,
                    title: title,
                    content: content,
                    path: this.getRelativePath(s3Obj.key),
                    timestamp: s3Obj.lastModified.toISOString()
                };
                
                // 保存文档
                const saveResult = await this.saveDocument(doc);
                const duration = Date.now() - startTime;
                
                if (saveResult === 'created') {
                    return { 
                        key: s3Obj.key, 
                        status: 'completed', 
                        size: s3Obj.size,
                        duration 
                    };
                } else if (saveResult === 'skipped') {
                    return { 
                        key: s3Obj.key, 
                        status: 'skipped', 
                        size: s3Obj.size,
                        duration 
                    };
                } else {
                    throw new Error('保存文档失败');
                }
                
            } catch (error) {
                console.warn(`[${index + 1}/${total}] 第${attempt}次尝试失败: ${s3Obj.key}`, error);
                
                if (attempt === maxRetries) {
                    const duration = Date.now() - startTime;
                    return { 
                        key: s3Obj.key, 
                        status: 'failed', 
                        error: error.message,
                        duration 
                    };
                }
                
                // 重试前等待
                await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
            }
        }
        
        // 这行理论上不会执行到
        return { key: s3Obj.key, status: 'failed', error: '未知错误' };
    }

    /**
     * 更新断点续传状态
     */
    private async updateResumeState(lastProcessedIndex: number, results: FileSyncResult[]): Promise<void> {
        this.settings.resumeState = {
            lastProcessedIndex,
            processedFiles: results.filter(r => r.status === 'completed' || r.status === 'skipped').map(r => r.key),
            failedFiles: results.filter(r => r.status === 'failed').map(r => r.key),
            timestamp: Date.now()
        };
        
        // 立即保存设置
        try {
            // 这里需要调用插件的保存设置方法
            // 暂时先不保存，避免频繁IO
        } catch (error) {
            console.warn('保存断点续传状态失败:', error);
        }
    }

    /**
     * 计算同步统计
     */
    private calculateSyncStats(results: FileSyncResult[]) {
        return {
            total: results.length,
            completed: results.filter(r => r.status === 'completed').length,
            skipped: results.filter(r => r.status === 'skipped').length,
            failed: results.filter(r => r.status === 'failed').length,
            totalBytes: results.filter(r => r.size).reduce((sum, r) => sum + (r.size || 0), 0),
            averageDuration: results.filter(r => r.duration).reduce((sum, r) => sum + (r.duration || 0), 0) / results.length
        };
    }

    /**
     * 更新同步统计信息
     */
    private async updateSyncStatistics(startTime: number, stats: any): Promise<void> {
        const duration = Date.now() - startTime;
        
        this.settings.syncStats.totalSyncs++;
        this.settings.syncStats.lastSyncDuration = duration;
        this.settings.syncStats.totalFilesDownloaded += stats.completed;
        this.settings.syncStats.totalBytesDownloaded += stats.totalBytes;
        
        // 计算平均同步时间
        if (this.settings.syncStats.averageSyncDuration === 0) {
            this.settings.syncStats.averageSyncDuration = duration;
        } else {
            this.settings.syncStats.averageSyncDuration = 
                (this.settings.syncStats.averageSyncDuration + duration) / 2;
        }
        
        // 更新时间戳
        this.settings.lastSyncTime = new Date().toISOString();
        this.settings.lastSyncTimestamp = Date.now();
    }

    /**
     * 显示同步结果
     */
    private showSyncResults(stats: any): void {
        const { completed, skipped, failed, total } = stats;
        const duration = this.settings.syncStats.lastSyncDuration;
        const durationText = duration > 60000 ? `${Math.round(duration/60000)}分钟` : `${Math.round(duration/1000)}秒`;
        
        let message = `✅ 同步完成 (耗时${durationText})：`;
        
        if (completed > 0) {
            message += `\n• 新增文档：${completed} 个`;
        }
        if (skipped > 0) {
            message += `\n• 跳过文档：${skipped} 个`;
        }
        if (failed > 0) {
            message += `\n• 失败文档：${failed} 个`;
        }
        
        new Notice(message);
        
        if (failed > 0) {
            console.warn(`有 ${failed} 个文件同步失败，建议重新同步`);
        }
    }

    /**
     * 初始化进度
     */
    private initializeProgress(): SyncProgress {
        return {
            status: 'idle',
            totalFiles: 0,
            completedFiles: 0,
            failedFiles: 0,
            skippedFiles: 0,
            startTime: Date.now(),
            lastUpdateTime: Date.now(),
            bytesDownloaded: 0,
            totalBytes: 0
        };
    }

    /**
     * 更新进度
     */
    private updateProgress(updates: Partial<SyncProgress>): void {
        if (!this.currentProgress) return;
        
        Object.assign(this.currentProgress, updates, { lastUpdateTime: Date.now() });
        
        // 计算预估剩余时间
        if (this.currentProgress.totalFiles > 0 && this.currentProgress.completedFiles > 0) {
            const elapsed = Date.now() - this.currentProgress.startTime;
            const rate = this.currentProgress.completedFiles / elapsed;
            const remaining = this.currentProgress.totalFiles - this.currentProgress.completedFiles;
            this.currentProgress.estimatedTimeRemaining = remaining / rate;
        }
    }

    /**
     * 获取当前同步进度
     */
    public getCurrentProgress(): SyncProgress | null {
        return this.currentProgress;
    }

    /**
     * 中止同步
     */
    public abortSync(): void {
        this.isAborted = true;
        if (this.currentProgress) {
            this.updateProgress({ status: 'paused' });
        }
        new Notice('⏸️ 同步已暂停');
    }

    /**
     * 确保文件夹存在的辅助方法
     * @param folderPath 文件夹路径
     * @param throwOnError 是否在出错时抛出异常
     */
    private async ensureFolderExists(folderPath: string, throwOnError: boolean = false): Promise<void> {
        if (!folderPath) {
            return;
        }

        // 规范化路径，移除末尾的斜杠
        const normalizedPath = folderPath.replace(/\/$/, '');
        
        // 首次检查文件夹是否存在
        let folderExists = this.vault.getAbstractFileByPath(normalizedPath) instanceof TFolder;

        if (!folderExists) {
            try {
                // 对于嵌套文件夹，确保父文件夹存在
                const parentPath = normalizedPath.substring(0, normalizedPath.lastIndexOf('/'));
                if (parentPath && parentPath !== normalizedPath) {
                    await this.ensureFolderExists(parentPath, false);
                }
                
                await this.vault.createFolder(normalizedPath);
                console.log(`成功创建文件夹: ${normalizedPath}`);
            } catch (error) {
                console.warn(`创建文件夹失败: ${normalizedPath}`, error);
                
                // 创建失败后，再次检查文件夹是否已存在（可能是并发创建）
                folderExists = this.vault.getAbstractFileByPath(normalizedPath) instanceof TFolder;
                if (folderExists) {
                    console.log(`文件夹已存在（并发创建检测）: ${normalizedPath}`);
                    return;
                }
                
                // 检查是否是因为文件夹或同名文件已存在而失败
                // 支持多种错误信息格式
                const errorMessage = (error.message || error.toString() || '').toLowerCase();
                const isAlreadyExistsError = 
                    errorMessage.includes('folder already exists') ||
                    errorMessage.includes('file already exists') ||
                    errorMessage.includes('already exists') ||
                    errorMessage.includes('file exists') ||
                    errorMessage.includes('eexist') ||
                    errorMessage.includes('文件夹已存在') ||
                    errorMessage.includes('目录已存在') ||
                    (error.code && error.code.toUpperCase() === 'EEXIST');
                
                if (isAlreadyExistsError) {
                    // 文件夹或同名文件已存在，这是正常情况
                    console.log(`文件夹或同名文件已存在，视为正常: ${normalizedPath}`);
                    return;
                }
                
                // 其他错误根据参数决定是否抛出
                if (throwOnError) {
                    throw new Error(`创建文件夹失败: ${error.message}`);
                } else {
                    console.warn(`创建文件夹失败，但继续执行: ${normalizedPath}`, error);
                }
            }
        } else {
            console.log(`文件夹已存在: ${normalizedPath}`);
        }
    }

    /**
     * 确保同步文件夹存在
     */
    private async ensureSyncFolderExists(): Promise<void> {
        if (!this.settings.syncFolder) {
            return;
        }

        try {
            await this.ensureFolderExists(this.settings.syncFolder, true);
        } catch (error) {
            throw new Error(`创建同步文件夹失败: ${error.message}`);
        }
    }

    /**
     * 保存文档到 Obsidian 库
     * @returns 'created' 如果文件被创建, 'skipped' 如果文件已存在, 'failed' 如果发生错误
     */
    private async saveDocument(doc: Document): Promise<'created' | 'skipped' | 'failed'> {
        try {
            // 构建文件路径
            let filePath = doc.path;
            if (this.settings.syncFolder) {
                // 如果设置了同步文件夹，将文档保存到该文件夹下
                filePath = `${this.settings.syncFolder}/${doc.path}`;
            }

            // 检查文件是否已存在
            const existingFile = this.vault.getAbstractFileByPath(filePath);
            if (existingFile instanceof TFile) {
                // 如果文件已存在，跳过不覆盖
                return 'skipped';
            }
            
            // 确保文件夹存在
            const folderPath = filePath.substring(0, filePath.lastIndexOf('/'));
            if (folderPath) {
                await this.ensureFolderExists(folderPath, true);
            }

            // 创建新文件
            await this.vault.create(filePath, doc.content);
            return 'created';

        } catch (error) {
            const errorMessage = (error.message || error.toString() || '').toLowerCase();
            const isAlreadyExistsError = 
                errorMessage.includes('file already exists') ||
                errorMessage.includes('folder already exists');

            if (isAlreadyExistsError) {
                // 如果是文件/文件夹已存在的冲突，静默处理并标记为跳过
                console.warn(`因文件/文件夹名称冲突，跳过保存文档 ${doc.title}:`, error);
                return 'skipped';
            }

            // 对于其他所有真正的错误，才弹窗提示
            console.error(`保存文档 ${doc.title} 失败:`, error);
            new Notice(`保存文档 ${doc.title} 失败: ${error.message}`);
            return 'failed';
        }
    }
    
    /**
     * 获取相对路径
     * 从 S3 对象键名中提取相对路径
     */
    private getRelativePath(key: string): string {
        // 移除配置中设置的 S3 路径前缀，得到文件在存储桶中的相对路径
        let relativePath = key;
        if (this.settings.s3FilePath && relativePath.startsWith(this.settings.s3FilePath)) {
            relativePath = relativePath.substring(this.settings.s3FilePath.length);
        }

        // 移除路径开头的斜杠
        if (relativePath.startsWith('/')) {
            relativePath = relativePath.substring(1);
        }

        // 如果关闭了"按日期分组"，则只保留文件名
        if (!this.settings.groupByDate) {
            // 使用 pop() 来安全地获取路径的最后一部分（文件名）
            const pathSegments = relativePath.split('/');
            return pathSegments.pop() || '';
        }

        return relativePath;
    }
}
