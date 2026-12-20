/**
 * 差异计算器（决策引擎）
 * 负责构建混合态实体并计算同步决策
 */

import { 
    Entity, 
    MixedEntity, 
    SyncSnapshot, 
    SyncDecision, 
    ChangeType, 
    ConflictAction 
} from './types';
import { logger } from '../Logger';

/**
 * 决策分支编号说明：
 * - 3: 远端新建或上次下载失败待重试（!local && remote && !prevSync）-> 下载
 * - 3.1: 远端新建，但本地已有同名文件 -> 跳过
 * - 9: 远端修改，本地未变 -> 跳过（本地已有不覆盖）
 * - 15: 本地修改，远端未变 -> 跳过
 * - 24: 双方都修改（冲突）-> 根据冲突策略处理
 * - 33: 远端删除（历史有，现在没有）-> 跳过，不删本地
 * - 36: 本地已移除（远端有，历史有，本地无）-> 跳过，尊重用户操作
 * - 37: 已停用（不再按本地时间水位拦截，保留编号不复用）
 * - 0: 无变化或受保护路径
 */

interface DiffCalculatorOptions {
    /** 冲突处理策略 */
    conflictAction: ConflictAction;
    /** 受保护的路径列表（不同步） */
    protectedPaths?: string[];
}

export class DiffCalculator {
    private conflictAction: ConflictAction;
    private protectedPaths: string[];
    /** 上次快照中记录的下载失败文件 key 集合（用于调试日志标识重试） */
    private prevFailedKeys: Set<string> = new Set();

    constructor(options: DiffCalculatorOptions) {
        this.conflictAction = options.conflictAction;
        this.protectedPaths = options.protectedPaths || ['.obsidian/', 'bookmarks.json'];
    }

    /**
     * 构建混合态实体列表
     * 将本地、远端、历史快照三源数据合并
     * @param localEntities 本地实体列表
     * @param remoteEntities 远端实体列表
     * @param prevSnapshot 上次同步快照（可为空）
     * @returns 混合态实体列表
     */
    buildMixedEntities(
        localEntities: Entity[],
        remoteEntities: Entity[],
        prevSnapshot: SyncSnapshot | null
    ): MixedEntity[] {
        const mixed = new Map<string, MixedEntity>();
        // 每次重新赋值，避免同一 DiffCalculator 实例复用时残留旧的失败状态
        this.prevFailedKeys = new Set(prevSnapshot?.failedKeys ?? []);
        const prevEntities = prevSnapshot?.entities;
        const debugEnabled = logger.isDebugEnabled();

        // 延迟构建 keyRaw 索引：仅当存在按 key 未命中的远端文件时才构建，常规无变更同步零开销
        let prevByKeyRaw: Map<string, { dictKey: string; entity: Entity }> | null = null;
        let matchedPrevKeys: Set<string> | null = null;

        // 1. 添加远端实体（优先按 key 匹配，未命中再按云端 keyRaw 兜底）
        for (let i = 0; i < remoteEntities.length; i++) {
            const remote = remoteEntities[i];
            let prevSync = prevEntities?.[remote.key];

            if (!prevSync && prevEntities && remote.keyRaw) {
                if (!prevByKeyRaw) {
                    prevByKeyRaw = new Map<string, { dictKey: string; entity: Entity }>();
                    for (const dictKey in prevEntities) {
                        if (Object.prototype.hasOwnProperty.call(prevEntities, dictKey)) {
                            const prev = prevEntities[dictKey];
                            if (prev.keyRaw) {
                                prevByKeyRaw.set(prev.keyRaw, { dictKey, entity: prev });
                            }
                        }
                    }
                }
                const matchedByRaw = prevByKeyRaw.get(remote.keyRaw);
                if (matchedByRaw) {
                    prevSync = matchedByRaw.entity;
                    if (!matchedPrevKeys) {
                        matchedPrevKeys = new Set<string>();
                    }
                    matchedPrevKeys.add(matchedByRaw.dictKey);
                    if (debugEnabled) {
                        logger.debug('DiffCalculator', `通过 keyRaw 兜底匹配历史快照: ${remote.key}`, {
                            prevKey: matchedByRaw.dictKey,
                            keyRaw: remote.keyRaw
                        });
                    }
                }
            }

            mixed.set(remote.key, {
                key: remote.key,
                remote,
                prevSync
            });
        }

        // 2. 合并本地实体（local.keyRaw 为本地 vault 路径，不可与云端 prevByKeyRaw 匹配）
        for (let i = 0; i < localEntities.length; i++) {
            const local = localEntities[i];
            const existing = mixed.get(local.key);
            if (existing) {
                existing.local = local;
            } else {
                const prevSync = prevEntities?.[local.key];
                mixed.set(local.key, {
                    key: local.key,
                    local,
                    prevSync
                });
            }
        }

        // 3. 添加仅存在于历史快照中的实体（排除已进入 mixed 或通过 keyRaw 匹配过的条目）
        if (prevEntities) {
            for (const key in prevEntities) {
                if (
                    Object.prototype.hasOwnProperty.call(prevEntities, key) &&
                    !mixed.has(key) &&
                    (!matchedPrevKeys || !matchedPrevKeys.has(key))
                ) {
                    mixed.set(key, {
                        key,
                        prevSync: prevEntities[key]
                    });
                }
            }
        }

        return Array.from(mixed.values());
    }

    /**
     * 计算同步决策
     * @param mixedEntities 混合态实体列表
     * @returns 带有决策结果的混合态实体列表
     */
    calculateDecisions(mixedEntities: MixedEntity[]): MixedEntity[] {
        const debugEnabled = logger.isDebugEnabled();
        for (let i = 0; i < mixedEntities.length; i++) {
            this.calculateSingleDecision(mixedEntities[i], debugEnabled);
        }

        // 仅在调试模式开启时统计并输出日志
        if (debugEnabled) {
            this.logDecisionStats(mixedEntities);
        }

        return mixedEntities;
    }

    /**
     * 输出决策统计日志
     */
    private logDecisionStats(entities: MixedEntity[]): void {
        // 按 change 类型分组统计
        const changeStats = new Map<string, number>();
        let pullCount = 0;
        let skipCount = 0;
        let conflictCount = 0;

        for (const entity of entities) {
            // 统计决策类型
            if (entity.decision === 'pull') {
                pullCount++;
            } else if (entity.decision === 'skip') {
                skipCount++;
            } else if (entity.decision?.startsWith('conflict')) {
                conflictCount++;
            }

            // 统计变更类型（用于解释跳过原因）
            if (entity.change) {
                changeStats.set(entity.change, (changeStats.get(entity.change) || 0) + 1);
            }
        }

        // 输出总体统计
        logger.debug('DiffCalculator', `决策统计: 待下载 ${pullCount}, 跳过 ${skipCount}, 冲突 ${conflictCount}`);

        // 如果有跳过的文件，输出跳过原因分布
        if (skipCount > 0) {
            const skipReasons: string[] = [];
            
            const localExists = changeStats.get('local_exists') || 0;
            const localRemoved = changeStats.get('local_removed') || 0;
            const unchanged = changeStats.get('unchanged') || 0;
            const localModified = changeStats.get('local_modified') || 0;
            const remoteDeleted = changeStats.get('remote_deleted') || 0;
            const remoteModified = changeStats.get('remote_modified') || 0;

            if (localExists > 0) skipReasons.push(`本地已有 ${localExists}`);
            if (localRemoved > 0) skipReasons.push(`本地已移除 ${localRemoved}`);
            if (unchanged > 0) skipReasons.push(`无变化 ${unchanged}`);
            if (localModified > 0) skipReasons.push(`本地已修改 ${localModified}`);
            if (remoteDeleted > 0) skipReasons.push(`远端已删除 ${remoteDeleted}`);
            if (remoteModified > 0 && skipCount > 0) skipReasons.push(`远端已修改但本地存在 ${remoteModified}`);

            if (skipReasons.length > 0) {
                logger.debug('DiffCalculator', `跳过原因: ${skipReasons.join(', ')}`);
            }
        }
    }

    /**
     * 计算单个实体的同步决策
     */
    private calculateSingleDecision(entity: MixedEntity, debugEnabled: boolean): void {
        const { local, remote, prevSync } = entity;

        if (this.isProtectedPath(entity.key)) {
            entity.decision = 'skip';
            entity.decisionBranch = 0;
            entity.change = 'unchanged';
            if (debugEnabled) {
                logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                    branch: 0,
                    decision: 'skip',
                    change: 'protected_path'
                });
            }
            return;
        }

        if (local) {
            if (remote && prevSync) {
                const remoteChanged = !this.entityEquals(remote, prevSync);
                const localChanged = !this.entityEquals(local, prevSync);

                if (remoteChanged && localChanged) {
                    entity.change = 'both_modified';
                    entity.decisionBranch = 24;
                    entity.decision = this.resolveConflict(entity);
                } else if (remoteChanged) {
                    entity.decision = 'skip';
                    entity.decisionBranch = 9;
                    entity.change = 'remote_modified';
                } else if (localChanged) {
                    entity.decision = 'skip';
                    entity.decisionBranch = 15;
                    entity.change = 'local_modified';
                } else {
                    entity.decision = 'skip';
                    entity.decisionBranch = 0;
                    entity.change = 'unchanged';
                }

                if (debugEnabled) {
                    logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                        branch: entity.decisionBranch,
                        decision: entity.decision,
                        change: entity.change,
                        remoteChanged,
                        localChanged,
                        remoteMtime: remote.mtime,
                        localMtime: local.mtime,
                        prevSyncMtime: prevSync.mtime,
                        remoteEtag: remote.etag,
                        prevSyncEtag: prevSync.etag
                    });
                }
            } else if (remote && !prevSync) {
                entity.decision = 'skip';
                entity.decisionBranch = 31;
                entity.change = 'local_exists';
                if (debugEnabled) {
                    logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                        branch: 31,
                        decision: 'skip',
                        change: 'local_exists',
                        hasLocal: true,
                        hasRemote: true,
                        hasPrevSync: false
                    });
                }
            } else {
                entity.decision = 'skip';
                entity.decisionBranch = 0;
                entity.change = 'unchanged';
                if (debugEnabled) {
                    logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                        branch: 0,
                        decision: 'skip',
                        change: 'local_only'
                    });
                }
            }
            return;
        }

        if (remote) {
            if (!prevSync) {
                // 以集合差集判定新文件/待重试文件，不再按本地时间水位拦截（分支 37 已停用）
                entity.decision = 'pull';
                entity.decisionBranch = 3;
                entity.change = 'remote_created';
                if (debugEnabled) {
                    logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                        branch: 3,
                        decision: 'pull',
                        change: 'remote_created',
                        isRetry: this.prevFailedKeys.has(entity.key),
                        remoteMtime: remote.mtime
                    });
                }
            } else {
                entity.decision = 'skip';
                entity.decisionBranch = 36;
                entity.change = 'local_removed';
                if (debugEnabled) {
                    logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                        branch: 36,
                        decision: 'skip',
                        change: 'local_removed',
                        reason: '曾经同步过但用户已删除'
                    });
                }
            }
            return;
        }

        if (!remote && prevSync) {
            entity.decision = 'skip';
            entity.decisionBranch = 33;
            entity.change = 'remote_deleted';
            if (debugEnabled) {
                logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                    branch: 33,
                    decision: 'skip',
                    change: 'remote_deleted'
                });
            }
            return;
        }

        entity.decision = 'skip';
        entity.decisionBranch = 0;
        entity.change = 'unchanged';
        if (debugEnabled) {
            logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                branch: 0,
                decision: 'skip',
                change: 'unknown'
            });
        }
    }

    /**
     * 比较两个实体是否相等
     * 优先使用 ETag，其次使用 mtime + size
     */
    private entityEquals(a: Entity, b: Entity): boolean {
        // 优先比较 ETag
        if (a.etag && b.etag) {
            return a.etag === b.etag;
        }
        // 回退到 mtime + size 比较
        return a.mtime === b.mtime && a.size === b.size;
    }

    /**
     * 解决冲突
     */
    private resolveConflict(entity: MixedEntity): SyncDecision {
        const { local, remote } = entity;

        switch (this.conflictAction) {
            case 'keep_newer':
                // 比较修改时间，选择较新的版本
                if (remote && local) {
                    if (remote.mtime > local.mtime) {
                        return 'conflict_keep_remote';
                    } else {
                        return 'conflict_keep_local';
                    }
                }
                return 'skip';

            case 'keep_remote':
                // 始终保留远端版本
                return 'conflict_keep_remote';

            case 'skip':
            default:
                // 跳过冲突文件
                return 'skip';
        }
    }

    /**
     * 检查是否为受保护路径
     */
    private isProtectedPath(key: string): boolean {
        const protectedPaths = this.protectedPaths;
        for (let i = 0; i < protectedPaths.length; i++) {
            const p = protectedPaths[i];
            if (key === p || key.startsWith(p)) {
                return true;
            }
        }
        return false;
    }
}

