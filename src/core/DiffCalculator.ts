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
 * - 3: 远端新建（上次同步后创建），本地无 -> 下载
 * - 3.1: 远端新建，但本地已有同名文件 -> 跳过
 * - 9: 远端修改，本地未变 -> 跳过（本地已有不覆盖）
 * - 15: 本地修改，远端未变 -> 跳过
 * - 24: 双方都修改（冲突）-> 根据冲突策略处理
 * - 33: 远端删除（历史有，现在没有）-> 跳过，不删本地
 * - 36: 本地已移除（远端有，历史有，本地无）-> 跳过，尊重用户操作
 * - 37: 旧文件未同步（远端有，历史无，本地无，但文件早于上次同步）-> 跳过
 * - 0: 无变化或受保护路径
 */

export interface DiffCalculatorOptions {
    /** 冲突处理策略 */
    conflictAction: ConflictAction;
    /** 受保护的路径列表（不同步） */
    protectedPaths?: string[];
}

export class DiffCalculator {
    private conflictAction: ConflictAction;
    private protectedPaths: string[];
    /** 上次同步时间戳（秒级），用于判断文件是否在上次同步之后创建 */
    private lastSyncTimestamp: number = 0;

    constructor(options: DiffCalculatorOptions) {
        this.conflictAction = options.conflictAction;
        this.protectedPaths = options.protectedPaths || ['.obsidian/', 'bookmarks.json'];
    }

    /**
     * 设置上次同步时间戳（从快照中获取）
     * @param timestamp 毫秒级时间戳
     */
    setLastSyncTimestamp(timestamp: number): void {
        // 转换为秒级时间戳（与 entity.mtime 一致）
        this.lastSyncTimestamp = Math.floor(timestamp / 1000);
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

        // 1. 添加远端实体
        for (const remote of remoteEntities) {
            mixed.set(remote.key, {
                key: remote.key,
                remote,
                prevSync: prevSnapshot?.entities[remote.key]
            });
        }

        // 2. 合并本地实体
        for (const local of localEntities) {
            const existing = mixed.get(local.key);
            if (existing) {
                existing.local = local;
            } else {
                mixed.set(local.key, {
                    key: local.key,
                    local,
                    prevSync: prevSnapshot?.entities[local.key]
                });
            }
        }

        // 3. 添加仅存在于历史快照中的实体（用于删除检测）
        if (prevSnapshot) {
            for (const [key, prev] of Object.entries(prevSnapshot.entities)) {
                if (!mixed.has(key)) {
                    mixed.set(key, {
                        key,
                        prevSync: prev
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
        for (const entity of mixedEntities) {
            this.calculateSingleDecision(entity);
        }

        // 输出决策统计（包含跳过原因分布）
        this.logDecisionStats(mixedEntities);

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
        console.log(`[同步] 决策统计: 待下载 ${pullCount}, 跳过 ${skipCount}, 冲突 ${conflictCount}`);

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
                console.log(`[同步] 跳过原因: ${skipReasons.join(', ')}`);
            }
        }
    }

    /**
     * 计算单个实体的同步决策
     */
    private calculateSingleDecision(entity: MixedEntity): void {
        const { local, remote, prevSync } = entity;

        if (this.isProtectedPath(entity.key)) {
            entity.decision = 'skip';
            entity.decisionBranch = 0;
            entity.change = 'unchanged';
            logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                branch: 0,
                decision: 'skip',
                change: 'protected_path'
            });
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
            } else if (remote && !prevSync) {
                entity.decision = 'skip';
                entity.decisionBranch = 31;
                entity.change = 'local_exists';
                logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                    branch: 31,
                    decision: 'skip',
                    change: 'local_exists',
                    hasLocal: true,
                    hasRemote: true,
                    hasPrevSync: false
                });
            } else {
                entity.decision = 'skip';
                entity.decisionBranch = 0;
                entity.change = 'unchanged';
                logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                    branch: 0,
                    decision: 'skip',
                    change: 'local_only'
                });
            }
            return;
        }

        if (remote) {
            if (!prevSync) {
                if (this.lastSyncTimestamp > 0 && remote.mtime < this.lastSyncTimestamp) {
                    entity.decision = 'skip';
                    entity.decisionBranch = 37;
                    entity.change = 'local_removed';
                    logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                        branch: 37,
                        decision: 'skip',
                        change: 'local_removed',
                        reason: '文件早于上次同步但本地不存在',
                        remoteMtime: remote.mtime,
                        remoteMtimeReadable: new Date(remote.mtime * 1000).toISOString(),
                        lastSyncTimestamp: this.lastSyncTimestamp,
                        lastSyncReadable: new Date(this.lastSyncTimestamp * 1000).toISOString()
                    });
                } else {
                    entity.decision = 'pull';
                    entity.decisionBranch = 3;
                    entity.change = 'remote_created';
                    logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                        branch: 3,
                        decision: 'pull',
                        change: 'remote_created',
                        remoteMtime: remote.mtime,
                        lastSyncTimestamp: this.lastSyncTimestamp
                    });
                }
            } else {
                entity.decision = 'skip';
                entity.decisionBranch = 36;
                entity.change = 'local_removed';
                logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                    branch: 36,
                    decision: 'skip',
                    change: 'local_removed',
                    reason: '曾经同步过但用户已删除'
                });
            }
            return;
        }

        if (!remote && prevSync) {
            entity.decision = 'skip';
            entity.decisionBranch = 33;
            entity.change = 'remote_deleted';
            logger.debug('DiffCalculator', `决策: ${entity.key}`, {
                branch: 33,
                decision: 'skip',
                change: 'remote_deleted'
            });
            return;
        }

        entity.decision = 'skip';
        entity.decisionBranch = 0;
        entity.change = 'unchanged';
        logger.debug('DiffCalculator', `决策: ${entity.key}`, {
            branch: 0,
            decision: 'skip',
            change: 'unknown'
        });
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
        return this.protectedPaths.some(p => key.startsWith(p) || key === p);
    }

    /**
     * 获取需要执行的实体列表（过滤掉 skip）
     */
    getActionableEntities(entities: MixedEntity[]): MixedEntity[] {
        return entities.filter(e => e.decision !== 'skip');
    }

    /**
     * 生成决策报告（用于调试）
     */
    generateReport(entities: MixedEntity[]): string {
        const lines: string[] = ['=== 同步决策报告 ==='];

        const grouped = new Map<string, MixedEntity[]>();
        for (const entity of entities) {
            const key = `${entity.decision || 'unknown'}_${entity.change || 'unknown'}`;
            if (!grouped.has(key)) {
                grouped.set(key, []);
            }
            grouped.get(key)!.push(entity);
        }

        for (const [key, items] of grouped) {
            lines.push(`\n[${key}] (${items.length} 个文件)`);
            for (const item of items.slice(0, 5)) {
                lines.push(`  - ${item.key} (branch: ${item.decisionBranch})`);
            }
            if (items.length > 5) {
                lines.push(`  ... 还有 ${items.length - 5} 个文件`);
            }
        }

        return lines.join('\n');
    }
}

