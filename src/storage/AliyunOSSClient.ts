import OSS from 'ali-oss';
import { ICloudStorageClient } from './ICloudStorageClient';
import { DocumentSyncerSettings, S3Object } from '../types';
import { Notice } from 'obsidian';
import { logger } from '../Logger';

export class AliyunOSSClient implements ICloudStorageClient {
    private client: OSS | null = null;
    private settings: DocumentSyncerSettings;

    constructor(settings: DocumentSyncerSettings) {
        this.settings = settings;
    }

    private getClient(): OSS {
        if (!this.client) {
            const region = this.extractRegionFromEndpoint(this.settings.s3Endpoint);
            this.client = new OSS({
                region: region,
                accessKeyId: this.settings.s3AccessKey,
                accessKeySecret: this.settings.s3AccessSecret,
                bucket: this.settings.s3BucketName,
                endpoint: this.settings.s3Endpoint
            });
        }
        return this.client;
    }

    private extractRegionFromEndpoint(endpoint: string): string {
        const match = endpoint.match(/oss-([^.]+)\.aliyuncs\.com/);
        if (!match) {
            logger.warn('AliyunOSSClient', `无法从 endpoint 解析 region: ${endpoint}，使用默认值 cn-hangzhou`);
        }
        return match ? match[1] : 'cn-hangzhou';
    }

    async testConnection(): Promise<boolean> {
        try {
            if (!this.validateSettings()) {
                return false;
            }
            await this.getClient().list({
                prefix: this.settings.s3FilePath,
                'max-keys': 1
            }, {});
            return true;
        } catch (error) {
            logger.warn('AliyunOSSClient', '阿里云 OSS 连接测试失败:', error);
            return false;
        }
    }

    async listAllFiles(): Promise<S3Object[]> {
        try {
            if (!this.validateSettings()) {
                return [];
            }

            const PAGE_SIZE = 100;
            const s3Objects: S3Object[] = [];
            let marker: string | undefined = undefined;
            let pageCount = 0;

            do {
                const listParams: OSS.ListObjectsQuery = {
                    prefix: this.settings.s3FilePath,
                    'max-keys': PAGE_SIZE
                };

                if (marker) {
                    listParams.marker = marker;
                }

                const result = await this.getClient().list(listParams, {});
                const objects = result.objects || [];

                for (const obj of objects) {
                    if (obj.name && obj.lastModified && obj.size !== undefined && obj.size !== null) {
                        if (!obj.name.endsWith('.md')) {
                            continue;
                        }
                        const lastModified = new Date(obj.lastModified);
                        s3Objects.push({
                            key: obj.name,
                            lastModified: lastModified,
                            size: obj.size,
                            eTag: obj.etag ? String(obj.etag).replace(/"/g, '') : undefined
                        });
                    }
                }

                pageCount++;

                const isTruncated = result.isTruncated || false;
                if (!isTruncated) {
                    break;
                }

                if (result.nextMarker) {
                    marker = result.nextMarker;
                } else if (objects.length > 0) {
                    marker = objects[objects.length - 1].name;
                }

                if (pageCount % 10 === 0) {
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            } while (marker);

            s3Objects.sort((a, b) => a.lastModified.getTime() - b.lastModified.getTime());

            logger.debug('AliyunOSSClient', `共处理 ${pageCount} 页，找到 ${s3Objects.length} 个Markdown文件`);
            return s3Objects;
        } catch (error) {
            logger.error('AliyunOSSClient', '获取阿里云 OSS 文件列表失败:', error);
            new Notice(`获取文件列表失败: ${(error as Error).message}`);
            return [];
        }
    }

    async downloadFile(key: string): Promise<string | null> {
        try {
            if (!this.validateSettings()) {
                return null;
            }
            const result = await this.getClient().get(key);
            if (result.content) {
                return result.content.toString('utf-8');
            }
            return null;
        } catch (error) {
            logger.warn('AliyunOSSClient', `下载阿里云 OSS 文件 ${key} 失败:`, error);
            // 不在此处显示 Notice，避免重试时重复弹窗。失败汇总由 SyncEngine 统一通知用户。
            throw error;
        }
    }

    private validateSettings(): boolean {
        if (!this.settings.s3BucketName) {
            new Notice('OSS 桶名称未配置');
            return false;
        }
        if (!this.settings.s3Endpoint) {
            new Notice('OSS 端点未配置');
            return false;
        }
        if (!this.settings.s3AccessKey || !this.settings.s3AccessSecret) {
            new Notice('OSS 访问密钥未配置');
            return false;
        }
        return true;
    }
}
