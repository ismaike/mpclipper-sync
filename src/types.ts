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

// 同步状态枚举
export type SyncStatus = 'idle' | 'listing' | 'syncing' | 'paused' | 'completed' | 'failed';

// 文件同步状态
export type FileSyncStatus = 'pending' | 'downloading' | 'completed' | 'failed' | 'skipped';

// 文件同步结果
export interface FileSyncResult {
    key: string;
    status: FileSyncStatus;
    error?: string;
    size?: number;
    duration?: number; // 下载耗时（毫秒）
}

// 同步进度信息
export interface SyncProgress {
    status: SyncStatus;
    totalFiles: number;
    completedFiles: number;
    failedFiles: number;
    skippedFiles: number;
    currentFile?: string;
    startTime: number;
    lastUpdateTime: number;
    estimatedTimeRemaining?: number; // 预估剩余时间（毫秒）
    bytesDownloaded: number;
    totalBytes: number;
}

// 断点续传状态
export interface ResumeState {
    lastProcessedIndex: number;
    processedFiles: string[]; // 已处理的文件列表
    failedFiles: string[]; // 失败的文件列表
    timestamp: number;
}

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
    
    // ETag映射表，用于增量同步
    /** @deprecated 已废弃，使用快照管理器替代 */
    fileETags: Record<string, string>;  // key: 文件路径, value: ETag值
    
    // 断点续传状态
    /** @deprecated 已废弃，使用快照管理器替代 */
    resumeState?: ResumeState;
    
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
    
    // ETag映射表，用于增量同步
    fileETags: {},
    
    // 断点续传状态
    resumeState: undefined,
    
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

// 文档接口
export interface Document {
    id: string;
    title: string;
    content: string;
    path: string;
    timestamp: string;
}

// S3 对象接口
export interface S3Object {
    key: string;           // 对象键名（文件路径）
    lastModified: Date;    // 最后修改时间
    size: number;          // 文件大小
    content?: string;      // 文件内容
    eTag?: string;         // ETag值，用于增量同步
}


