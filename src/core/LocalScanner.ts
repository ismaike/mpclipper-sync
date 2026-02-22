/**
 * 本地文件扫描器
 * 负责扫描本地同步文件夹中的文件，获取元数据
 */

import { Vault, TFolder } from 'obsidian';
import { Entity } from './types';
import { logger } from '../Logger';

/**
 * 本地扫描选项
 */
interface LocalScanOptions {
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

        logger.debug('LocalScanner', '开始扫描本地文件', {
            syncFolder: syncFolder || '(root)',
            groupByDate
        });

        const normalizedFolder = syncFolder ? syncFolder.replace(/\/$/, '') : '';

        if (normalizedFolder) {
            const folder = this.vault.getAbstractFileByPath(normalizedFolder);
            if (!(folder instanceof TFolder)) {
                logger.debug('LocalScanner', `同步文件夹不存在: ${normalizedFolder}`);
                return [];
            }
        }

        const allFiles = this.vault.getFiles();
        const entityMap = new Map<string, Entity>();
        let skippedNonMd = 0;
        let skippedOutsideFolder = 0;
        
        for (const file of allFiles) {
            if (normalizedFolder) {
                if (!file.path.startsWith(normalizedFolder + '/')) {
                    skippedOutsideFolder++;
                    continue;
                }
            } else {
                if (file.path.startsWith('.')) {
                    continue;
                }
            }

            if (!file.path.endsWith('.md')) {
                skippedNonMd++;
                continue;
            }

            try {
                const stat = await this.vault.adapter.stat(file.path);
                if (!stat) {
                    continue;
                }

                let relativePath = file.path;
                if (normalizedFolder && relativePath.startsWith(normalizedFolder + '/')) {
                    relativePath = relativePath.substring(normalizedFolder.length + 1);
                }

                let key = relativePath;
                if (!groupByDate) {
                    const pathSegments = relativePath.split('/');
                    key = pathSegments.pop() || '';
                }

                if (!key) continue;

                const entity: Entity = {
                    key: key,
                    keyRaw: file.path,
                    mtime: Math.floor(stat.mtime / 1000),
                    size: stat.size,
                    isFolder: false
                };

                const existing = entityMap.get(key);
                if (existing) {
                    if (entity.mtime > existing.mtime) {
                        logger.debug('LocalScanner', '重复key保留较新版本', {
                            key,
                            oldPath: existing.keyRaw,
                            newPath: entity.keyRaw,
                            oldMtime: existing.mtime,
                            newMtime: entity.mtime
                        });
                        entityMap.set(key, entity);
                    }
                } else {
                    entityMap.set(key, entity);
                }
            } catch (error) {
                logger.warn('LocalScanner', `获取文件元数据失败: ${file.path}`, error);
            }
        }

        const fileEntities = Array.from(entityMap.values());

        if (groupByDate) {
            const scannedFolders = new Set<string>();
            const folderEntities: Entity[] = [];
            for (const entity of fileEntities) {
                const parts = entity.key.split('/');
                let currentPath = '';
                for (let i = 0; i < parts.length - 1; i++) {
                    currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
                    if (!scannedFolders.has(currentPath)) {
                        scannedFolders.add(currentPath);
                        folderEntities.push({
                            key: currentPath,
                            keyRaw: normalizedFolder ? `${normalizedFolder}/${currentPath}` : currentPath,
                            mtime: 0,
                            size: 0,
                            isFolder: true
                        });
                    }
                }
            }
            fileEntities.push(...folderEntities);
        }

        logger.debug('LocalScanner', '本地文件扫描完成', {
            totalFiles: allFiles.length,
            mdFiles: fileEntities.filter(e => !e.isFolder).length,
            folders: fileEntities.filter(e => e.isFolder).length,
            skippedOutsideFolder,
            skippedNonMd,
            sampleKeys: fileEntities.slice(0, 5).map(e => e.key)
        });

        return fileEntities;
    }
}

