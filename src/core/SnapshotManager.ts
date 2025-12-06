/**
 * 快照管理器
 * 负责同步快照的加载、保存和构建
 * 
 * 注意：使用 Vault Adapter API 直接操作文件系统，
 * 因为 Vault API 无法访问 .obsidian 目录
 */

import { Vault } from 'obsidian';
import { Entity, SyncSnapshot, SNAPSHOT_VERSION } from './types';

/** 快照文件路径（相对于 vault 根目录） */
const SNAPSHOT_PATH = '.obsidian/plugins/mpclipper-sync/snapshot.json';

export class SnapshotManager {
    private vault: Vault;

    constructor(vault: Vault) {
        this.vault = vault;
    }

    /**
     * 加载上次同步快照
     * @returns 快照对象，如果不存在或加载失败则返回 null
     */
    async loadPrevSnapshot(): Promise<SyncSnapshot | null> {
        try {
            // 使用 adapter API 直接读取文件
            const exists = await this.vault.adapter.exists(SNAPSHOT_PATH);
            if (!exists) {
                console.log('[SnapshotManager] 快照文件不存在，将进行全量同步');
                return null;
            }

            const content = await this.vault.adapter.read(SNAPSHOT_PATH);
            const snapshot = JSON.parse(content) as SyncSnapshot;

            // 验证快照版本
            if (snapshot.version !== SNAPSHOT_VERSION) {
                console.warn(`[SnapshotManager] 快照版本不匹配（当前: ${SNAPSHOT_VERSION}, 文件: ${snapshot.version}），将进行全量同步`);
                return null;
            }

            console.log(`[SnapshotManager] 成功加载快照，包含 ${Object.keys(snapshot.entities).length} 个实体，时间: ${new Date(snapshot.timestamp).toLocaleString()}`);
            return snapshot;
        } catch (error) {
            console.warn('[SnapshotManager] 加载快照失败:', error);
            return null;
        }
    }

    /**
     * 保存同步快照
     * @param snapshot 要保存的快照对象
     */
    async saveSnapshot(snapshot: SyncSnapshot): Promise<void> {
        try {
            // 确保目录存在
            await this.ensureSnapshotFolder();

            const content = JSON.stringify(snapshot, null, 2);
            
            // 使用 adapter API 直接写入文件
            await this.vault.adapter.write(SNAPSHOT_PATH, content);

            console.log(`[SnapshotManager] 快照已保存，包含 ${Object.keys(snapshot.entities).length} 个实体`);
        } catch (error) {
            console.error('[SnapshotManager] 保存快照失败:', error);
            throw error;
        }
    }

    /**
     * 从远端实体列表构建快照
     * @param entities 远端实体列表
     * @returns 新的快照对象
     */
    buildSnapshotFromEntities(entities: Entity[]): SyncSnapshot {
        const snapshot: SyncSnapshot = {
            version: SNAPSHOT_VERSION,
            timestamp: Date.now(),
            entities: {}
        };

        for (const entity of entities) {
            snapshot.entities[entity.key] = entity;
        }

        return snapshot;
    }

    /**
     * 清除快照
     * 用于重置同步状态
     */
    async clearSnapshot(): Promise<void> {
        try {
            const exists = await this.vault.adapter.exists(SNAPSHOT_PATH);
            if (exists) {
                await this.vault.adapter.remove(SNAPSHOT_PATH);
                console.log('[SnapshotManager] 快照已清除');
            }
        } catch (error) {
            console.warn('[SnapshotManager] 清除快照失败:', error);
        }
    }

    /**
     * 获取快照信息（用于 UI 显示）
     * @returns 快照信息或 null
     */
    async getSnapshotInfo(): Promise<{ timestamp: number; entityCount: number } | null> {
        const snapshot = await this.loadPrevSnapshot();
        if (!snapshot) {
            return null;
        }

        return {
            timestamp: snapshot.timestamp,
            entityCount: Object.keys(snapshot.entities).length
        };
    }

    /**
     * 确保快照目录存在
     */
    private async ensureSnapshotFolder(): Promise<void> {
        const folderPath = SNAPSHOT_PATH.substring(0, SNAPSHOT_PATH.lastIndexOf('/'));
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
    }
}

