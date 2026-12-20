/**
 * MpClipper 同步中心视图（自定义 Obsidian 主工作区页面）
 * 点击左侧栏同步图标打开，聚合实时同步进度、4 阶段耗时、历史同步记录与收集箱文件浏览器
 */

import { ItemView, Notice, TFile, WorkspaceLeaf } from 'obsidian';
import DocumentSyncerPlugin from '../../main';
import { SyncProgress } from '../core/SyncEngine';
import { SyncHistoryRecord, SyncStageTimings, SyncTrigger } from '../core/types';
import { StorageType } from '../types';
import { ConfirmClearHistoryModal } from './ConfirmClearHistoryModal';

export const VIEW_TYPE_SYNC_CENTER = 'mpclipper-sync-center';

type HistoryFilter = 'all' | 'added' | 'failed';
type FileTab = 'downloaded' | 'failed' | 'inbox';

interface InboxFileEntry {
    name: string;
    path: string;
    size: number;
    mtime: number;
}

const PROVIDER_NAMES: Record<StorageType, string> = {
    s3: 'AWS S3 / 兼容',
    aliyun: '阿里云 OSS',
    tencent: '腾讯云 COS',
    minio: 'MinIO'
};

const TRIGGER_LABELS: Record<SyncTrigger, string> = {
    manual: '手动',
    auto: '自动',
    retry: '重试'
};

export class SyncCenterView extends ItemView {
    private plugin: DocumentSyncerPlugin;

    private runs: SyncHistoryRecord[] = [];
    private inboxFiles: InboxFileEntry[] = [];
    private snapshotInfo: { timestamp: number; entityCount: number; failedCount: number } | null = null;

    private selectedRunId: string | null = null;
    private historyFilter: HistoryFilter = 'all';
    private fileTab: FileTab = 'downloaded';
    private searchQuery = '';

    private unsubProgress: (() => void) | null = null;
    private unsubHistory: (() => void) | null = null;
    private vaultRefreshTimer: ReturnType<typeof setTimeout> | null = null;

    // 关键 DOM 引用
    private topDotEl!: HTMLElement;
    private topConnTextEl!: HTMLElement;
    private topAutoSyncTextEl!: HTMLElement;
    private btnSyncEl!: HTMLButtonElement;
    private btnAbortEl!: HTMLButtonElement;
    private btnRetryFailedEl!: HTMLButtonElement;

    private stepEls: HTMLElement[] = [];
    private stepTimeEls: HTMLElement[] = [];
    private liveProgressAreaEl!: HTMLElement;
    private liveProgressFileEl!: HTMLElement;
    private liveProgressNumsEl!: HTMLElement;
    private liveProgressBarEl!: HTMLProgressElement;
    private overviewStripEl!: HTMLElement;

    private ovInboxEl!: HTMLElement;
    private ovSnapshotEl!: HTMLElement;
    private ovBytesEl!: HTMLElement;
    private ovFailedEl!: HTMLElement;

    private historyFilterBtns: HTMLButtonElement[] = [];
    private historyListEl!: HTMLUListElement;

    private detailTitleEl!: HTMLElement;
    private detailKpisEl!: HTMLElement;
    private fileTabBtns = new Map<FileTab, HTMLButtonElement>();
    private searchInputEl!: HTMLInputElement;
    private filesTableEl!: HTMLTableElement;
    private filesTbodyEl!: HTMLTableSectionElement;
    private filesEmptyEl!: HTMLElement;
    private filesEmptyTextEl!: HTMLElement;
    private liveAnnouncerEl!: HTMLElement;

    private static readonly ICON_SYNC = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>';
    private static readonly ICON_DATABASE = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="9" x2="9" y2="21"/></svg>';
    private static readonly ICON_FOLDER = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
    private static readonly ICON_SETTINGS = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l-.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
    private static readonly ICON_SEARCH = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';

    constructor(leaf: WorkspaceLeaf, plugin: DocumentSyncerPlugin) {
        super(leaf);
        this.plugin = plugin;
    }

    getViewType(): string {
        return VIEW_TYPE_SYNC_CENTER;
    }

    getDisplayText(): string {
        return 'MpClipper 同步中心';
    }

    getIcon(): string {
        return 'sync';
    }

    async onOpen(): Promise<void> {
        const container = this.contentEl;
        container.empty();
        container.addClass('mpclipper-sync-center');

        this.buildLayout(container);

        // 订阅实时进度与历史记录更新
        this.unsubProgress = this.plugin.subscribeSyncProgress((progress, isSyncing) => {
            this.renderLiveProgress(progress, isSyncing);
            if (!isSyncing) {
                void this.refreshAllData();
            }
        });

        this.unsubHistory = this.plugin.subscribeHistory((records) => {
            this.runs = records;
            if (records.length > 0 && (!this.selectedRunId || !records.some((r) => r.id === this.selectedRunId))) {
                this.selectedRunId = records[0].id;
            }
            this.renderHistory();
            this.renderDetail();
            if (!this.plugin.isSyncingNow()) {
                this.renderIdlePipeline(this.getSelectedRun());
            }
        });

        // 监听 Vault 文件变动，实时更新“收集箱待整理”与每行本地状态
        const scheduleInboxRefresh = () => {
            if (this.vaultRefreshTimer !== null) {
                clearTimeout(this.vaultRefreshTimer);
            }
            this.vaultRefreshTimer = setTimeout(() => {
                this.vaultRefreshTimer = null;
                void this.refreshInboxAndSnapshot();
            }, 400);
        };
        this.registerEvent(this.app.vault.on('create', scheduleInboxRefresh));
        this.registerEvent(this.app.vault.on('delete', scheduleInboxRefresh));
        this.registerEvent(this.app.vault.on('rename', scheduleInboxRefresh));

        // 每 30 秒刷新一次自动同步倒计时与相对时间
        this.registerInterval(
            window.setInterval(() => {
                this.renderTopMeta();
            }, 30000)
        );

        await this.refreshAllData();
        this.renderLiveProgress(this.plugin.getSyncProgress(), this.plugin.isSyncingNow());
    }

    async onClose(): Promise<void> {
        if (this.unsubProgress) {
            this.unsubProgress();
            this.unsubProgress = null;
        }
        if (this.unsubHistory) {
            this.unsubHistory();
            this.unsubHistory = null;
        }
        if (this.vaultRefreshTimer !== null) {
            clearTimeout(this.vaultRefreshTimer);
            this.vaultRefreshTimer = null;
        }
        this.contentEl.empty();
    }

    // ================================================================
    // 布局构建
    // ================================================================
    private buildLayout(container: HTMLElement): void {
        const viewEl = container.createDiv({ cls: 'sc-view' });

        // 1. 顶部同步控制台与可观测流水线（使用 aria-labelledby 避免触发 Obsidian 的 aria-label 悬停气泡）
        const headerEl = viewEl.createEl('section', {
            cls: 'sc-header',
            attr: { 'aria-labelledby': 'sc-main-title' }
        });

        const headerRow = headerEl.createDiv({ cls: 'sc-header-row' });
        const titleWrap = headerRow.createDiv({ cls: 'sc-title-wrap' });
        titleWrap.createEl('h1', { text: 'MpClipper 同步中心', attr: { id: 'sc-main-title' } });

        const metaLine = titleWrap.createDiv({ cls: 'sc-meta-line' });
        const statusInline = metaLine.createSpan({ cls: 'sc-status-inline' });
        this.topDotEl = statusInline.createSpan({ cls: 'sc-dot', attr: { 'aria-hidden': 'true' } });
        this.topConnTextEl = statusInline.createSpan();
        this.topAutoSyncTextEl = metaLine.createSpan();

        const actionsEl = headerRow.createDiv({ cls: 'sc-actions' });
        this.btnSyncEl = actionsEl.createEl('button', {
            cls: 'sc-btn sc-btn-primary',
            attr: { type: 'button' }
        });
        this.btnSyncEl.innerHTML = `${SyncCenterView.ICON_SYNC}<span>立即同步</span>`;
        this.btnSyncEl.addEventListener('click', () => {
            if (!this.plugin.settings.s3BucketName?.trim() || !this.plugin.settings.s3Endpoint?.trim()) {
                new Notice('请先在插件设置中配置云存储桶名称与服务端点');
                this.plugin.openPluginSettings();
                return;
            }
            void this.plugin.syncDocuments('manual');
        });

        this.btnAbortEl = actionsEl.createEl('button', {
            cls: 'sc-btn',
            text: '中止',
            attr: { type: 'button' }
        });
        this.btnAbortEl.hidden = true;
        this.btnAbortEl.addEventListener('click', () => this.plugin.abortSync());

        this.btnRetryFailedEl = actionsEl.createEl('button', {
            cls: 'sc-btn sc-btn-warning',
            text: '重试失败项',
            attr: { type: 'button' }
        });
        this.btnRetryFailedEl.hidden = true;
        this.btnRetryFailedEl.addEventListener('click', () => {
            void this.plugin.syncDocuments('retry');
        });

        const createBaseBtn = actionsEl.createEl('button', {
            cls: 'sc-btn',
            attr: { type: 'button' }
        });
        createBaseBtn.innerHTML = `${SyncCenterView.ICON_DATABASE}<span>创建数据库</span>`;
        createBaseBtn.addEventListener('click', () => this.plugin.openCreateBaseModal());

        const openFolderBtn = actionsEl.createEl('button', {
            cls: 'sc-btn sc-btn-icon',
            attr: {
                type: 'button',
                title: '在文件列表中定位同步目录',
                'aria-label': '在文件列表中定位同步目录'
            }
        });
        openFolderBtn.innerHTML = SyncCenterView.ICON_FOLDER;
        openFolderBtn.addEventListener('click', () => this.plugin.revealSyncFolderInExplorer());

        const openSettingsBtn = actionsEl.createEl('button', {
            cls: 'sc-btn sc-btn-icon',
            attr: {
                type: 'button',
                title: '打开插件设置',
                'aria-label': '打开插件设置'
            }
        });
        openSettingsBtn.innerHTML = SyncCenterView.ICON_SETTINGS;
        openSettingsBtn.addEventListener('click', () => this.plugin.openPluginSettings());

        // 4 阶段流水线 + 进度条 / 概览统计卡
        const pipelinePanel = headerEl.createDiv({ cls: 'sc-pipeline-panel' });
        const stepsRow = pipelinePanel.createDiv({ cls: 'sc-steps' });

        const stepLabels = ['列举与扫描', '差异对比', '并发下载', '更新快照'];
        this.stepEls = [];
        this.stepTimeEls = [];
        for (let i = 0; i < stepLabels.length; i++) {
            const stepEl = stepsRow.createDiv({ cls: 'sc-step' });
            stepEl.createSpan({ cls: 'sc-step-dot', text: String(i + 1) });
            stepEl.createSpan({ cls: 'sc-step-label', text: stepLabels[i] });
            const timeEl = stepEl.createSpan({ cls: 'sc-step-time' });
            this.stepEls.push(stepEl);
            this.stepTimeEls.push(timeEl);
        }

        this.liveProgressAreaEl = pipelinePanel.createDiv({ cls: 'sc-progress-area' });
        this.liveProgressAreaEl.hidden = true;
        const progHead = this.liveProgressAreaEl.createDiv({ cls: 'sc-progress-head' });
        this.liveProgressFileEl = progHead.createSpan({ cls: 'sc-progress-file', text: '准备开始...' });
        this.liveProgressNumsEl = progHead.createSpan({ text: '0 / 0' });
        this.liveProgressBarEl = this.liveProgressAreaEl.createEl('progress', {
            cls: 'sc-progress',
            attr: { 'aria-label': '本次同步进度' }
        });

        this.overviewStripEl = pipelinePanel.createDiv({ cls: 'sc-overview-strip' });
        this.ovInboxEl = this.createOverviewStat(this.overviewStripEl, '收集箱待整理');
        this.ovSnapshotEl = this.createOverviewStat(this.overviewStripEl, '快照已追踪');
        this.ovBytesEl = this.createOverviewStat(this.overviewStripEl, '累计拉取流量');
        this.ovFailedEl = this.createOverviewStat(this.overviewStripEl, '待重试失败项');

        // 2. 双栏 Master-Detail 主体
        const bodyEl = viewEl.createDiv({ cls: 'sc-body' });

        // 左侧：历史同步记录
        const historyPane = bodyEl.createEl('aside', {
            cls: 'sc-history-pane',
            attr: { 'aria-labelledby': 'sc-history-heading' }
        });
        const historyHead = historyPane.createDiv({ cls: 'sc-pane-head' });
        historyHead.createEl('h2', { text: '历史同步记录', attr: { id: 'sc-history-heading' } });
        const clearBtn = historyHead.createEl('button', {
            cls: 'sc-link-btn',
            text: '清空历史',
            attr: { type: 'button' }
        });
        clearBtn.addEventListener('click', () => {
            if (this.runs.length === 0) {
                new Notice('历史记录已经是空的');
                return;
            }
            new ConfirmClearHistoryModal(this.app, () => {
                void this.plugin.clearHistory().then(() => {
                    new Notice('历史同步记录已清空（不影响快照与本地笔记）');
                });
            }).open();
        });

        const historyFilterWrap = historyPane.createDiv({ cls: 'sc-history-filters' });
        const filterSeg = historyFilterWrap.createDiv({
            cls: 'sc-segmented',
            attr: { role: 'group' }
        });
        const filterDefs: Array<{ id: HistoryFilter; label: string }> = [
            { id: 'all', label: '全部' },
            { id: 'added', label: '有新增' },
            { id: 'failed', label: '有失败' }
        ];
        this.historyFilterBtns = [];
        for (const def of filterDefs) {
            const btn = filterSeg.createEl('button', {
                text: def.label,
                attr: { type: 'button', 'aria-pressed': String(def.id === this.historyFilter) }
            });
            btn.addEventListener('click', () => {
                this.historyFilter = def.id;
                for (let i = 0; i < filterDefs.length; i++) {
                    this.historyFilterBtns[i].setAttribute('aria-pressed', String(filterDefs[i].id === def.id));
                }
                this.renderHistory();
                this.renderDetail();
                if (!this.plugin.isSyncingNow()) {
                    this.renderIdlePipeline(this.getSelectedRun());
                }
            });
            this.historyFilterBtns.push(btn);
        }

        this.historyListEl = historyPane.createEl('ul', { cls: 'sc-history-list' });

        // 右侧：单次同步结果 & 文件列表浏览器
        const detailPane = bodyEl.createEl('section', {
            cls: 'sc-detail-pane',
            attr: { 'aria-labelledby': 'sc-detail-heading' }
        });
        const detailHeader = detailPane.createDiv({ cls: 'sc-detail-header' });
        const detailTop = detailHeader.createDiv({ cls: 'sc-detail-top' });
        this.detailTitleEl = detailTop.createEl('h2', { text: '同步结果', attr: { id: 'sc-detail-heading' } });
        const copyReportBtn = detailTop.createEl('button', {
            cls: 'sc-btn sc-btn-sm',
            text: '复制诊断摘要',
            attr: { type: 'button' }
        });
        copyReportBtn.addEventListener('click', () => void this.copyDiagnosticReport());
        this.detailKpisEl = detailHeader.createDiv({ cls: 'sc-run-kpis' });

        const filesToolbar = detailPane.createDiv({ cls: 'sc-files-toolbar' });
        const fileTabSeg = filesToolbar.createDiv({
            cls: 'sc-segmented',
            attr: { role: 'group' }
        });
        const ftabDefs: Array<{ id: FileTab; label: string }> = [
            { id: 'downloaded', label: '本次新增 (0)' },
            { id: 'failed', label: '失败项 (0)' },
            { id: 'inbox', label: '收集箱待整理 (0)' }
        ];
        this.fileTabBtns.clear();
        for (const def of ftabDefs) {
            const btn = fileTabSeg.createEl('button', {
                text: def.label,
                attr: { type: 'button', 'aria-pressed': String(def.id === this.fileTab) }
            });
            btn.addEventListener('click', () => {
                this.fileTab = def.id;
                this.renderDetail();
            });
            this.fileTabBtns.set(def.id, btn);
        }

        const searchWrap = filesToolbar.createDiv({ cls: 'sc-search-wrap' });
        const searchIconSpan = searchWrap.createSpan({ cls: 'sc-search-icon' });
        searchIconSpan.innerHTML = SyncCenterView.ICON_SEARCH;
        this.searchInputEl = searchWrap.createEl('input', {
            cls: 'sc-search-input',
            attr: {
                type: 'search',
                placeholder: '筛选文件名或路径...',
                'aria-label': '筛选文件名或路径'
            }
        });
        this.searchInputEl.addEventListener('input', () => {
            this.searchQuery = this.searchInputEl.value.trim().toLowerCase();
            this.renderDetail();
        });

        // 响应式语义表格容器
        const tableWrapper = detailPane.createDiv({
            cls: 'sc-table-wrapper',
            attr: { tabindex: '0', role: 'region', 'aria-labelledby': 'sc-files-table-caption' }
        });
        this.filesTableEl = tableWrapper.createEl('table', { cls: 'sc-table' });
        this.filesTableEl.createEl('caption', {
            cls: 'sc-visually-hidden',
            text: '同步文件列表',
            attr: { id: 'sc-files-table-caption' }
        });
        const thead = this.filesTableEl.createEl('thead');
        const headTr = thead.createEl('tr');
        for (const col of ['文档', '本地状态', '大小', '时间', '操作']) {
            headTr.createEl('th', { text: col, attr: { scope: 'col' } });
        }
        this.filesTbodyEl = this.filesTableEl.createEl('tbody');

        this.filesEmptyEl = tableWrapper.createDiv({ cls: 'sc-empty' });
        this.filesEmptyEl.hidden = true;
        this.filesEmptyTextEl = this.filesEmptyEl.createEl('p', { text: '暂无文档' });

        this.liveAnnouncerEl = viewEl.createDiv({
            cls: 'sc-visually-hidden',
            attr: { role: 'status' }
        });
    }

    private createOverviewStat(parent: HTMLElement, label: string): HTMLElement {
        const box = parent.createDiv({ cls: 'sc-stat' });
        box.createSpan({ cls: 'sc-stat-label', text: label });
        return box.createSpan({ cls: 'sc-stat-value', text: '--' });
    }

    // ================================================================
    // 数据刷新与渲染
    // ================================================================
    private async refreshAllData(): Promise<void> {
        const [history, snapInfo, inbox] = await Promise.all([
            this.plugin.getHistory(),
            this.plugin.getSnapshotInfo().catch(() => null),
            this.plugin.scanInboxFiles().catch(() => [])
        ]);

        this.runs = history;
        this.snapshotInfo = snapInfo;
        this.inboxFiles = inbox;

        if (this.runs.length > 0 && (!this.selectedRunId || !this.runs.some((r) => r.id === this.selectedRunId))) {
            this.selectedRunId = this.runs[0].id;
        }

        this.renderTopMeta();
        this.renderOverview();
        this.renderHistory();
        this.renderDetail();
        if (!this.plugin.isSyncingNow()) {
            this.renderIdlePipeline(this.getSelectedRun());
        }
    }

    private async refreshInboxAndSnapshot(): Promise<void> {
        const [snapInfo, inbox] = await Promise.all([
            this.plugin.getSnapshotInfo().catch(() => null),
            this.plugin.scanInboxFiles().catch(() => [])
        ]);
        this.snapshotInfo = snapInfo;
        this.inboxFiles = inbox;
        this.renderOverview();
        this.renderDetail();
    }

    private getSelectedRun(): SyncHistoryRecord | null {
        if (!this.selectedRunId) return null;
        return this.runs.find((r) => r.id === this.selectedRunId) || null;
    }

    private renderTopMeta(): void {
        const { storageType, s3BucketName, s3Endpoint, syncFolder, autoSync, autoSyncInterval } = this.plugin.settings;
        const providerName = PROVIDER_NAMES[storageType] || PROVIDER_NAMES.s3;
        const isConfigured = !!(s3BucketName?.trim() && s3Endpoint?.trim());

        if (isConfigured) {
            const destLabel = syncFolder?.trim() || '(Vault 根目录)';
            this.topConnTextEl.setText(`${providerName} · ${s3BucketName.trim()} → ${destLabel}`);
        } else {
            this.topConnTextEl.setText('尚未完成云存储配置，请先前往设置页填写连接信息');
        }

        if (autoSync && autoSyncInterval > 0) {
            const nextAt = this.plugin.getNextAutoSyncAt();
            if (nextAt && nextAt > Date.now()) {
                const remainMin = Math.max(1, Math.ceil((nextAt - Date.now()) / 60000));
                this.topAutoSyncTextEl.setText(`自动同步：每 ${autoSyncInterval} 分钟（距下次约 ${remainMin} 分钟）`);
            } else {
                this.topAutoSyncTextEl.setText(`自动同步：每 ${autoSyncInterval} 分钟`);
            }
        } else {
            this.topAutoSyncTextEl.setText('自动同步：已关闭');
        }

        if (!this.plugin.isSyncingNow()) {
            const failedCount = this.snapshotInfo?.failedCount ?? 0;
            if (!isConfigured) {
                this.topDotEl.className = 'sc-dot is-idle';
            } else if (failedCount > 0) {
                this.topDotEl.className = 'sc-dot is-warning';
            } else {
                this.topDotEl.className = 'sc-dot';
            }
        }
    }

    private renderOverview(): void {
        const stats = this.plugin.settings.syncStats;
        const failedCount = this.snapshotInfo?.failedCount ?? 0;

        this.ovInboxEl.setText(`${this.inboxFiles.length.toLocaleString()} 篇`);
        this.ovSnapshotEl.setText(`${(this.snapshotInfo?.entityCount ?? 0).toLocaleString()} 篇`);
        this.ovBytesEl.setText(this.formatBytes(stats.totalBytesDownloaded || 0));
        this.ovFailedEl.setText(`${failedCount} 篇`);
        this.ovFailedEl.classList.toggle('is-warn', failedCount > 0);

        const isSyncing = this.plugin.isSyncingNow();
        this.btnRetryFailedEl.hidden = isSyncing || failedCount === 0;
        if (failedCount > 0) {
            this.btnRetryFailedEl.setText(`重试 ${failedCount} 篇失败`);
        }
    }

    private setStepState(index: number, state: '' | 'is-active' | 'is-done', timeText: string): void {
        const stepEl = this.stepEls[index];
        const timeEl = this.stepTimeEls[index];
        if (!stepEl || !timeEl) return;

        stepEl.classList.remove('is-active', 'is-done');
        if (state) stepEl.classList.add(state);
        const dot = stepEl.querySelector('.sc-step-dot');
        if (dot) dot.textContent = state === 'is-done' ? '✓' : String(index + 1);
        timeEl.setText(timeText);
    }

    private renderIdlePipeline(run: SyncHistoryRecord | null): void {
        if (!run) {
            for (let i = 0; i < 4; i++) this.setStepState(i, '', '');
            return;
        }
        const timings = run.stages || {};
        const values: Array<number | undefined> = [
            timings.listingMs,
            timings.diffMs,
            timings.downloadMs,
            timings.snapshotMs
        ];
        for (let i = 0; i < 4; i++) {
            const val = values[i];
            if (val === undefined) {
                this.setStepState(i, '', '');
            } else {
                const label = i === 3 && val === 0 ? '无变更' : this.formatStageMs(val);
                const state = run.status === 'aborted' && i >= 2 ? '' : 'is-done';
                this.setStepState(i, state, label);
            }
        }
    }

    private renderLiveProgress(progress: SyncProgress | null, isSyncing: boolean): void {
        this.btnSyncEl.disabled = isSyncing;
        this.btnAbortEl.hidden = !isSyncing;
        this.liveProgressAreaEl.hidden = !isSyncing;
        this.overviewStripEl.hidden = isSyncing;

        if (!isSyncing) {
            this.renderTopMeta();
            this.renderOverview();
            this.renderIdlePipeline(this.getSelectedRun());
            if (progress?.status === 'completed') {
                this.liveAnnouncerEl.setText(progress.message || '同步完成');
            }
            return;
        }

        this.topDotEl.className = 'sc-dot is-syncing';
        this.btnRetryFailedEl.hidden = true;

        const stage = progress?.stage ?? 1;
        const timings: SyncStageTimings = progress?.stages ?? {};
        const timingValues = [timings.listingMs, timings.diffMs, timings.downloadMs, timings.snapshotMs];

        for (let i = 0; i < 4; i++) {
            const stepNum = i + 1;
            if (stepNum < stage) {
                const t = timingValues[i];
                this.setStepState(i, 'is-done', t !== undefined ? this.formatStageMs(t) : '完成');
            } else if (stepNum === stage) {
                this.setStepState(i, 'is-active', '进行中');
            } else {
                this.setStepState(i, '', '');
            }
        }

        if (progress?.status === 'syncing' && progress.totalFiles && progress.totalFiles > 0) {
            const done = (progress.completedFiles ?? 0) + (progress.failedFiles ?? 0);
            this.liveProgressBarEl.max = progress.totalFiles;
            this.liveProgressBarEl.value = done;
            this.liveProgressFileEl.setText(progress.currentFile ? `并发下载 ${progress.currentFile}` : '正在并发下载文档...');
            this.liveProgressNumsEl.setText(`${done} / ${progress.totalFiles}`);
        } else {
            // 原生不确定态进度条（移除 value 属性）
            this.liveProgressBarEl.removeAttribute('value');
            this.liveProgressFileEl.setText(progress?.message || '正在并行列举云端列表与扫描本地...');
            this.liveProgressNumsEl.setText(stage === 1 ? '列举中' : (stage === 2 ? '对比中' : '处理中'));
        }
    }

    private renderHistory(): void {
        this.historyListEl.empty();

        const filtered = this.runs.filter((r) => {
            if (this.historyFilter === 'added') return r.stats.downloaded > 0;
            if (this.historyFilter === 'failed') return r.stats.failed > 0 || r.status === 'failed' || r.status === 'aborted';
            return true;
        });

        if (filtered.length === 0) {
            const li = this.historyListEl.createEl('li', { cls: 'sc-empty sc-empty-compact' });
            li.createEl('p', {
                text: this.runs.length === 0
                    ? '还没有同步记录，点击右上角「立即同步」开始首次同步。'
                    : '当前筛选条件下没有记录。'
            });
            return;
        }

        if (!filtered.some((r) => r.id === this.selectedRunId)) {
            this.selectedRunId = filtered[0].id;
        }

        for (const run of filtered) {
            const li = this.historyListEl.createEl('li');
            const btn = li.createEl('button', {
                cls: 'sc-history-item',
                attr: { type: 'button', 'aria-current': String(run.id === this.selectedRunId) }
            });

            const topRow = btn.createDiv({ cls: 'sc-history-top' });
            const timeWrap = topRow.createSpan({ cls: 'sc-history-time' });
            const dotCls = run.status === 'partial' || run.status === 'aborted'
                ? 'sc-dot is-warning'
                : (run.status === 'failed' ? 'sc-dot is-danger' : 'sc-dot');
            timeWrap.createSpan({ cls: dotCls, attr: { 'aria-hidden': 'true' } });
            timeWrap.createSpan({ text: this.formatTime(run.startedAt) });
            topRow.createSpan({ cls: 'sc-history-trigger', text: TRIGGER_LABELS[run.trigger] || '手动' });

            const summaryRow = btn.createDiv({ cls: 'sc-history-summary' });
            const leftSpan = summaryRow.createSpan();
            if (run.status === 'aborted') {
                leftSpan.addClass('is-err-text');
                leftSpan.setText(`已中止（已下 ${run.stats.downloaded} 篇）`);
            } else if (run.status === 'failed') {
                leftSpan.addClass('is-err-text');
                leftSpan.setText('同步失败');
            } else if (run.stats.failed > 0) {
                leftSpan.createSpan({ cls: 'is-ok-text', text: `+${run.stats.downloaded} 篇` });
                leftSpan.appendText(' · ');
                leftSpan.createSpan({ cls: 'is-err-text', text: `${run.stats.failed} 失败` });
            } else if (run.stats.downloaded > 0) {
                leftSpan.addClass('is-ok-text');
                leftSpan.setText(`新增 ${run.stats.downloaded} 篇（${this.formatBytes(run.stats.bytesDownloaded)}）`);
            } else {
                leftSpan.setText('无新增文档');
            }
            summaryRow.createSpan({ text: this.formatDuration(run.durationMs) });

            btn.addEventListener('click', () => {
                this.selectedRunId = run.id;
                if (this.fileTab === 'failed' && run.failedFiles.length === 0) {
                    this.fileTab = 'downloaded';
                }
                this.renderHistory();
                this.renderDetail();
                if (!this.plugin.isSyncingNow()) {
                    this.renderIdlePipeline(run);
                }
            });
        }
    }

    private renderDetail(): void {
        const run = this.getSelectedRun();
        this.filesTbodyEl.empty();

        const btnDownloaded = this.fileTabBtns.get('downloaded')!;
        const btnFailed = this.fileTabBtns.get('failed')!;
        const btnInbox = this.fileTabBtns.get('inbox')!;

        if (!run) {
            this.detailTitleEl.setText('尚无同步记录');
            this.detailKpisEl.empty();
            this.detailKpisEl.createSpan({ text: '完成同步后，这里会展示每批次的耗时拆解、新增文档清单与失败详情。' });
            btnDownloaded.setText('本次新增 (0)');
            btnFailed.setText('失败项 (0)');
            btnInbox.setText(`收集箱待整理 (${this.inboxFiles.length})`);
        } else {
            const prefix = run.id === this.runs[0]?.id ? '最近一次同步' : '历史批次';
            this.detailTitleEl.setText(`${prefix} · ${this.formatTime(run.startedAt)}（${TRIGGER_LABELS[run.trigger] || '手动'}）`);

            this.detailKpisEl.empty();
            this.appendKpi(this.detailKpisEl, '新增 ', `${run.stats.downloaded}`, ' 篇');
            this.appendKpi(this.detailKpisEl, '下载 ', this.formatBytes(run.stats.bytesDownloaded), '');
            this.appendKpi(this.detailKpisEl, '耗时 ', this.formatDuration(run.durationMs), '');
            this.appendKpi(this.detailKpisEl, '本地已移走跳过 ', `${run.stats.localRemoved}`, ' 篇');
            this.appendKpi(this.detailKpisEl, '失败 ', `${run.stats.failed}`, ' 篇', run.stats.failed > 0);
            if (run.error) {
                const errSpan = this.detailKpisEl.createSpan({ cls: 'is-err-text', text: `错误：${run.error}` });
                errSpan.style.width = '100%';
            }

            btnDownloaded.setText(`本次新增 (${run.downloadedFiles.length})`);
            btnFailed.setText(`失败项 (${run.failedFiles.length})`);
            btnInbox.setText(`收集箱待整理 (${this.inboxFiles.length})`);
        }

        for (const [id, btn] of this.fileTabBtns.entries()) {
            btn.setAttribute('aria-pressed', String(id === this.fileTab));
        }

        interface DisplayRow {
            name: string;
            path: string;
            state: 'inbox' | 'moved' | 'failed';
            sizeText: string;
            timeText: string;
            error?: string;
        }

        let rows: DisplayRow[] = [];

        if (this.fileTab === 'inbox') {
            rows = this.inboxFiles.map((f) => ({
                name: f.name,
                path: f.path,
                state: 'inbox',
                sizeText: this.formatBytes(f.size),
                timeText: this.formatTime(f.mtime * 1000)
            }));
        } else if (run && this.fileTab === 'failed') {
            rows = run.failedFiles.map((f) => {
                const lastSlash = f.key.lastIndexOf('/');
                return {
                    name: lastSlash >= 0 ? f.key.slice(lastSlash + 1) : f.key,
                    path: f.key,
                    state: 'failed',
                    sizeText: '--',
                    timeText: this.formatTime(run.startedAt),
                    error: f.error
                };
            });
        } else if (run) {
            rows = run.downloadedFiles.map((f) => {
                const lastSlash = f.key.lastIndexOf('/');
                const existsLocally = this.app.vault.getAbstractFileByPath(f.localPath) instanceof TFile;
                return {
                    name: lastSlash >= 0 ? f.key.slice(lastSlash + 1) : f.key,
                    path: f.localPath,
                    state: existsLocally ? 'inbox' : 'moved',
                    sizeText: this.formatBytes(f.size),
                    timeText: this.formatTime(f.mtime * 1000)
                };
            });
        }

        if (this.searchQuery) {
            rows = rows.filter(
                (r) => r.name.toLowerCase().includes(this.searchQuery) || r.path.toLowerCase().includes(this.searchQuery)
            );
        }

        if (rows.length === 0) {
            this.filesTableEl.hidden = true;
            this.filesEmptyEl.hidden = false;
            if (this.searchQuery) {
                this.filesEmptyTextEl.setText(`未找到包含「${this.searchInputEl.value.trim()}」的文档。`);
            } else if (!run && this.fileTab !== 'inbox') {
                this.filesEmptyTextEl.setText('点击右上角「立即同步」拉取你的云端剪藏文档。');
            } else if (this.fileTab === 'failed') {
                this.filesEmptyTextEl.setText('该批次没有下载失败的文档。');
            } else if (this.fileTab === 'inbox') {
                this.filesEmptyTextEl.setText('收集箱已清空，所有剪藏均已整理完毕。');
            } else {
                this.filesEmptyTextEl.setText('该批次无新增文档，全部已是最新。');
            }
            return;
        }

        this.filesTableEl.hidden = false;
        this.filesEmptyEl.hidden = true;

        for (const row of rows) {
            const tr = this.filesTbodyEl.createEl('tr');

            // 列 1: 文档名 + 路径 + 错误信息
            const th = tr.createEl('th', { attr: { scope: 'row' } });
            const fileBtn = th.createEl('button', {
                cls: 'sc-file-link',
                attr: { type: 'button' }
            });
            fileBtn.disabled = row.state === 'failed';
            fileBtn.createSpan({ cls: 'sc-file-name', text: row.name });
            fileBtn.createSpan({ cls: 'sc-file-path', text: row.path });
            if (row.error) {
                fileBtn.createSpan({ cls: 'sc-file-err', text: row.error });
            }
            if (row.state !== 'failed') {
                fileBtn.addEventListener('click', () => void this.openVaultFile(row.path));
            }

            // 列 2: 本地状态
            const tdStatus = tr.createEl('td');
            const stSpan = tdStatus.createSpan({ cls: `sc-cell-status is-${row.state}` });
            const dotCls = row.state === 'failed'
                ? 'sc-dot is-danger'
                : (row.state === 'moved' ? 'sc-dot is-idle' : 'sc-dot');
            stSpan.createSpan({ cls: dotCls, attr: { 'aria-hidden': 'true' } });
            stSpan.appendText(
                row.state === 'inbox' ? '在收集箱' : (row.state === 'moved' ? '已移出整理' : '下载失败')
            );

            // 列 3: 大小
            tr.createEl('td', { cls: 'sc-cell-mono', text: row.sizeText });

            // 列 4: 时间
            tr.createEl('td', { cls: 'sc-cell-mono', text: row.timeText });

            // 列 5: 操作
            const tdAction = tr.createEl('td');
            if (row.state === 'failed') {
                const retryBtn = tdAction.createEl('button', {
                    cls: 'sc-btn sc-btn-sm',
                    text: '重试',
                    attr: { type: 'button' }
                });
                retryBtn.addEventListener('click', () => {
                    void this.plugin.syncDocuments('retry');
                });
            } else {
                const openBtn = tdAction.createEl('button', {
                    cls: 'sc-btn sc-btn-sm',
                    text: row.state === 'inbox' ? '打开' : '查找',
                    attr: { type: 'button' }
                });
                openBtn.addEventListener('click', () => void this.openVaultFile(row.path));
            }
        }
    }

    private appendKpi(parent: HTMLElement, prefix: string, value: string, suffix: string, isErr = false): void {
        const span = parent.createSpan();
        span.appendText(prefix);
        span.createEl('strong', { text: value, cls: isErr ? 'is-err' : undefined });
        if (suffix) span.appendText(suffix);
    }

    private async openVaultFile(filePath: string): Promise<void> {
        const abstractFile = this.app.vault.getAbstractFileByPath(filePath);
        if (abstractFile instanceof TFile) {
            await this.app.workspace.getLeaf(false).openFile(abstractFile);
            return;
        }
        // 文件可能已被用户移到工作区其他目录：尝试按文件名在 Vault 中查找并打开
        const fileName = filePath.split('/').pop() || filePath;
        const matched = this.app.vault.getMarkdownFiles().find((f) => f.name === fileName);
        if (matched) {
            await this.app.workspace.getLeaf(false).openFile(matched);
            return;
        }
        new Notice(`未在库中找到文件：${fileName}（可能已重命名或删除）`);
    }

    private async copyDiagnosticReport(): Promise<void> {
        const run = this.getSelectedRun();
        const { storageType, s3BucketName, groupByDate, syncFolder } = this.plugin.settings;
        const lines: string[] = [
            `MpClipper Sync 诊断摘要 (v${this.plugin.manifest.version})`,
            `存储类型: ${storageType} | Bucket: ${s3BucketName || '(未配置)'} | 分组: ${groupByDate ? '开启' : '关闭'} | 本地目录: ${syncFolder || '(根目录)'}`
        ];
        if (run) {
            lines.push(
                `批次时间: ${new Date(run.startedAt).toLocaleString()} (${TRIGGER_LABELS[run.trigger] || run.trigger})`,
                `状态: ${run.status} | 耗时: ${this.formatDuration(run.durationMs)}`,
                `阶段耗时: 列举 ${run.stages.listingMs ?? '-'}ms / 对比 ${run.stages.diffMs ?? '-'}ms / 下载 ${run.stages.downloadMs ?? '-'}ms / 快照 ${run.stages.snapshotMs ?? '-'}ms`,
                `统计: 新增 ${run.stats.downloaded} / 跳过 ${run.stats.skipped} (本地已移走 ${run.stats.localRemoved}) / 失败 ${run.stats.failed} / 流量 ${this.formatBytes(run.stats.bytesDownloaded)}`
            );
            if (run.failedFiles.length > 0) {
                lines.push('失败列表:');
                for (const f of run.failedFiles) {
                    lines.push(`  - ${f.key}: ${f.error}`);
                }
            }
            if (run.error) {
                lines.push(`错误信息: ${run.error}`);
            }
        } else {
            lines.push('暂无同步历史记录');
        }

        try {
            if (!navigator.clipboard?.writeText) {
                new Notice('当前环境不支持剪贴板写入');
                return;
            }
            await navigator.clipboard.writeText(lines.join('\n'));
            new Notice('已复制本次同步诊断摘要（不含密钥）');
        } catch {
            new Notice('复制诊断摘要失败');
        }
    }

    // ================================================================
    // 格式化辅助
    // ================================================================
    private formatTime(ms: number): string {
        if (!ms) return '--';
        const d = new Date(ms);
        const now = new Date();
        const diffSec = Math.floor((now.getTime() - ms) / 1000);
        if (diffSec >= 0 && diffSec < 60) return '刚刚';

        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        const sameYear = d.getFullYear() === now.getFullYear();
        const sameMonth = sameYear && d.getMonth() === now.getMonth();

        if (sameMonth && d.getDate() === now.getDate()) {
            return `今天 ${hh}:${mm}`;
        }
        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);
        if (
            d.getFullYear() === yesterday.getFullYear() &&
            d.getMonth() === yesterday.getMonth() &&
            d.getDate() === yesterday.getDate()
        ) {
            return `昨天 ${hh}:${mm}`;
        }
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return sameYear ? `${month}-${day} ${hh}:${mm}` : `${d.getFullYear()}-${month}-${day}`;
    }

    private formatBytes(bytes: number): string {
        if (!bytes || bytes <= 0) return '0 B';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
        return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }

    private formatDuration(ms: number): string {
        if (!ms || ms <= 0) return '< 0.1 秒';
        if (ms < 1000) return `${Math.round(ms)} ms`;
        if (ms < 60000) return `${(ms / 1000).toFixed(1)} 秒`;
        return `${(ms / 60000).toFixed(1)} 分钟`;
    }

    private formatStageMs(ms: number): string {
        if (ms < 1000) return `${Math.round(ms)}ms`;
        return `${(ms / 1000).toFixed(1)}s`;
    }
}
