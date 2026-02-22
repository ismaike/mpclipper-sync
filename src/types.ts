// 存储类型
export type StorageType = 's3' | 'minio' | 'aliyun' | 'tencent';

// 冲突处理策略
export type ConflictAction = 
    /** 保留更新时间较新的版本 */
    | 'keep_newer'
    /** 始终保留远端版本 */
    | 'keep_remote'
    /** 跳过冲突文件 */
    | 'skip';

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
    concurrentDownloads: 3, // 默认3个并发下载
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
    debugMode: false
};

// S3 对象接口
export interface S3Object {
    key: string;           // 对象键名（文件路径）
    lastModified: Date;    // 最后修改时间
    size: number;          // 文件大小
    content?: string;      // 文件内容
    eTag?: string;         // ETag值，用于增量同步
}


