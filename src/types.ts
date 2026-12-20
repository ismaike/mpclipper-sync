import { ConflictAction } from './core/types';

// 存储类型
export type StorageType = 's3' | 'minio' | 'aliyun' | 'tencent';

// 插件设置接口
export interface DocumentSyncerSettings {
    // S3 配置
    s3Endpoint: string;
    s3Region: string;
    s3BucketName: string;
    s3AccessKey: string;
    s3AccessSecret: string;
    s3FilePath: string;         // S3 文件路径前缀

    // 存储类型
    storageType: StorageType;

    // 同步配置
    syncFolder: string;
    groupByDate: boolean;       // 新增配置项：按日期分组
    concurrentDownloads: number; // 并发下载数量
    conflictAction: ConflictAction; // 冲突处理策略

    // 通用配置
    autoSync: boolean;
    autoSyncInterval: number;   // 以分钟为单位
    lastSyncTime: string;
    lastSyncTimestamp: number;  // 上次同步时间戳（毫秒）
    
    // 同步统计
    syncStats: {
        totalSyncs: number;
        lastSyncDuration: number; // 上次同步耗时（毫秒）
        averageSyncDuration: number; // 平均同步耗时（毫秒）
        totalFilesDownloaded: number;
        totalBytesDownloaded: number;
    };

    // 调试模式
    debugMode: boolean; // 是否启用调试日志

    // 更新说明提示
    lastSeenVersion: string;   // 上次已展示或记录的插件版本号
    showReleaseNotes: boolean; // 版本更新后是否自动弹出更新说明
}

/** 
 * 默认设置
 */
export const DEFAULT_SETTINGS: DocumentSyncerSettings = {
    // S3 配置
    s3Endpoint: '',
    s3Region: '',
    s3BucketName: '',
    s3AccessKey: '',
    s3AccessSecret: '',
    s3FilePath: '',
    
    // 存储类型
    storageType: 's3',
    
    // 同步配置
    syncFolder: '',
    groupByDate: false,
    concurrentDownloads: 6, // 桌面端默认 6 个并发下载（移动端自动限制为 3）
    conflictAction: 'keep_newer', // 默认保留较新版本
    
    // 通用配置
    autoSync: false,
    autoSyncInterval: 30, // 默认 30 分钟
    lastSyncTime: '',
    lastSyncTimestamp: 0,
    
    // 同步统计
    syncStats: {
        totalSyncs: 0,
        lastSyncDuration: 0,
        averageSyncDuration: 0,
        totalFilesDownloaded: 0,
        totalBytesDownloaded: 0
    },

    // 调试模式
    debugMode: false,

    // 更新说明提示
    lastSeenVersion: '',
    showReleaseNotes: true
};

// S3 对象接口
export interface S3Object {
    key: string;           // 对象键名（文件路径）
    lastModified: Date;    // 最后修改时间
    size: number;          // 文件大小
    content?: string;      // 文件内容
    eTag?: string;         // ETag值，用于增量同步
}


