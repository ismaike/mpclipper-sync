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

/**
 * 决策分支编号说明：
 * - 3: 远端新建，本地无
 * - 3.1: 远端新建，但本地已有同名文件（跳过）
 * - 9: 远端修改，本地未变（拉取覆盖）
 * - 15: 本地修改，远端未变（跳过）
 * - 24: 双方都修改（冲突）
 * - 33: 远端删除（跳过，不删本地）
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

        // 输出决策统计
        const stats = this.getDecisionStats(mixedEntities);
        console.log(`[DiffCalculator] 决策统计: pull=${stats.pull}, skip=${stats.skip}, conflict=${stats.conflict}`);

        return mixedEntities;
    }

    /**
     * 计算单个实体的同步决策
     */
    private calculateSingleDecision(entity: MixedEntity): void {
        const { local, remote, prevSync } = entity;

        // 检查是否为受保护路径
        if (this.isProtectedPath(entity.key)) {
            entity.decision = 'skip';
            entity.decisionBranch = 0;
            entity.change = 'unchanged';
            return;
        }

        // 核心规则：本地已存在同名文件 -> 直接跳过，不覆盖
        if (local) {
            // 本地文件已存在
            if (remote && prevSync) {
                // 远端有，历史有 -> 检查是否有变化
                const remoteChanged = !this.entityEquals(remote, prevSync);
                const localChanged = !this.entityEquals(local, prevSync);

                if (remoteChanged && localChanged) {
                    // Branch 24: 双方都修改了（冲突）
                    entity.change = 'both_modified';
                    entity.decisionBranch = 24;
                    entity.decision = this.resolveConflict(entity);
                } else if (remoteChanged) {
                    // Branch 9: 远端修改，本地未变
                    // 但由于"本地已有不覆盖"原则，仍然跳过
                    entity.decision = 'skip';
                    entity.decisionBranch = 9;
                    entity.change = 'remote_modified';
                } else if (localChanged) {
                    // Branch 15: 本地修改，远端未变
                    entity.decision = 'skip';
                    entity.decisionBranch = 15;
                    entity.change = 'local_modified';
                } else {
                    // 无变化
                    entity.decision = 'skip';
                    entity.decisionBranch = 0;
                    entity.change = 'unchanged';
                }
            } else if (remote && !prevSync) {
                // Branch 3.1: 远端新建，但本地已有同名文件
                entity.decision = 'skip';
                entity.decisionBranch = 3.1;
                entity.change = 'local_exists';
            } else {
                // 本地有，远端无（或其他情况）
                entity.decision = 'skip';
                entity.decisionBranch = 0;
                entity.change = 'unchanged';
            }
            return;
        }

        // 本地不存在的情况
        if (remote) {
            if (!prevSync) {
                // Branch 3: 远端新建，本地无，历史无
                entity.decision = 'pull';
                entity.decisionBranch = 3;
                entity.change = 'remote_created';
            } else {
                // 远端有，历史有，本地无
                const remoteChanged = !this.entityEquals(remote, prevSync);
                if (remoteChanged) {
                    // 远端修改了，本地没有（可能被删除了）
                    // 按照"仅拉取"模式，重新下载
                    entity.decision = 'pull';
                    entity.decisionBranch = 9;
                    entity.change = 'remote_modified';
                } else {
                    // 远端未变，本地没有（可能是本地删除了）
                    // 重新下载
                    entity.decision = 'pull';
                    entity.decisionBranch = 3;
                    entity.change = 'remote_created';
                }
            }
            return;
        }

        // 远端不存在
        if (!remote && prevSync) {
            // Branch 33: 远端删除（历史有，现在没有）
            // 按照"仅拉取"模式，不删除本地
            entity.decision = 'skip';
            entity.decisionBranch = 33;
            entity.change = 'remote_deleted';
            return;
        }

        // 其他情况：无变化
        entity.decision = 'skip';
        entity.decisionBranch = 0;
        entity.change = 'unchanged';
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
     * 获取决策统计
     */
    private getDecisionStats(entities: MixedEntity[]): { pull: number; skip: number; conflict: number } {
        let pull = 0;
        let skip = 0;
        let conflict = 0;

        for (const entity of entities) {
            switch (entity.decision) {
                case 'pull':
                    pull++;
                    break;
                case 'skip':
                    skip++;
                    break;
                case 'conflict_keep_remote':
                case 'conflict_keep_local':
                    conflict++;
                    break;
            }
        }

        return { pull, skip, conflict };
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

