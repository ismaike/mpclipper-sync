import { ICloudStorageClient } from './ICloudStorageClient';
import { CloudStorageClientFactory } from './CloudStorageClientFactory';
import { DocumentSyncerSettings, S3Object } from '../types';

export class S3ApiClient implements ICloudStorageClient {
    private client: ICloudStorageClient | null = null;
    private settings: DocumentSyncerSettings;

    constructor(settings: DocumentSyncerSettings) {
        this.settings = settings;
    }

    private getClient(): ICloudStorageClient {
        if (!this.client) {
            this.client = CloudStorageClientFactory.createClient(this.settings);
        }
        return this.client;
    }

    async testConnection(): Promise<boolean> {
        return await this.getClient().testConnection();
    }

    async listAllFiles(): Promise<S3Object[]> {
        return await this.getClient().listAllFiles();
    }

    async downloadFile(key: string): Promise<string | null> {
        return await this.getClient().downloadFile(key);
    }
}
