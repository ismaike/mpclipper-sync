import COS from 'cos-js-sdk-v5';
import { ICloudStorageClient } from './ICloudStorageClient';
import { DocumentSyncerSettings, S3Object } from '../types';
import { Notice } from 'obsidian';
import { logger } from '../Logger';

interface COSListParams {
    Bucket: string;
    Region: string;
    Prefix: string;
    MaxKeys: number;
    Marker?: string;
}

interface COSContentItem {
    Key: string;
    LastModified: string;
    Size: string | number;
    ETag?: string;
}

interface COSListResult {
    Contents?: COSContentItem[];
    IsTruncated: boolean | 'true' | 'false';
    NextMarker?: string;
}
export class TencentCOSClient implements ICloudStorageClient {
    private client: COS | null = null;
    private cachedRegion: string | null = null;
    private settings: DocumentSyncerSettings;

    constructor(settings: DocumentSyncerSettings) {
        this.settings = settings;
    }

    private getClient(): COS {
        if (!this.client) {
            this.client = new COS({
                SecretId: this.settings.s3AccessKey,
                SecretKey: this.settings.s3AccessSecret,
            });
        }
        return this.client;
    }

    private extractRegionFromEndpoint(endpoint: string): string {
        if (this.cachedRegion !== null) {
            return this.cachedRegion;
        }
        const match = endpoint.match(/cos\.([^.]+)\.myqcloud\.com/);
        if (!match) {
            logger.warn('TencentCOSClient', `无法从 endpoint 解析 region: ${endpoint}，使用默认值 ap-beijing`);
        }
        this.cachedRegion = match ? match[1] : 'ap-beijing';
        return this.cachedRegion;
    }

    async testConnection(): Promise<boolean> {
        try {
            if (!this.validateSettings()) {
                return false;
            }
            const region = this.extractRegionFromEndpoint(this.settings.s3Endpoint);
            return new Promise((resolve) => {
                this.getClient().getBucket({
                    Bucket: this.settings.s3BucketName,
                    Region: region,
                    Prefix: this.settings.s3FilePath,
                    MaxKeys: 1
                }, (err: any, _data: any) => {
                    if (err) {
                        logger.warn('TencentCOSClient', '腾讯云 COS 连接测试失败:', err);
                        resolve(false);
                    } else {
                        resolve(true);
                    }
                });
            });
        } catch (error) {
            logger.warn('TencentCOSClient', '腾讯云 COS 连接测试失败:', error);
            return false;
        }
    }

    async listAllFiles(): Promise<S3Object[]> {
        if (!this.validateSettings()) {
            throw new Error('存储配置不完整，请检查存储桶名称、端点和访问密钥');
        }

        try {
            // COS getBucket 标准最大分页为 1000，大幅减少网络往返
            const PAGE_SIZE = 1000;
            const region = this.extractRegionFromEndpoint(this.settings.s3Endpoint);
            const s3Objects: S3Object[] = [];
            let marker: string | undefined = undefined;
            let pageCount = 0;

            while (true) {
                const listParams: COSListParams = {
                    Bucket: this.settings.s3BucketName,
                    Region: region,
                    Prefix: this.settings.s3FilePath,
                    MaxKeys: PAGE_SIZE
                };

                if (marker) {
                    listParams.Marker = marker;
                }

                const result = await new Promise<COSListResult>((resolve, reject) => {
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    this.getClient().getBucket(listParams, (err: any, data: COSListResult) => {
                        if (err) {
                            reject(err);
                        } else {
                            resolve(data);
                        }
                    });
                });

                const objects = result.Contents || [];

                for (const obj of objects) {
                    if (obj.Key && obj.LastModified && obj.Size !== undefined && obj.Size !== null) {
                        if (!obj.Key.endsWith('.md')) {
                            continue;
                        }
                        const lastModified = new Date(obj.LastModified);
                        s3Objects.push({
                            key: obj.Key,
                            lastModified: lastModified,
                            size: parseInt(String(obj.Size)) || 0,
                            eTag: obj.ETag ? String(obj.ETag).replace(/"/g, '') : undefined
                        });
                    }
                }

                pageCount++;

                const isTruncated = result.IsTruncated === 'true' || result.IsTruncated === true;
                if (!isTruncated) {
                    break;
                }

                if (result.NextMarker) {
                    marker = result.NextMarker;
                } else if (objects.length > 0) {
                    marker = objects[objects.length - 1].Key;
                } else {
                    break;
                }

                if (pageCount % 10 === 0) {
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            }

            logger.debug('TencentCOSClient', `共处理 ${pageCount} 页，找到 ${s3Objects.length} 个Markdown文件`);
            return s3Objects;
        } catch (error) {
            logger.error('TencentCOSClient', '获取腾讯云 COS 文件列表失败:', error);
            throw error;
        }
    }

    async downloadFile(key: string): Promise<string | null> {
        try {
            if (!this.validateSettings()) {
                return null;
            }
            const region = this.extractRegionFromEndpoint(this.settings.s3Endpoint);
            const result = await new Promise<any>((resolve, reject) => {
                this.getClient().getObject({
                    Bucket: this.settings.s3BucketName,
                    Region: region,
                    Key: key
                }, (err: any, data: any) => {
                    if (err) {
                        reject(err);
                    } else {
                        resolve(data);
                    }
                });
            });

            if (result.Body) {
                return typeof result.Body === 'string' ? result.Body : result.Body.toString();
            }
            return null;
        } catch (error) {
            logger.warn('TencentCOSClient', `下载腾讯云 COS 文件 ${key} 失败:`, error);
            // 不在此处显示 Notice，避免重试时重复弹窗。失败汇总由 SyncEngine 统一通知用户。
            throw error;
        }
    }

    private validateSettings(): boolean {
        if (!this.settings.s3BucketName) {
            new Notice('COS 桶名称未配置');
            return false;
        }
        if (!this.settings.s3Endpoint) {
            new Notice('COS 端点未配置');
            return false;
        }
        if (!this.settings.s3AccessKey || !this.settings.s3AccessSecret) {
            new Notice('COS 访问密钥未配置');
            return false;
        }
        return true;
    }
}
