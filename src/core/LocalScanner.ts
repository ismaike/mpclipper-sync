/**
 * 本地文件扫描器
 * 负责扫描本地同步文件夹中的文件，获取元数据
 */

import { Vault, TFile, TFolder } from 'obsidian';
import { Entity } from './types';

export class LocalScanner {
    private vault: Vault;

    constructor(vault: Vault) {
        this.vault = vault;
    }

    /**
     * 扫描本地同步文件夹中的所有 Markdown 文件
     * @param syncFolder 同步文件夹路径
     * @returns 本地实体列表
     */
    async scanLocalFiles(syncFolder: string): Promise<Entity[]> {
        const entities: Entity[] = [];

        if (!syncFolder) {
            console.log('[LocalScanner] 未设置同步文件夹，跳过本地扫描');
            return entities;
        }

        // 规范化路径
        const normalizedFolder = syncFolder.replace(/\/$/, '');

        // 检查文件夹是否存在
        const folder = this.vault.getAbstractFileByPath(normalizedFolder);
        if (!(folder instanceof TFolder)) {
            console.log(`[LocalScanner] 同步文件夹不存在: ${normalizedFolder}`);
            return entities;
        }

        // 获取所有文件
        const allFiles = this.vault.getFiles();
        
        // 筛选同步文件夹下的 Markdown 文件
        for (const file of allFiles) {
            // 检查是否在同步文件夹下
            if (!file.path.startsWith(normalizedFolder + '/') && file.path !== normalizedFolder) {
                continue;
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
                if (relativePath.startsWith(normalizedFolder + '/')) {
                    relativePath = relativePath.substring(normalizedFolder.length + 1);
                }

                entities.push({
                    key: relativePath,
                    keyRaw: file.path,
                    mtime: Math.floor(stat.mtime / 1000), // 转换为秒级时间戳
                    size: stat.size,
                    isFolder: false
                });
            } catch (error) {
                console.warn(`[LocalScanner] 获取文件元数据失败: ${file.path}`, error);
            }
        }

        // 扫描目录（用于确保目录结构）
        const scannedFolders = new Set<string>();
        for (const entity of entities) {
            const parts = entity.key.split('/');
            let currentPath = '';
            for (let i = 0; i < parts.length - 1; i++) {
                currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
                if (!scannedFolders.has(currentPath)) {
                    scannedFolders.add(currentPath);
                    entities.push({
                        key: currentPath,
                        keyRaw: `${normalizedFolder}/${currentPath}`,
                        mtime: 0, // 目录的 mtime 不重要
                        size: 0,
                        isFolder: true
                    });
                }
            }
        }

        console.log(`[LocalScanner] 扫描完成，找到 ${entities.filter(e => !e.isFolder).length} 个文件，${scannedFolders.size} 个目录`);
        return entities;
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

