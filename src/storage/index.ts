/**
 * 云存储模块
 * 提供多云存储平台的统一访问接口
 */

export type { ICloudStorageClient } from './ICloudStorageClient';
export { S3ApiClient } from './S3ApiClient';
export { CloudStorageClientFactory } from './CloudStorageClientFactory';
export type { CloudProvider } from './CloudStorageClientFactory';

