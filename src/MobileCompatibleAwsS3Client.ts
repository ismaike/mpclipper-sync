import { 
    S3Client, 
    ListObjectsV2Command, 
    ListObjectsV2CommandInput, 
    GetObjectCommand,
    GetObjectCommandInput
} from "@aws-sdk/client-s3";
import { ICloudStorageClient } from './ICloudStorageClient';
import { DocumentSyncerSettings, S3Object } from './types';
import { Notice } from 'obsidian';
import { CryptoUtils, PlatformDetector } from './CryptoUtils';

/**
 * 移动端兼容的AWS S3客户端实现
 * 解决移动端WebView环境中的SubtleCrypto兼容性问题
 */
export class MobileCompatibleAwsS3Client implements ICloudStorageClient {
    private client: S3Client | null = null;
    private settings: DocumentSyncerSettings;
    private isInitialized: boolean = false;
    
    /**
     * 构造函数
     * @param settings 插件设置
     */
    constructor(settings: DocumentSyncerSettings) {
        this.settings = settings;
    }
    
    /**
     * 初始化客户端（确保加密环境就绪）
     */
    private async initializeIfNeeded(): Promise<void> {
        if (this.isInitialized) {
            return;
        }

        try {
            // 初始化加密环境
            await CryptoUtils.initialize();
            
            // 多次检查加密环境是否就绪，给polyfill更多时间
            let retryCount = 0;
            const maxRetries = 3;
            
            while (!CryptoUtils.isReady() && retryCount < maxRetries) {
                console.log(`等待加密环境就绪，重试 ${retryCount + 1}/${maxRetries}`);
                await new Promise(resolve => setTimeout(resolve, 200));
                retryCount++;
            }
            
            if (!CryptoUtils.isReady()) {
                const diagnosticInfo = CryptoUtils.getDiagnosticInfo();
                console.error('加密环境初始化失败，诊断信息:', diagnosticInfo);
                throw new Error(`加密环境初始化失败。环境信息: ${JSON.stringify(diagnosticInfo.environment)}`);
            }

            this.isInitialized = true;
            console.log('移动端兼容AWS S3客户端初始化完成');
        } catch (error) {
            console.error('AWS S3客户端初始化失败:', error);
            throw error;
        }
    }
    
    /**
     * 获取 S3 客户端实例
     * 延迟初始化，确保加密环境就绪
     * @returns S3Client 实例
     */
    private async getClient(): Promise<S3Client> {
        // 确保加密环境初始化
        await this.initializeIfNeeded();
        
        if (!this.client) {
            // 检查是否是 Cloudflare R2
            const isCloudflareR2 = this.settings.s3Endpoint?.includes('r2.cloudflarestorage.com');
            
            // 获取环境信息用于优化配置
            const envInfo = PlatformDetector.getEnvironmentInfo();
            const Sha256Implementation = CryptoUtils.getSha256Implementation();

            // 确保密钥格式正确，避免 Web Crypto API 错误
            const accessKeyId = this.ensureStringFormat(this.settings.s3AccessKey);
            const secretAccessKey = this.ensureStringFormat(this.settings.s3AccessSecret);

            // 移动端优化的客户端配置
            const clientConfig: any = {
                region: this.settings.s3Region || (isCloudflareR2 ? 'auto' : 'us-east-1'),
                endpoint: this.settings.s3Endpoint,
                credentials: {
                    accessKeyId: accessKeyId,
                    secretAccessKey: secretAccessKey
                },
                // 使用适合当前环境的SHA256实现
                sha256: Sha256Implementation,
                // 移动端优化配置
                requestHandler: {
                    requestTimeout: envInfo.isMobile ? 60000 : 30000, // 移动端使用更长超时
                    connectionTimeout: envInfo.isMobile ? 15000 : 10000,
                    // 移动端禁用keep-alive以避免连接问题
                    ...(envInfo.isMobile && {
                        keepAlive: false,
                        maxSockets: 1
                    })
                },
                // 为 Cloudflare R2 添加特殊配置
                ...(isCloudflareR2 && {
                    forcePathStyle: true, // R2 要求使用路径样式
                }),
                // 移动端特殊配置
                ...(envInfo.isMobile && {
                    maxAttempts: 3, // 减少重试次数
                    retryDelayOptions: {
                        base: 300, // 减少基础延迟
                        customBackoff: (retryCount: number) => Math.min(1000, 300 * Math.pow(2, retryCount))
                    }
                })
            };

            this.client = new S3Client(clientConfig);
            
            console.log('AWS S3客户端创建成功', {
                environment: envInfo,
                isCloudflareR2,
                sha256Implementation: envInfo.isMobile || envInfo.isWebView ? 'JS' : 'Browser'
            });
        }
        
        return this.client;
    }

    /**
     * 确保字符串格式正确，避免 Web Crypto API 错误
     * @param value 输入值
     * @returns 格式化后的字符串
     */
    private ensureStringFormat(value: string): string {
        if (!value) {
            return '';
        }

        // 如果是字符串，直接返回
        if (typeof value === 'string') {
            return value.trim();
        }

        // 如果是其他类型，转换为字符串
        return String(value).trim();
    }
    
    /**
     * 测试 S3 连接
     * @returns 连接是否成功
     */
    async testConnection(): Promise<boolean> {
        try {
            if (!this.validateSettings()) {
                return false;
            }

            // 显示加密环境诊断信息
            const diagnosticInfo = CryptoUtils.getDiagnosticInfo();
            console.log('加密环境诊断信息:', diagnosticInfo);

            // 尝试列出一个对象，只获取一个结果，测试连接
            const params: ListObjectsV2CommandInput = {
                Bucket: this.settings.s3BucketName,
                MaxKeys: 1,
                Prefix: this.settings.s3FilePath
            };

            const command = new ListObjectsV2Command(params);
            const client = await this.getClient();
            await client.send(command);

            // 在移动端显示成功信息
            if (diagnosticInfo.environment.isMobile) {
                new Notice('✅ AWS S3连接测试成功（移动端兼容模式）');
            }

            return true;
        } catch (error) {
            console.warn('AWS S3 连接测试失败:', error);

            // 提供详细的错误分析和解决建议
            const diagnosticInfo = CryptoUtils.getDiagnosticInfo();
            console.error('错误发生时的环境信息:', diagnosticInfo);

            if (error.message && error.message.includes('SubtleCrypto')) {
                new Notice('❌ 加密API错误：尝试安装polyfill后仍然失败。请检查网络连接或尝试重启应用。');
                console.error('SubtleCrypto polyfill失败详情:', {
                    error: error.message,
                    diagnosticInfo,
                    stack: error.stack
                });
            } else if (error.message && error.message.includes('CORS')) {
                new Notice('❌ CORS 错误：请配置存储桶的跨域访问策略。移动端对CORS更严格。');
            } else if (error.name === 'NetworkError' || error.message.includes('fetch')) {
                const networkMessage = diagnosticInfo.environment.isMobile 
                    ? '网络连接错误：移动端网络不稳定，请检查网络连接并重试。'
                    : '网络连接错误：请检查网络连接和存储桶配置。';
                new Notice(`❌ ${networkMessage}`);
            } else if (error.message && error.message.includes('timeout')) {
                new Notice('❌ 连接超时：移动端网络较慢，请稍后重试。');
            } else {
                new Notice(`❌ 连接测试失败: ${error.message}`);
            }

            return false;
        }
    }
    
    /**
     * 获取所有文件列表（用于ETag增量同步）
     * 针对移动端进行了优化
     * @returns S3 对象列表
     */
    async listAllFiles(): Promise<S3Object[]> {
        try {
            if (!this.validateSettings()) {
                return [];
            }
            
            // 移动端优化配置：减少单次请求大小，限制最大页数
            const envInfo = PlatformDetector.getEnvironmentInfo();
            const PAGE_SIZE = envInfo.isMobile ? 25 : 50; // 移动端减少页面大小
            const MAX_PAGES = envInfo.isMobile ? 10 : 20; // 移动端减少最大页数
            
            const s3Objects: S3Object[] = [];
            let continuationToken: string | undefined = undefined;
            let pageCount = 0;
            
            console.log(`开始获取所有文件列表（${envInfo.isMobile ? '移动端' : '桌面端'}）`);
            
            const client = await this.getClient();
            
            // 处理分页结果
            while (pageCount < MAX_PAGES) {
                const params: ListObjectsV2CommandInput = {
                    Bucket: this.settings.s3BucketName,
                    Prefix: this.settings.s3FilePath,
                    MaxKeys: PAGE_SIZE,
                    ...(continuationToken && { ContinuationToken: continuationToken })
                };
                
                const response = await client.send(new ListObjectsV2Command(params));
                const objects = response.Contents || [];
                
                // 处理当前页的对象
                for (const obj of objects) {
                    if (obj.Key && obj.LastModified && obj.Size) {
                        // 只处理 Markdown 文件
                        if (!obj.Key.endsWith('.md')) {
                            continue;
                        }
                        
                        s3Objects.push({
                            key: obj.Key,
                            lastModified: obj.LastModified,
                            size: obj.Size,
                            // 添加ETag字段
                            eTag: obj.ETag ? obj.ETag.replace(/"/g, '') : undefined
                        });
                    }
                }
                
                console.log(`页面 ${pageCount + 1}: 处理 ${objects.length} 个对象`);
                
                // 检查是否有更多页
                if (!response.IsTruncated) {
                    console.log('已到达最后一页');
                    break;
                }
                
                continuationToken = response.NextContinuationToken;
                pageCount++;
                
                // 移动端添加页面间延迟，避免请求过快
                if (envInfo.isMobile && pageCount < MAX_PAGES) {
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            }
            
            if (pageCount >= MAX_PAGES) {
                const message = `达到最大页数限制 (${MAX_PAGES})，可能还有更多文件未同步`;
                console.warn(message);
                if (envInfo.isMobile) {
                    new Notice(`📱 ${message}`);
                } else {
                    new Notice(`已同步前 ${MAX_PAGES} 页文件，如需同步更多文件，请再次执行同步`);
                }
            }
            
            // 按时间戳排序
            s3Objects.sort((a, b) => a.lastModified.getTime() - b.lastModified.getTime());
            
            console.log(`获取文件列表完成，共找到 ${s3Objects.length} 个文件`);
            return s3Objects;
        } catch (error) {
            console.error('获取 AWS S3 文件列表失败:', error);
            
            const envInfo = PlatformDetector.getEnvironmentInfo();
            
            // 提供更友好的错误信息
            if (error.message && error.message.includes('SubtleCrypto')) {
                const message = envInfo.isMobile 
                    ? '❌ 加密API错误（移动端）：请重启应用或检查网络连接。'
                    : '❌ 加密API错误：密钥格式可能不正确。请检查访问密钥和密钥格式。';
                new Notice(message);
            } else if (error.message && error.message.includes('timeout')) {
                new Notice(envInfo.isMobile ? '❌ 请求超时：移动端网络较慢，请稍后重试。' : '❌ 请求超时：请检查网络连接。');
            } else if (error.message && error.message.includes('CORS')) {
                new Notice('❌ CORS 错误：请配置存储桶的跨域访问策略。移动端对CORS要求更严格。');
            } else if (error.name === 'NetworkError' || error.message.includes('fetch')) {
                new Notice(envInfo.isMobile ? '❌ 网络错误：移动端网络不稳定，请检查连接。' : '❌ 网络连接错误：请检查网络连接。');
            } else {
                new Notice(`❌ 获取文件列表失败: ${error.message}`);
            }

            return [];
        }
    }
    
    /**
     * 获取指定时间戳之后的文件列表（保留用于向后兼容）
     * 针对移动端进行了优化
     * @param startTimestamp 开始时间戳（毫秒）
     * @returns S3 对象列表
     */
    async listFiles(startTimestamp: number): Promise<S3Object[]> {
        try {
            if (!this.validateSettings()) {
                return [];
            }
            
            // 移动端优化配置：减少单次请求大小，限制最大页数
            const envInfo = PlatformDetector.getEnvironmentInfo();
            const PAGE_SIZE = envInfo.isMobile ? 25 : 50; // 移动端减少页面大小
            const MAX_PAGES = envInfo.isMobile ? 10 : 20; // 移动端减少最大页数
            
            const s3Objects: S3Object[] = [];
            let continuationToken: string | undefined = undefined;
            let pageCount = 0;
            
            console.log(`开始增量同步（${envInfo.isMobile ? '移动端' : '桌面端'}），起始时间戳: ${new Date(startTimestamp).toISOString()}`);
            
            const client = await this.getClient();
            
            // 处理分页结果，使用优化的增量同步策略
            while (pageCount < MAX_PAGES) {
                const params: ListObjectsV2CommandInput = {
                    Bucket: this.settings.s3BucketName,
                    Prefix: this.settings.s3FilePath,
                    MaxKeys: PAGE_SIZE,
                    ...(continuationToken && { ContinuationToken: continuationToken })
                };
                
                const response = await client.send(new ListObjectsV2Command(params));
                const objects = response.Contents || [];
                
                let newFilesInPage = 0;
                
                // 处理当前页的对象
                for (const obj of objects) {
                    if (obj.Key && obj.LastModified && obj.Size) {
                        // 只处理 Markdown 文件
                        if (!obj.Key.endsWith('.md')) {
                            continue;
                        }
                        
                        // 只处理指定时间戳之后的文件
                        if (obj.LastModified.getTime() > startTimestamp) {
                            s3Objects.push({
                                key: obj.Key,
                                lastModified: obj.LastModified,
                                size: obj.Size
                            });
                            newFilesInPage++;
                        }
                    }
                }
                
                console.log(`页面 ${pageCount + 1}: 处理 ${objects.length} 个对象，找到 ${newFilesInPage} 个新文件`);
                
                // 移动端优化：如果连续页面无新文件，提前终止
                if (newFilesInPage === 0 && pageCount > 0 && envInfo.isMobile) {
                    console.log('移动端优化：连续页面无新文件，提前终止同步');
                    break;
                }
                
                // 检查是否有更多页
                if (!response.IsTruncated) {
                    console.log('已到达最后一页');
                    break;
                }
                
                continuationToken = response.NextContinuationToken;
                pageCount++;
                
                // 移动端添加页面间延迟，避免请求过快
                if (envInfo.isMobile && pageCount < MAX_PAGES) {
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            }
            
            if (pageCount >= MAX_PAGES) {
                const message = `达到最大页数限制 (${MAX_PAGES})，可能还有更多文件未同步`;
                console.warn(message);
                if (envInfo.isMobile) {
                    new Notice(`📱 ${message}`);
                } else {
                    new Notice(`已同步前 ${MAX_PAGES} 页文件，如需同步更多文件，请再次执行同步`);
                }
            }
            
            // 按时间戳排序
            s3Objects.sort((a, b) => a.lastModified.getTime() - b.lastModified.getTime());
            
            console.log(`同步完成，共找到 ${s3Objects.length} 个新文件`);
            return s3Objects;
        } catch (error) {
            console.error('获取 AWS S3 文件列表失败:', error);
            
            const envInfo = PlatformDetector.getEnvironmentInfo();
            
            // 提供更友好的错误信息
            if (error.message && error.message.includes('SubtleCrypto')) {
                const message = envInfo.isMobile 
                    ? '❌ 加密API错误（移动端）：请重启应用或检查网络连接。'
                    : '❌ 加密API错误：密钥格式可能不正确。请检查访问密钥和密钥格式。';
                new Notice(message);
            } else if (error.message && error.message.includes('timeout')) {
                new Notice(envInfo.isMobile ? '❌ 请求超时：移动端网络较慢，请稍后重试。' : '❌ 请求超时：请检查网络连接。');
            } else if (error.message && error.message.includes('CORS')) {
                new Notice('❌ CORS 错误：请配置存储桶的跨域访问策略。移动端对CORS要求更严格。');
            } else if (error.name === 'NetworkError' || error.message.includes('fetch')) {
                new Notice(envInfo.isMobile ? '❌ 网络错误：移动端网络不稳定，请检查连接。' : '❌ 网络连接错误：请检查网络连接。');
            } else {
                new Notice(`❌ 获取文件列表失败: ${error.message}`);
            }

            return [];
        }
    }
    
    /**
     * 下载文件内容
     * 针对移动端进行了优化
     * @param key 文件键名
     * @returns 文件内容
     */
    async downloadFile(key: string): Promise<string | null> {
        try {
            if (!this.validateSettings()) {
                return null;
            }
            
            const params: GetObjectCommandInput = {
                Bucket: this.settings.s3BucketName,
                Key: key
            };
            
            const command = new GetObjectCommand(params);
            const client = await this.getClient();
            const response = await client.send(command);
            
            // 读取文件内容
            if (response.Body) {
                const streamReader = response.Body.transformToString();
                return await streamReader;
            }
            
            return null;
        } catch (error) {
            console.warn(`下载 AWS S3 文件 ${key} 失败:`, error);
            
            const envInfo = PlatformDetector.getEnvironmentInfo();
            
            // 提供更友好的错误信息
            if (error.message && error.message.includes('timeout')) {
                new Notice(envInfo.isMobile ? '❌ 下载超时：移动端网络较慢，请重试。' : '❌ 下载超时：请检查网络连接。');
            } else if (error.message && error.message.includes('CORS')) {
                new Notice('❌ CORS 错误：请配置存储桶的跨域访问策略。');
            } else if (error.name === 'NetworkError' || error.message.includes('fetch')) {
                new Notice(envInfo.isMobile ? '❌ 网络错误：移动端网络不稳定。' : '❌ 网络连接错误。');
            } else {
                new Notice(`❌ 下载文件失败: ${error.message}`);
            }
            
            return null;
        }
    }
    
    /**
     * 验证 S3 设置是否完整
     * @returns 设置是否有效
     */
    private validateSettings(): boolean {
        if (!this.settings.s3BucketName) {
            new Notice('❌ S3 桶名称未配置');
            return false;
        }

        if (!this.settings.s3Endpoint) {
            new Notice('❌ S3 端点未配置');
            return false;
        }

        if (!this.settings.s3AccessKey || !this.settings.s3AccessSecret) {
            new Notice('❌ S3 访问密钥未配置');
            return false;
        }

        // 验证密钥格式
        if (!this.validateKeyFormat(this.settings.s3AccessKey, 'Access Key')) {
            return false;
        }

        if (!this.validateKeyFormat(this.settings.s3AccessSecret, 'Secret Key')) {
            return false;
        }

        return true;
    }

    /**
     * 验证密钥格式是否正确
     * @param key 密钥值
     * @param keyName 密钥名称（用于错误提示）
     * @returns 是否有效
     */
    private validateKeyFormat(key: string, keyName: string): boolean {
        if (!key || typeof key !== 'string') {
            new Notice(`❌ ${keyName} 格式无效：必须是非空字符串`);
            return false;
        }

        // 检查是否包含非法字符（可能导致 Web Crypto API 错误）
        const trimmedKey = key.trim();
        if (trimmedKey !== key) {
            console.warn(`${keyName} 包含前后空格，已自动清理`);
        }

        if (trimmedKey.length === 0) {
            new Notice(`❌ ${keyName} 不能为空`);
            return false;
        }

        return true;
    }

    /**
     * 获取客户端诊断信息
     */
    getDiagnosticInfo(): any {
        return {
            isInitialized: this.isInitialized,
            hasClient: !!this.client,
            cryptoDiagnostic: CryptoUtils.getDiagnosticInfo()
        };
    }
} 