import { S3Client } from "@aws-sdk/client-s3";
import { ICloudStorageClient } from './ICloudStorageClient';
import { DocumentSyncerSettings } from '../types';
import { BaseAwsS3Client } from './BaseAwsS3Client';
import { CryptoUtils, PlatformDetector } from '../CryptoUtils';

export class MobileCompatibleAwsS3Client extends BaseAwsS3Client implements ICloudStorageClient {
    private client: S3Client | null = null;
    private isInitialized: boolean = false;

    constructor(settings: DocumentSyncerSettings) {
        super(settings);
    }

    private async initializeIfNeeded(): Promise<void> {
        if (this.isInitialized) {
            return;
        }

        const envInfo = PlatformDetector.getEnvironmentInfo();

        try {
            console.log('开始初始化移动端兼容AWS S3客户端', { envInfo });

            if (envInfo.isAndroid) {
                console.log('检测到Android设备，使用Android专门的初始化策略');
                await new Promise(resolve => setTimeout(resolve, 1000));
            }

            await CryptoUtils.initialize();

            let retryCount = 0;
            const maxRetries = envInfo.isAndroid ? 10 : 5;
            const retryDelay = envInfo.isAndroid ? 500 : 200;

            while (!CryptoUtils.isReady() && retryCount < maxRetries) {
                console.log(`等待加密环境就绪，重试 ${retryCount + 1}/${maxRetries} (${envInfo.isAndroid ? 'Android' : 'Other'})`);
                await new Promise(resolve => setTimeout(resolve, retryDelay));
                retryCount++;
            }

            if (!CryptoUtils.isReady()) {
                const diagnosticInfo = CryptoUtils.getDiagnosticInfo();
                console.error('加密环境初始化失败，诊断信息:', diagnosticInfo);

                if (envInfo.isAndroid) {
                    throw new Error(`Android设备加密环境初始化失败。这可能是由于Android WebView的限制。建议：\n1. 重启Obsidian应用\n2. 检查网络连接\n3. 确保Obsidian是最新版本\n\n技术信息: ${JSON.stringify(diagnosticInfo.environment)}`);
                } else {
                    throw new Error(`加密环境初始化失败。环境信息: ${JSON.stringify(diagnosticInfo.environment)}`);
                }
            }

            this.isInitialized = true;
            console.log(`移动端兼容AWS S3客户端初始化完成 (${envInfo.isAndroid ? 'Android优化模式' : '标准移动端模式'})`);
        } catch (error) {
            console.error('AWS S3客户端初始化失败:', error);

            if (envInfo.isAndroid) {
                throw new Error(`Android设备同步功能初始化失败: ${(error as Error).message}\n\n建议解决方案:\n1. 完全关闭并重新打开Obsidian\n2. 检查网络连接是否稳定\n3. 尝试切换到WiFi网络\n4. 清除Obsidian应用缓存后重试`);
            } else {
                throw error;
            }
        }
    }

    protected async getClient(): Promise<S3Client> {
        await this.initializeIfNeeded();

        if (!this.client) {
            const isCloudflareR2 = this.settings.s3Endpoint?.includes('r2.cloudflarestorage.com');
            const envInfo = PlatformDetector.getEnvironmentInfo();
            const Sha256Implementation = CryptoUtils.getSha256Implementation();
            const accessKeyId = this.ensureStringFormat(this.settings.s3AccessKey);
            const secretAccessKey = this.ensureStringFormat(this.settings.s3AccessSecret);

            const clientConfig: Record<string, unknown> = {
                region: this.settings.storageType === 'minio' ? 'us-east-1'
                    : (this.settings.s3Region || (isCloudflareR2 ? 'auto' : 'us-east-1')),
                endpoint: this.settings.s3Endpoint,
                credentials: { accessKeyId, secretAccessKey },
                sha256: Sha256Implementation,
                requestHandler: {
                    requestTimeout: envInfo.isMobile ? 60000 : 30000,
                    connectionTimeout: envInfo.isMobile ? 15000 : 10000,
                    ...(envInfo.isMobile && { keepAlive: false, maxSockets: 1 })
                },
                ...(isCloudflareR2 && { forcePathStyle: true }),
                ...(envInfo.isMobile && {
                    maxAttempts: 3,
                    retryDelayOptions: {
                        base: 300,
                        customBackoff: (retryCount: number) => Math.min(1000, 300 * Math.pow(2, retryCount))
                    }
                }),
                ...(this.settings.storageType === 'minio' && { forcePathStyle: true })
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

    protected getPageSize(): number {
        return PlatformDetector.getEnvironmentInfo().isMobile ? 50 : 100;
    }

    protected async pageDelay(pageCount: number): Promise<void> {
        const envInfo = PlatformDetector.getEnvironmentInfo();
        if (envInfo.isMobile) {
            await new Promise(resolve => setTimeout(resolve, 200));
        } else if (pageCount % 10 === 0) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }

    getDiagnosticInfo(): { isInitialized: boolean; hasClient: boolean; cryptoDiagnostic: ReturnType<typeof CryptoUtils.getDiagnosticInfo> } {
        return {
            isInitialized: this.isInitialized,
            hasClient: !!this.client,
            cryptoDiagnostic: CryptoUtils.getDiagnosticInfo()
        };
    }
}
