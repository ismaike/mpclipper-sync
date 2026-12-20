import {
    S3Client,
    ListObjectsV2Command,
    ListObjectsV2CommandInput,
    GetObjectCommand
} from "@aws-sdk/client-s3";
import { DocumentSyncerSettings, S3Object } from '../types';
import { Notice } from 'obsidian';
import { logger } from '../Logger';

export abstract class BaseAwsS3Client {
    protected settings: DocumentSyncerSettings;

    constructor(settings: DocumentSyncerSettings) {
        this.settings = settings;
    }

    protected abstract getClient(): Promise<S3Client>;

    protected ensureStringFormat(value: string): string {
        if (!value) {
            return '';
        }
        return value.trim();
    }

    protected validateKeyFormat(key: string, keyName: string): boolean {
        if (!key || typeof key !== 'string') {
            new Notice(`${keyName} 格式无效：必须是非空字符串`);
            return false;
        }

        const trimmedKey = key.trim();
        if (trimmedKey !== key) {
            logger.warn('BaseAwsS3Client', `${keyName} 包含前后空格，已自动清理`);
        }

        if (trimmedKey.length === 0) {
            new Notice(`${keyName} 不能为空`);
            return false;
        }

        return true;
    }

    protected validateSettings(): boolean {
        if (!this.settings.s3BucketName) {
            new Notice('S3 桶名称未配置');
            return false;
        }

        if (!this.settings.s3Endpoint) {
            new Notice('S3 端点未配置');
            return false;
        }

        if (!this.settings.s3AccessKey || !this.settings.s3AccessSecret) {
            new Notice('S3 访问密钥未配置');
            return false;
        }

        if (!this.validateKeyFormat(this.settings.s3AccessKey, 'Access Key')) {
            return false;
        }

        if (!this.validateKeyFormat(this.settings.s3AccessSecret, 'Secret Key')) {
            return false;
        }

        return true;
    }

    protected handleS3Error(error: unknown, context: string): void {
        const err = error as Error;
        const message = err?.message || String(error);

        if (message.includes('SubtleCrypto')) {
            new Notice('❌ 加密API错误：密钥格式可能不正确。请检查访问密钥和密钥格式，或尝试重新输入密钥。');
            logger.error('BaseAwsS3Client', `Web Crypto API 错误详情 (${context}):`, {
                message,
                stack: err?.stack,
                accessKeyLength: this.settings.s3AccessKey?.length,
                secretKeyLength: this.settings.s3AccessSecret?.length
            });
        } else if (message.includes('CORS')) {
            new Notice('❌ CORS 错误：请配置存储桶的跨域访问策略。详情请查看插件文档。');
        } else if ((error as Error & { name?: string })?.name === 'NetworkError' || message.includes('fetch')) {
            new Notice('❌ 网络连接错误：请检查网络连接和存储桶配置。');
        } else {
            new Notice(`❌ ${context}: ${message}`);
        }
    }

    async testConnection(): Promise<boolean> {
        try {
            if (!this.validateSettings()) {
                return false;
            }

            const params: ListObjectsV2CommandInput = {
                Bucket: this.settings.s3BucketName,
                MaxKeys: 1,
                Prefix: this.settings.s3FilePath
            };

            const client = await this.getClient();
            await client.send(new ListObjectsV2Command(params));
            return true;
        } catch (error) {
            logger.warn('BaseAwsS3Client', 'AWS S3 连接测试失败:', error);
            this.handleS3Error(error, '连接测试失败');
            return false;
        }
    }

    async listAllFiles(): Promise<S3Object[]> {
        if (!this.validateSettings()) {
            throw new Error('存储配置不完整，请检查存储桶名称、端点和访问密钥');
        }

        try {
            const PAGE_SIZE = this.getPageSize();
            const s3Objects: S3Object[] = [];
            let continuationToken: string | undefined = undefined;
            let pageCount = 0;

            const client = await this.getClient();

            logger.debug('S3', '开始列举文件', {
                bucket: this.settings.s3BucketName,
                prefix: this.settings.s3FilePath || '(empty)',
                pageSize: PAGE_SIZE
            });

            while (true) {
                const params: ListObjectsV2CommandInput = {
                    Bucket: this.settings.s3BucketName,
                    Prefix: this.settings.s3FilePath,
                    MaxKeys: PAGE_SIZE,
                    ...(continuationToken && { ContinuationToken: continuationToken })
                };

                logger.debug('S3', `列举请求 #${pageCount + 1}`, {
                    prefix: params.Prefix,
                    maxKeys: params.MaxKeys,
                    hasContinuationToken: !!continuationToken
                });

                const response = await client.send(new ListObjectsV2Command(params));
                const objects = response.Contents || [];

                logger.debug('S3', `列举响应 #${pageCount + 1}`, {
                    returnedCount: objects.length,
                    isTruncated: response.IsTruncated,
                    hasNextToken: !!response.NextContinuationToken
                });

                const debugEnabled = logger.isDebugEnabled();
                for (const obj of objects) {
                    if (obj.Key && obj.LastModified && obj.Size !== undefined && obj.Size !== null) {
                        if (!obj.Key.endsWith('.md')) {
                            if (debugEnabled) {
                                logger.debug('S3', '跳过非md文件', { key: obj.Key });
                            }
                            continue;
                        }

                        const rawEtag = obj.ETag;
                        const eTag = rawEtag
                            ? (rawEtag.charCodeAt(0) === 34 && rawEtag.charCodeAt(rawEtag.length - 1) === 34
                                ? rawEtag.slice(1, -1)
                                : rawEtag.replace(/"/g, ''))
                            : undefined;

                        s3Objects.push({
                            key: obj.Key,
                            lastModified: obj.LastModified,
                            size: obj.Size,
                            eTag
                        });
                    }
                }

                pageCount++;

                if (!response.IsTruncated) {
                    break;
                }

                continuationToken = response.NextContinuationToken;
                if (!continuationToken) {
                    logger.debug('S3', 'IsTruncated=true 但无 NextContinuationToken，终止');
                    break;
                }
                await this.pageDelay(pageCount);
            }

            if (logger.isDebugEnabled()) {
                logger.debug('S3', `获取文件列表完成，共处理 ${pageCount} 页，找到 ${s3Objects.length} 个Markdown文件`);
                logger.debug('S3', '列举完成', {
                    totalPages: pageCount,
                    totalFiles: s3Objects.length,
                    firstFile: s3Objects[0]?.key,
                    lastFile: s3Objects[s3Objects.length - 1]?.key
                });
            }
            
            return s3Objects;
        } catch (error) {
            logger.error('BaseAwsS3Client', '获取 AWS S3 文件列表失败:', error);
            throw error;
        }
    }

    async downloadFile(key: string): Promise<string | null> {
        try {
            if (!this.validateSettings()) {
                return null;
            }

            const client = await this.getClient();
            const response = await client.send(new GetObjectCommand({
                Bucket: this.settings.s3BucketName,
                Key: key
            }));

            if (response.Body) {
                return await response.Body.transformToString();
            }

            return null;
        } catch (error) {
            logger.warn('BaseAwsS3Client', `下载 AWS S3 文件 ${key} 失败:`, error);
            // 不在此处显示 Notice，避免重试时重复弹窗。失败汇总由 SyncEngine 统一通知用户。
            throw error;
        }
    }

    protected getPageSize(): number {
        // S3 ListObjectsV2 标准最大分页为 1000，减少 10 倍网络往返
        return 1000;
    }

    protected async pageDelay(pageCount: number): Promise<void> {
        if (pageCount % 10 === 0) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }
}
