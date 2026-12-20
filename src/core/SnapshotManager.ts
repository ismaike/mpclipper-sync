/**
 * 快照管理器
 * 负责同步快照的加载、保存和构建
 * 
 * 注意：使用 Vault Adapter API 直接操作文件系统，
 * 因为 Vault API 无法访问 .obsidian 目录
 */

import { Vault } from 'obsidian';
import { Entity, SyncSnapshot, SNAPSHOT_VERSION } from './types';
import { logger } from '../Logger';

/** 插件目录内快照相对路径 */
const SNAPSHOT_RELATIVE_PATH = 'plugins/mpclipper-sync/snapshot.json';

export class SnapshotManager {
    private vault: Vault;
    private cachedSnapshot: SyncSnapshot | null = null;
    private cachedStat: { mtime: number; size: number } | null = null;
    private folderEnsured = false;

    constructor(vault: Vault) {
        this.vault = vault;
    }

    private getSnapshotPath(): string {
        const configDir = (this.vault.configDir || '.obsidian').replace(/\/+$/, '');
        return `${configDir}/${SNAPSHOT_RELATIVE_PATH}`;
    }

    /**
     * 加载上次同步快照（通过文件 mtime + size 校验内存缓存，未变更时跳过磁盘读取和 JSON 解析）
     * @returns 快照对象，如果不存在或加载失败则返回 null
     */
    async loadPrevSnapshot(): Promise<SyncSnapshot | null> {
        try {
            const snapshotPath = this.getSnapshotPath();
            const stat = await this.vault.adapter.stat(snapshotPath);
            if (!stat) {
                this.cachedSnapshot = null;
                this.cachedStat = null;
                logger.debug('SnapshotManager', '快照文件不存在，将进行全量同步');
                return null;
            }

            if (
                this.cachedSnapshot &&
                this.cachedStat &&
                this.cachedStat.mtime === stat.mtime &&
                this.cachedStat.size === stat.size
            ) {
                logger.debug('SnapshotManager', '命中内存快照缓存，跳过磁盘读取');
                return this.cachedSnapshot;
            }

            const content = await this.vault.adapter.read(snapshotPath);
            const snapshot = JSON.parse(content) as SyncSnapshot;

            if (snapshot.version !== SNAPSHOT_VERSION) {
                this.cachedSnapshot = null;
                this.cachedStat = null;
                logger.debug('SnapshotManager', '快照版本不匹配', {
                    expected: SNAPSHOT_VERSION,
                    actual: snapshot.version
                });
                logger.warn('SnapshotManager', `快照版本不匹配（当前: ${SNAPSHOT_VERSION}, 文件: ${snapshot.version}），将进行全量同步`);
                return null;
            }

            this.cachedSnapshot = snapshot;
            this.cachedStat = { mtime: stat.mtime, size: stat.size };

            if (logger.isDebugEnabled()) {
                const entityCount = Object.keys(snapshot.entities).length;
                logger.debug('SnapshotManager', '快照加载成功', {
                    version: snapshot.version,
                    timestamp: snapshot.timestamp,
                    timestampReadable: new Date(snapshot.timestamp).toISOString(),
                    entityCount,
                    failedCount: snapshot.failedKeys?.length ?? 0
                });
            }

            return snapshot;
        } catch (error) {
            this.cachedSnapshot = null;
            this.cachedStat = null;
            logger.warn('SnapshotManager', '加载快照失败:', error);
            return null;
        }
    }

    /**
     * 保存同步快照（采用紧凑 JSON 减少体积与序列化/磁盘 I/O 开销）
     * @param snapshot 要保存的快照对象
     */
    async saveSnapshot(snapshot: SyncSnapshot): Promise<void> {
        try {
            // 确保目录存在
            await this.ensureSnapshotFolder();

            const snapshotPath = this.getSnapshotPath();
            const content = JSON.stringify(snapshot);
            
            // 使用 adapter API 直接写入文件
            await this.vault.adapter.write(snapshotPath, content);

            // 更新内存缓存及其 stat 校验指纹
            this.cachedSnapshot = snapshot;
            const stat = await this.vault.adapter.stat(snapshotPath).catch(() => null);
            this.cachedStat = stat ? { mtime: stat.mtime, size: stat.size } : null;
        } catch (error) {
            this.cachedSnapshot = null;
            this.cachedStat = null;
            this.folderEnsured = false;
            logger.error('SnapshotManager', '保存快照失败:', error);
            throw error;
        }
    }

    buildSnapshotFromEntities(entities: Entity[], timestamp = Date.now(), failedKeys?: string[]): SyncSnapshot {
        const snapshot: SyncSnapshot = {
            version: SNAPSHOT_VERSION,
            timestamp,
            entities: {}
        };

        for (let i = 0; i < entities.length; i++) {
            const entity = entities[i];
            snapshot.entities[entity.key] = entity;
        }

        if (failedKeys && failedKeys.length > 0) {
            snapshot.failedKeys = Array.from(new Set(failedKeys));
        }

        return snapshot;
    }

    /**
     * 判断新快照内容（entities 与 failedKeys）是否与上次快照完全一致
     * 用于无变更同步时跳过多余的磁盘覆写
     */
    isSnapshotUnchanged(
        prevSnapshot: SyncSnapshot | null,
        nextEntities: Entity[],
        nextFailedKeys?: string[]
    ): boolean {
        if (!prevSnapshot) {
            return false;
        }
        if ((prevSnapshot.failedKeys?.length ?? 0) > 0 || (nextFailedKeys?.length ?? 0) > 0) {
            return false;
        }

        const prevEntities = prevSnapshot.entities;
        let prevCount = 0;
        for (const key in prevEntities) {
            if (Object.prototype.hasOwnProperty.call(prevEntities, key)) {
                prevCount++;
            }
        }
        if (prevCount !== nextEntities.length) {
            return false;
        }

        for (let i = 0; i < nextEntities.length; i++) {
            const next = nextEntities[i];
            const prev = prevEntities[next.key];
            if (
                !prev ||
                prev.keyRaw !== next.keyRaw ||
                prev.mtime !== next.mtime ||
                prev.size !== next.size ||
                prev.etag !== next.etag
            ) {
                return false;
            }
        }

        return true;
    }

    /**
     * 清除快照
     * 用于重置同步状态
     */
    async clearSnapshot(): Promise<void> {
        this.cachedSnapshot = null;
        this.cachedStat = null;
        this.folderEnsured = false;
        try {
            const snapshotPath = this.getSnapshotPath();
            const exists = await this.vault.adapter.exists(snapshotPath);
            if (exists) {
                await this.vault.adapter.remove(snapshotPath);
                // 快照清除成功
            }
        } catch (error) {
            logger.warn('SnapshotManager', '清除快照失败:', error);
        }
    }

    /**
     * 获取快照信息（用于 UI 显示）
     * @returns 快照信息或 null
     */
    async getSnapshotInfo(): Promise<{ timestamp: number; entityCount: number; failedCount: number } | null> {
        const snapshot = await this.loadPrevSnapshot();
        if (!snapshot) {
            return null;
        }

        return {
            timestamp: snapshot.timestamp,
            entityCount: Object.keys(snapshot.entities).length,
            failedCount: snapshot.failedKeys?.length ?? 0
        };
    }

    /**
     * 确保快照目录存在
     */
    private async ensureSnapshotFolder(): Promise<void> {
        if (this.folderEnsured) {
            return;
        }
        const snapshotPath = this.getSnapshotPath();
        const folderPath = snapshotPath.substring(0, snapshotPath.lastIndexOf('/'));
        const exists = await this.vault.adapter.exists(folderPath);

        if (!exists) {
            try {
                await this.vault.adapter.mkdir(folderPath);
            } catch (error) {
                // 如果目录已存在，忽略错误
                const errorMessage = (error as Error).message?.toLowerCase() || '';
                if (!errorMessage.includes('already exists') && !errorMessage.includes('folder exists') && !errorMessage.includes('eexist')) {
                    throw error;
                }
            }
        }
        this.folderEnsured = true;
    }
}

