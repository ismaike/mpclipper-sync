import { S3Client } from "@aws-sdk/client-s3";
import { ICloudStorageClient } from './ICloudStorageClient';
import { DocumentSyncerSettings } from '../types';
import { BaseAwsS3Client } from './BaseAwsS3Client';
import { logger } from '../Logger';

export class AwsS3Client extends BaseAwsS3Client implements ICloudStorageClient {
    private client: S3Client | null = null;

    constructor(settings: DocumentSyncerSettings) {
        super(settings);
    }

    protected async getClient(): Promise<S3Client> {
        if (!this.client) {
            const isCloudflareR2 = this.settings.s3Endpoint?.includes('r2.cloudflarestorage.com');
            const accessKeyId = this.ensureStringFormat(this.settings.s3AccessKey);
            const secretAccessKey = this.ensureStringFormat(this.settings.s3AccessSecret);

            logger.debug('AwsS3Client', '创建 S3 客户端', {
                region: this.settings.storageType === 'minio' ? 'us-east-1'
                    : (this.settings.s3Region || (isCloudflareR2 ? 'auto' : 'us-east-1')),
                endpoint: this.settings.s3Endpoint,
                isCloudflareR2,
                storageType: this.settings.storageType
            });
            this.client = new S3Client({
                region: this.settings.storageType === 'minio' ? 'us-east-1'
                    : (this.settings.s3Region || (isCloudflareR2 ? 'auto' : 'us-east-1')),
                endpoint: this.settings.s3Endpoint,
                credentials: { accessKeyId, secretAccessKey },
                requestHandler: {
                    requestTimeout: 30000,
                    ...(isCloudflareR2 ? { httpsAgent: undefined } : {})
                },
                ...(isCloudflareR2 && { forcePathStyle: true }),
                ...(this.settings.storageType === 'minio' && { forcePathStyle: true })
            });
        }
        return this.client;
    }
}
