/**
 * 同步历史记录管理器
 * 将最近 50 次同步记录持久化到 .obsidian/plugins/mpclipper-sync/sync-history.json
 * 支持 stat 校验的内存缓存，清理历史不影响 snapshot.json 与本地笔记
 */

import { Vault } from 'obsidian';
import { SyncHistoryRecord } from './types';
import { logger } from '../Logger';

const HISTORY_RELATIVE_PATH = 'plugins/mpclipper-sync/sync-history.json';
const MAX_HISTORY_RECORDS = 50;
const HISTORY_VERSION = 1;

interface SyncHistoryFile {
    version: number;
    records: SyncHistoryRecord[];
}

export class SyncHistoryManager {
    private vault: Vault;
    private cachedRecords: SyncHistoryRecord[] | null = null;
    private cachedStat: { mtime: number; size: number } | null = null;
    private folderEnsured = false;

    constructor(vault: Vault) {
        this.vault = vault;
    }

    private getHistoryPath(): string {
        const configDir = (this.vault.configDir || '.obsidian').replace(/\/+$/, '');
        return `${configDir}/${HISTORY_RELATIVE_PATH}`;
    }

    async loadHistory(): Promise<SyncHistoryRecord[]> {
        try {
            const historyPath = this.getHistoryPath();
            const stat = await this.vault.adapter.stat(historyPath);
            if (!stat) {
                this.cachedRecords = [];
                this.cachedStat = null;
                return [];
            }

            if (
                this.cachedRecords &&
                this.cachedStat &&
                this.cachedStat.mtime === stat.mtime &&
                this.cachedStat.size === stat.size
            ) {
                return this.cachedRecords;
            }

            const raw = await this.vault.adapter.read(historyPath);
            const parsed = JSON.parse(raw) as SyncHistoryFile;
            if (!parsed || parsed.version !== HISTORY_VERSION || !Array.isArray(parsed.records)) {
                this.cachedRecords = [];
                this.cachedStat = null;
                return [];
            }

            this.cachedRecords = parsed.records;
            this.cachedStat = { mtime: stat.mtime, size: stat.size };
            return this.cachedRecords;
        } catch (error) {
            logger.warn('SyncHistoryManager', '加载同步历史失败:', error);
            this.cachedRecords = [];
            this.cachedStat = null;
            return [];
        }
    }

    async appendRecord(record: SyncHistoryRecord): Promise<SyncHistoryRecord[]> {
        const existing = await this.loadHistory();
        const nextRecords = [record, ...existing].slice(0, MAX_HISTORY_RECORDS);
        await this.saveHistory(nextRecords);
        return nextRecords;
    }

    async clearHistory(): Promise<void> {
        this.cachedRecords = [];
        this.cachedStat = null;
        this.folderEnsured = false;
        try {
            const historyPath = this.getHistoryPath();
            const exists = await this.vault.adapter.exists(historyPath);
            if (exists) {
                await this.vault.adapter.remove(historyPath);
            }
        } catch (error) {
            logger.warn('SyncHistoryManager', '清空同步历史失败:', error);
        }
    }

    private async saveHistory(records: SyncHistoryRecord[]): Promise<void> {
        try {
            await this.ensureHistoryFolder();
            const payload: SyncHistoryFile = {
                version: HISTORY_VERSION,
                records
            };
            const historyPath = this.getHistoryPath();
            await this.vault.adapter.write(historyPath, JSON.stringify(payload));
            this.cachedRecords = records;
            const stat = await this.vault.adapter.stat(historyPath).catch(() => null);
            this.cachedStat = stat ? { mtime: stat.mtime, size: stat.size } : null;
        } catch (error) {
            this.cachedRecords = null;
            this.cachedStat = null;
            this.folderEnsured = false;
            logger.error('SyncHistoryManager', '保存同步历史失败:', error);
        }
    }

    private async ensureHistoryFolder(): Promise<void> {
        if (this.folderEnsured) {
            return;
        }
        const historyPath = this.getHistoryPath();
        const folderPath = historyPath.substring(0, historyPath.lastIndexOf('/'));
        const exists = await this.vault.adapter.exists(folderPath);
        if (!exists) {
            try {
                await this.vault.adapter.mkdir(folderPath);
            } catch (error) {
                const msg = (error as Error).message?.toLowerCase() || '';
                if (!msg.includes('already exists') && !msg.includes('folder exists') && !msg.includes('eexist')) {
                    throw error;
                }
            }
        }
        this.folderEnsured = true;
    }
}
