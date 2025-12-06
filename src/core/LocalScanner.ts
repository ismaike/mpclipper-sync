/**
 * 本地文件扫描器
 * 负责扫描本地同步文件夹中的文件，获取元数据
 */

import { Vault, TFile, TFolder } from 'obsidian';
import { Entity } from './types';

/**
 * 本地扫描选项
 */
export interface LocalScanOptions {
    /** 是否按日期分组（影响 key 的计算方式） */
    groupByDate: boolean;
}

export class LocalScanner {
    private vault: Vault;

    constructor(vault: Vault) {
        this.vault = vault;
    }

    /**
     * 扫描本地同步文件夹中的所有 Markdown 文件
     * @param syncFolder 同步文件夹路径
     * @param options 扫描选项
     * @returns 本地实体列表
     */
    async scanLocalFiles(syncFolder: string, options?: LocalScanOptions): Promise<Entity[]> {
        const groupByDate = options?.groupByDate ?? true;

        // 规范化路径（空字符串表示 vault 根目录）
        const normalizedFolder = syncFolder ? syncFolder.replace(/\/$/, '') : '';

        // 如果指定了同步文件夹，检查是否存在
        if (normalizedFolder) {
            const folder = this.vault.getAbstractFileByPath(normalizedFolder);
            if (!(folder instanceof TFolder)) {
                console.log(`[LocalScanner] 同步文件夹不存在: ${normalizedFolder}`);
                return [];
            }
        }

        // 获取所有文件
        const allFiles = this.vault.getFiles();
        
        // 用于去重同名文件（当 groupByDate=false 时）
        const entityMap = new Map<string, Entity>();
        
        // 筛选 Markdown 文件
        for (const file of allFiles) {
            // 如果指定了同步文件夹，检查文件是否在该文件夹下
            if (normalizedFolder) {
                if (!file.path.startsWith(normalizedFolder + '/')) {
                    continue;
                }
            } else {
                // 没有指定同步文件夹时，跳过 .obsidian 等隐藏目录
                if (file.path.startsWith('.')) {
                    continue;
                }
            }

            // 只处理 Markdown 文件
            if (!file.path.endsWith('.md')) {
                continue;
            }

            try {
                // 获取文件元数据
                const stat = await this.vault.adapter.stat(file.path);
                if (!stat) {
                    continue;
                }

                // 计算相对路径（去除同步文件夹前缀）
                let relativePath = file.path;
                if (normalizedFolder && relativePath.startsWith(normalizedFolder + '/')) {
                    relativePath = relativePath.substring(normalizedFolder.length + 1);
                }

                // 计算 key（用于匹配远端文件）
                let key = relativePath;
                if (!groupByDate) {
                    // 如果不按日期分组，key 只保留文件名
                    const pathSegments = relativePath.split('/');
                    key = pathSegments.pop() || '';
                }

                if (!key) continue;

                const entity: Entity = {
                    key: key,
                    keyRaw: file.path,
                    mtime: Math.floor(stat.mtime / 1000), // 转换为秒级时间戳
                    size: stat.size,
                    isFolder: false
                };

                // 处理重复文件名（当 groupByDate=false 时可能出现）
                const existing = entityMap.get(key);
                if (existing) {
                    // 保留修改时间最新的版本
                    if (entity.mtime > existing.mtime) {
                        entityMap.set(key, entity);
                    }
                } else {
                    entityMap.set(key, entity);
                }
            } catch (error) {
                console.warn(`[LocalScanner] 获取文件元数据失败: ${file.path}`, error);
            }
        }

        // 转换为数组
        const fileEntities = Array.from(entityMap.values());

        // 扫描目录（仅当 groupByDate=true 时才需要）
        if (groupByDate) {
            const scannedFolders = new Set<string>();
            for (const entity of fileEntities) {
                const parts = entity.key.split('/');
                let currentPath = '';
                for (let i = 0; i < parts.length - 1; i++) {
                    currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
                    if (!scannedFolders.has(currentPath)) {
                        scannedFolders.add(currentPath);
                        fileEntities.push({
                            key: currentPath,
                            keyRaw: `${normalizedFolder}/${currentPath}`,
                            mtime: 0, // 目录的 mtime 不重要
                            size: 0,
                            isFolder: true
                        });
                    }
                }
            }
        }
        // 扫描完成，不打印详细日志

        return fileEntities;
    }

    /**
     * 检查本地文件是否存在
     * @param syncFolder 同步文件夹路径
     * @param relativePath 相对路径
     * @returns 是否存在
     */
    async fileExists(syncFolder: string, relativePath: string): Promise<boolean> {
        const fullPath = syncFolder ? `${syncFolder}/${relativePath}` : relativePath;
        const file = this.vault.getAbstractFileByPath(fullPath);
        return file instanceof TFile;
    }

    /**
     * 获取本地文件的修改时间
     * @param syncFolder 同步文件夹路径
     * @param relativePath 相对路径
     * @returns 修改时间（秒级时间戳），如果文件不存在返回 null
     */
    async getFileMtime(syncFolder: string, relativePath: string): Promise<number | null> {
        const fullPath = syncFolder ? `${syncFolder}/${relativePath}` : relativePath;
        try {
            const stat = await this.vault.adapter.stat(fullPath);
            if (stat) {
                return Math.floor(stat.mtime / 1000);
            }
        } catch {
            // 文件不存在
        }
        return null;
    }
}

