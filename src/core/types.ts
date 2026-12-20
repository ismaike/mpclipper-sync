/**
 * 核心同步类型定义
 * 基于三源混合态（local/remote/prevSync）的增量同步模型
 */

/**
 * 实体基础信息
 * 表示一个文件或目录的元数据
 */
export interface Entity {
    /** 相对路径（去除前缀后，用于本地存储） */
    key: string;
    /** 原始路径（云端完整路径） */
    keyRaw: string;
    /** 修改时间（秒级时间戳） */
    mtime: number;
    /** 文件大小（字节） */
    size: number;
    /** ETag 值（可选，分片上传时不可靠） */
    etag?: string;
    /** 是否为目录 */
    isFolder: boolean;
}

/**
 * 混合态实体
 * 聚合 local/remote/prevSync 三源数据，用于决策计算
 */
export interface MixedEntity {
    /** 相对路径（统一标识） */
    key: string;
    /** 本地当前状态 */
    local?: Entity;
    /** 远端当前状态 */
    remote?: Entity;
    /** 上次同步快照中的状态 */
    prevSync?: Entity;
    /** 同步决策 */
    decision?: SyncDecision;
    /** 决策分支编号（用于调试） */
    decisionBranch?: number;
    /** 变更类型 */
    change?: ChangeType;
}

/**
 * 同步决策类型
 */
export type SyncDecision = 
    /** 从远端拉取到本地 */
    | 'pull'
    /** 跳过，不执行任何操作 */
    | 'skip'
    /** 冲突：保留远端版本 */
    | 'conflict_keep_remote'
    /** 冲突：保留本地版本 */
    | 'conflict_keep_local';

/**
 * 变更类型
 */
export type ChangeType = 
    /** 远端新建文件 */
    | 'remote_created'
    /** 远端修改文件 */
    | 'remote_modified'
    /** 远端删除文件 */
    | 'remote_deleted'
    /** 本地已存在（跳过） */
    | 'local_exists'
    /** 本地修改文件 */
    | 'local_modified'
    /** 本地已移除（用户移走或删除了同步过的文件） */
    | 'local_removed'
    /** 双方都有修改（冲突） */
    | 'both_modified'
    /** 无变化 */
    | 'unchanged';

/**
 * 冲突处理策略
 */
export type ConflictAction = 
    /** 保留更新时间较新的版本 */
    | 'keep_newer'
    /** 始终保留远端版本 */
    | 'keep_remote'
    /** 跳过冲突文件 */
    | 'skip';

/**
 * 同步快照
 * 记录某一时刻的同步状态，用于增量对比
 */
export interface SyncSnapshot {
    /** 快照版本号 */
    version: number;
    /** 列举开始时间戳（毫秒），用于判断文件是否在上次列举之后上传 */
    timestamp: number;
    /** 实体映射表：key -> Entity */
    entities: Record<string, Entity>;
    /** 上次同步下载失败的文件 key 列表（下次同步将重试） */
    failedKeys?: string[];
}

/** 当前快照版本 */
export const SNAPSHOT_VERSION = 1;

/**
 * 同步计划项
 * 表示一个待执行的同步操作
 */
export interface SyncPlanItem {
    /** 文件相对路径 */
    key: string;
    /** 操作类型 */
    action: 'create_folder' | 'download';
    /** 关联的混合态实体 */
    entity: MixedEntity;
    /** 执行优先级（数字越小优先级越高） */
    priority: number;
}

/**
 * 执行进度回调参数
 */
export interface ExecutionProgress {
    /** 已完成数量 */
    completed: number;
    /** 失败数量 */
    failed: number;
    /** 跳过数量 */
    skipped: number;
    /** 总数量 */
    total: number;
    /** 当前处理的文件 */
    currentFile?: string;
}

/**
 * 同步触发方式
 */
export type SyncTrigger = 'manual' | 'auto' | 'retry';

/**
 * 各阶段耗时（毫秒）
 */
export interface SyncStageTimings {
    listingMs?: number;
    diffMs?: number;
    downloadMs?: number;
    snapshotMs?: number;
}

/**
 * 历史记录中的已下载文件条目
 */
export interface SyncHistoryDownloadedFile {
    key: string;
    localPath: string;
    size: number;
    mtime: number;
}

/**
 * 历史记录中的失败文件条目
 */
export interface SyncHistoryFailedFile {
    key: string;
    error: string;
}

/**
 * 单次同步历史记录
 */
export interface SyncHistoryRecord {
    id: string;
    startedAt: number;
    durationMs: number;
    trigger: SyncTrigger;
    status: 'success' | 'partial' | 'aborted' | 'failed';
    stages: SyncStageTimings;
    stats: {
        downloaded: number;
        skipped: number;
        failed: number;
        localRemoved: number;
        bytesDownloaded: number;
        total: number;
    };
    downloadedFiles: SyncHistoryDownloadedFile[];
    failedFiles: SyncHistoryFailedFile[];
    error?: string;
}

/**
 * 执行结果
 */
export interface ExecutionResult {
    /** 成功的文件列表 */
    success: string[];
    /** 成功下载的文件详情列表（用于同步历史展示与直接打开） */
    downloadedFiles: SyncHistoryDownloadedFile[];
    /** 失败的文件列表（含错误信息）—— 仅包含文件下载失败，不含目录 */
    failed: Array<{ key: string; error: string }>;
    /** 失败的目录列表（目录创建失败，通常非致命） */
    failedFolders: Array<{ key: string; error: string }>;
    /** 跳过的文件列表 */
    skipped: string[];
    /** 本次下载的总字节数 */
    bytesDownloaded: number;
}

/**
 * 同步结果
 */
export interface SyncResult {
    /** 是否成功 */
    success: boolean;
    /** 同步耗时（毫秒） */
    duration: number;
    /** 错误信息（失败时） */
    error?: string;
    /** 同步统计 */
    stats?: {
        /** 下载文件数 */
        downloaded: number;
        /** 跳过文件数 */
        skipped: number;
        /** 失败文件数 */
        failed: number;
        /** 总文件数 */
        total: number;
        /** 本地已移除的文件数（用户移走/删除了同步过的文件） */
        localRemoved?: number;
        /** 本次下载的总字节数 */
        bytesDownloaded?: number;
    };
    /** 本次同步生成的历史记录 */
    historyRecord?: SyncHistoryRecord;
}

/**
 * 进度回调函数类型
 */
export type ProgressCallback = (progress: ExecutionProgress) => void;

