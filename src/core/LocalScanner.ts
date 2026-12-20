/**
 * 本地文件扫描器
 * 负责扫描本地同步文件夹中的文件，获取元数据
 */

import { Vault, TFile, TFolder } from 'obsidian';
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
        const debugEnabled = logger.isDebugEnabled();

        if (debugEnabled) {
            logger.debug('LocalScanner', '开始扫描本地文件', {
                syncFolder: syncFolder || '(root)',
                groupByDate
            });
        }

        const normalizedFolder = syncFolder ? syncFolder.replace(/\/$/, '') : '';
        const targetFiles: TFile[] = [];

        if (normalizedFolder) {
            const folder = this.vault.getAbstractFileByPath(normalizedFolder);
            if (!(folder instanceof TFolder)) {
                if (debugEnabled) {
                    logger.debug('LocalScanner', `同步文件夹不存在: ${normalizedFolder}`);
                }
                return [];
            }

            // 直接遍历 syncFolder 子树，避免扫描整个 Vault 中无关目录和附件
            if (Array.isArray(folder.children)) {
                const stack: TFolder[] = [folder];
                while (stack.length > 0) {
                    const current = stack.pop()!;
                    const children = current.children;
                    for (let i = 0; i < children.length; i++) {
                        const child = children[i];
                        if (child instanceof TFile) {
                            if (child.path.endsWith('.md')) {
                                targetFiles.push(child);
                            }
                        } else if (child instanceof TFolder) {
                            stack.push(child);
                        }
                    }
                }
            } else {
                const prefix = normalizedFolder + '/';
                const mdFiles = this.vault.getMarkdownFiles();
                for (let i = 0; i < mdFiles.length; i++) {
                    const file = mdFiles[i];
                    if (file.path.startsWith(prefix) && file.path.endsWith('.md')) {
                        targetFiles.push(file);
                    }
                }
            }
        } else {
            // 仅获取 Markdown 文件，跳过图片/PDF 等非文档文件
            const mdFiles = this.vault.getMarkdownFiles();
            for (let i = 0; i < mdFiles.length; i++) {
                const file = mdFiles[i];
                if (!file.path.startsWith('.') && file.path.endsWith('.md')) {
                    targetFiles.push(file);
                }
            }
        }

        const entityMap = new Map<string, Entity>();
        const folderPrefix = normalizedFolder ? normalizedFolder + '/' : '';
        const folderPrefixLen = folderPrefix.length;

        for (let i = 0; i < targetFiles.length; i++) {
            const file = targetFiles[i];
            try {
                // 优先直接读取 Obsidian 内存缓存的 file.stat，避免逐文件磁盘/移动端桥接 I/O
                const stat = file.stat ?? (await this.vault.adapter.stat(file.path));
                if (!stat) {
                    continue;
                }

                const relativePath = folderPrefixLen > 0 && file.path.startsWith(folderPrefix)
                    ? file.path.slice(folderPrefixLen)
                    : file.path;

                let key = relativePath;
                if (!groupByDate) {
                    const lastSlash = relativePath.lastIndexOf('/');
                    key = lastSlash >= 0 ? relativePath.slice(lastSlash + 1) : relativePath;
                }

                if (!key) continue;

                const entity: Entity = {
                    key,
                    keyRaw: file.path,
                    mtime: Math.floor(stat.mtime / 1000),
                    size: stat.size,
                    isFolder: false
                };

                const existing = entityMap.get(key);
                if (existing) {
                    if (entity.mtime > existing.mtime) {
                        if (debugEnabled) {
                            logger.debug('LocalScanner', '重复key保留较新版本', {
                                key,
                                oldPath: existing.keyRaw,
                                newPath: entity.keyRaw,
                                oldMtime: existing.mtime,
                                newMtime: entity.mtime
                            });
                        }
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
        const mdCount = fileEntities.length;

        if (groupByDate) {
            const scannedFolders = new Set<string>();
            for (let i = 0; i < mdCount; i++) {
                const key = fileEntities[i].key;
                let slashIdx = key.indexOf('/');
                while (slashIdx !== -1) {
                    const currentPath = key.slice(0, slashIdx);
                    if (!scannedFolders.has(currentPath)) {
                        scannedFolders.add(currentPath);
                        fileEntities.push({
                            key: currentPath,
                            keyRaw: normalizedFolder ? `${normalizedFolder}/${currentPath}` : currentPath,
                            mtime: 0,
                            size: 0,
                            isFolder: true
                        });
                    }
                    slashIdx = key.indexOf('/', slashIdx + 1);
                }
            }
        }

        if (debugEnabled) {
            logger.debug('LocalScanner', '本地文件扫描完成', {
                mdFiles: mdCount,
                folders: fileEntities.length - mdCount,
                sampleKeys: fileEntities.slice(0, 5).map(e => e.key)
            });
        }

        return fileEntities;
    }
}

