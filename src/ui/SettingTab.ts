/**
 * 插件设置页面
 * 提供同步中枢、智能云存储连接配置、实时路径预览、安全迁移与原生 FAQ
 */

import { App, Notice, PluginSettingTab } from 'obsidian';
import DocumentSyncerPlugin from '../../main';
import { S3ApiClient } from '../storage';
import { DocumentSyncerSettings, StorageType } from '../types';
import { SyncProgress } from '../core/SyncEngine';
import { ImportConfigModal, validateImportedSettingsObject } from './ImportConfigModal';
import { ConfirmResetModal } from './ConfirmResetModal';
import { logger } from '../Logger';

type SettingsTabId = 'general' | 'advanced' | 'faq';

interface ProviderMeta {
    name: string;
    hint: string;
    placeholder: string;
    endpointHint: string;
    showRegion: boolean;
}

const PROVIDER_META: Record<StorageType, ProviderMeta> = {
    s3: {
        name: 'AWS S3 / 兼容',
        hint: 'AWS S3 需填写区域；Cloudflare R2 可留空自动识别',
        placeholder: 'https://s3.amazonaws.com',
        endpointHint: '包含协议头的完整 URL，例如 https://s3.amazonaws.com 或 R2 端点',
        showRegion: true
    },
    aliyun: {
        name: '阿里云 OSS',
        hint: '区域将从 OSS Endpoint 自动解析，无需手填',
        placeholder: 'https://oss-cn-hangzhou.aliyuncs.com',
        endpointHint: '例如 https://oss-cn-hangzhou.aliyuncs.com',
        showRegion: false
    },
    tencent: {
        name: '腾讯云 COS',
        hint: '区域将从 COS Endpoint 自动解析，无需手填',
        placeholder: 'https://cos.ap-beijing.myqcloud.com',
        endpointHint: '例如 https://cos.ap-beijing.myqcloud.com',
        showRegion: false
    },
    minio: {
        name: 'MinIO',
        hint: 'MinIO 自动启用 path-style 寻址，无需填写区域',
        placeholder: 'http://127.0.0.1:9000',
        endpointHint: '例如 http://127.0.0.1:9000 或自建域名',
        showRegion: false
    }
};

export class MainSettingTab extends PluginSettingTab {
    plugin: DocumentSyncerPlugin;
    private activeTab: SettingsTabId = 'general';
    private redactSecretsOnExport = true;
    private unsubscribeProgress: (() => void) | null = null;
    private cachedSnapshotInfo: { timestamp: number; entityCount: number; failedCount: number } | null = null;

    private static readonly REDACTED_SECRET = '***REDACTED***';
    private static readonly ICON_SYNC = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>';
    private static readonly ICON_SETTINGS = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';
    private static readonly ICON_DB = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></svg>';
    private static readonly ICON_HELP = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
    private static readonly ICON_SHIELD = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>';
    private static readonly ICON_EYE_OPEN = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
    private static readonly ICON_EYE_CLOSED = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

    constructor(app: App, plugin: DocumentSyncerPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    hide(): void {
        if (this.unsubscribeProgress) {
            this.unsubscribeProgress();
            this.unsubscribeProgress = null;
        }
    }

    display(): void {
        this.hide();

        const { containerEl } = this;
        containerEl.empty();
        containerEl.addClass('mpclipper-sync-settings');

        const rootEl = containerEl.createDiv({ cls: 'mp-settings' });

        // ============================================================
        // 1. 顶部同步中枢
        // ============================================================
        const headerSection = rootEl.createEl('section', {
            cls: 'mp-header',
            attr: { 'aria-labelledby': 'mp-settings-title' }
        });

        const headerTop = headerSection.createDiv({ cls: 'mp-header-top' });
        const titleBlock = headerTop.createDiv({ cls: 'mp-title-block' });
        const h1 = titleBlock.createEl('h1', { attr: { id: 'mp-settings-title' } });
        h1.appendText('MpClipper Sync');
        h1.createSpan({ cls: 'mp-version', text: `v${this.plugin.manifest.version}` });
        titleBlock.createEl('p', {
            cls: 'mp-subtitle',
            text: '从云端对象存储单向拉取新 Markdown 剪藏，始终保护本地笔记不被覆盖。'
        });

        const headerActions = headerTop.createDiv({ cls: 'mp-header-actions' });
        const syncNowBtn = headerActions.createEl('button', {
            cls: 'mp-btn mp-btn-primary',
            attr: { type: 'button' }
        });
        syncNowBtn.innerHTML = `${MainSettingTab.ICON_SYNC}<span>立即同步</span>`;

        const abortBtn = headerActions.createEl('button', {
            cls: 'mp-btn',
            text: '中止',
            attr: { type: 'button' }
        });
        abortBtn.hidden = true;

        // 状态与统计摘要卡
        const summaryEl = headerSection.createDiv({ cls: 'mp-sync-summary' });
        const statusRow = summaryEl.createDiv({ cls: 'mp-status-row' });
        const statusIndicator = statusRow.createDiv({ cls: 'mp-status-indicator' });
        const statusDot = statusIndicator.createSpan({ cls: 'mp-dot', attr: { 'aria-hidden': 'true' } });
        const statusText = statusIndicator.createSpan();
        const retryNote = statusRow.createSpan({ cls: 'mp-retry-note' });
        retryNote.hidden = true;

        const progressWrap = summaryEl.createDiv({
            cls: 'mp-progress-wrap',
            attr: { 'aria-live': 'polite' }
        });
        const progressMeta = progressWrap.createDiv({ cls: 'mp-progress-meta' });
        const progressFile = progressMeta.createSpan({ cls: 'mp-progress-file', text: '正在获取文件列表...' });
        const progressCount = progressMeta.createSpan({ text: '0 / 0' });
        const progressTrack = progressWrap.createDiv({ cls: 'mp-progress-track' });
        const progressFill = progressTrack.createDiv({ cls: 'mp-progress-fill' });

        const metricsEl = summaryEl.createDiv({ cls: 'mp-metrics' });
        const metricLastVal = this.createMetricItem(metricsEl, '上次同步', '');
        const metricFilesVal = this.createMetricItem(metricsEl, '累计拉取', '');
        const metricBytesVal = this.createMetricItem(metricsEl, '累计流量', '');
        const metricAvgVal = this.createMetricItem(metricsEl, '平均耗时', '');

        // ============================================================
        // 2. 三段式可访问标签导航
        // ============================================================
        const tabsNav = rootEl.createEl('nav', {
            cls: 'mp-tabs',
            attr: { role: 'tablist' }
        });

        const tabDefs: Array<{ id: SettingsTabId; label: string; icon: string }> = [
            { id: 'general', label: '同步与连接', icon: MainSettingTab.ICON_SETTINGS },
            { id: 'advanced', label: '高级与备份', icon: MainSettingTab.ICON_DB },
            { id: 'faq', label: '常见问题', icon: MainSettingTab.ICON_HELP }
        ];

        const tabButtons = new Map<SettingsTabId, HTMLButtonElement>();
        const tabPanels = new Map<SettingsTabId, HTMLElement>();

        const activateTab = (targetId: SettingsTabId) => {
            this.activeTab = targetId;
            for (const def of tabDefs) {
                const isSelected = def.id === targetId;
                tabButtons.get(def.id)?.setAttribute('aria-selected', String(isSelected));
                const panel = tabPanels.get(def.id);
                if (panel) panel.hidden = !isSelected;
            }
        };

        for (const def of tabDefs) {
            const btn = tabsNav.createEl('button', {
                cls: 'mp-tab',
                attr: {
                    type: 'button',
                    role: 'tab',
                    id: `mp-tab-${def.id}`,
                    'aria-selected': String(def.id === this.activeTab),
                    'aria-controls': `mp-panel-${def.id}`
                }
            });
            btn.innerHTML = `${def.icon}<span>${def.label}</span>`;
            btn.addEventListener('click', () => activateTab(def.id));
            tabButtons.set(def.id, btn);
        }

        const panelGeneral = rootEl.createDiv({
            cls: 'mp-tab-panel',
            attr: { id: 'mp-panel-general', role: 'tabpanel', 'aria-labelledby': 'mp-tab-general' }
        });
        const panelAdvanced = rootEl.createDiv({
            cls: 'mp-tab-panel',
            attr: { id: 'mp-panel-advanced', role: 'tabpanel', 'aria-labelledby': 'mp-tab-advanced' }
        });
        const panelFaq = rootEl.createDiv({
            cls: 'mp-tab-panel',
            attr: { id: 'mp-panel-faq', role: 'tabpanel', 'aria-labelledby': 'mp-tab-faq' }
        });
        tabPanels.set('general', panelGeneral);
        tabPanels.set('advanced', panelAdvanced);
        tabPanels.set('faq', panelFaq);

        // ============================================================
        // 状态更新辅助函数
        // ============================================================
        let snapshotSummaryEl: HTMLElement | null = null;

        const updateMetricsUI = () => {
            const stats = this.plugin.settings.syncStats;
            metricLastVal.setText(this.plugin.settings.lastSyncTime || '从未同步');
            metricFilesVal.setText(`${(stats.totalFilesDownloaded || 0).toLocaleString()} 篇`);
            metricBytesVal.setText(this.formatBytes(stats.totalBytesDownloaded || 0));
            metricAvgVal.setText(
                stats.totalSyncs > 0
                    ? this.formatDuration(stats.averageSyncDuration || 0)
                    : '--'
            );
        };

        const updateSnapshotUI = () => {
            if (!snapshotSummaryEl) return;
            if (!this.cachedSnapshotInfo) {
                snapshotSummaryEl.setText('尚未生成快照（下次将全量扫描）');
            } else {
                const { entityCount, failedCount } = this.cachedSnapshotInfo;
                const retrySuffix = failedCount > 0 ? ` · ${failedCount} 篇待重试` : '';
                snapshotSummaryEl.setText(`snapshot.json · ${entityCount.toLocaleString()} 条记录${retrySuffix}`);
            }
        };

        const updateSyncHeaderUI = (progress: SyncProgress | null, isSyncing: boolean) => {
            syncNowBtn.disabled = isSyncing;
            abortBtn.hidden = !isSyncing;

            if (isSyncing) {
                statusDot.className = 'mp-dot is-syncing';
                statusText.setText(progress?.message || '正在同步云端新增文档...');
                retryNote.hidden = true;
                progressWrap.classList.add('is-visible');

                if (progress?.status === 'syncing' && progress.totalFiles && progress.totalFiles > 0) {
                    const done = (progress.completedFiles ?? 0) + (progress.failedFiles ?? 0);
                    const pct = Math.min(100, Math.max(5, Math.round((done / progress.totalFiles) * 100)));
                    progressFill.style.width = `${pct}%`;
                    progressFile.setText(progress.currentFile ? `下载 ${progress.currentFile}` : '正在并发下载文档...');
                    progressCount.setText(`${done} / ${progress.totalFiles}`);
                } else {
                    progressFill.style.width = '12%';
                    progressFile.setText(progress?.message || '正在并行列举云端与扫描本地...');
                    progressCount.setText('准备中');
                }
                return;
            }

            progressWrap.classList.remove('is-visible');
            progressFill.style.width = '0%';

            const { s3BucketName, s3Endpoint, storageType } = this.plugin.settings;
            const provider = PROVIDER_META[storageType] ?? PROVIDER_META.s3;
            const failedCount = this.cachedSnapshotInfo?.failedCount ?? 0;

            if (!s3BucketName?.trim() || !s3Endpoint?.trim()) {
                statusDot.className = 'mp-dot is-idle';
                statusText.setText('尚未完成云存储配置');
                retryNote.hidden = true;
            } else if (failedCount > 0) {
                statusDot.className = 'mp-dot is-warning';
                statusText.setText(`已连接 · ${provider.name}（${s3BucketName.trim()}）`);
                retryNote.setText(`上次有 ${failedCount} 篇下载失败，下次同步将自动重试`);
                retryNote.hidden = false;
            } else {
                statusDot.className = 'mp-dot';
                statusText.setText(`已连接 · ${provider.name}（${s3BucketName.trim()}）`);
                retryNote.hidden = true;
            }
        };

        const refreshSnapshotInfo = async () => {
            try {
                this.cachedSnapshotInfo = await this.plugin.getSnapshotInfo();
            } catch {
                this.cachedSnapshotInfo = null;
            }
            updateSnapshotUI();
            updateSyncHeaderUI(this.plugin.getSyncProgress(), this.plugin.isSyncingNow());
        };

        // 绑定主操作按钮
        syncNowBtn.addEventListener('click', async () => {
            if (!this.plugin.settings.s3BucketName?.trim() || !this.plugin.settings.s3Endpoint?.trim()) {
                activateTab('general');
                new Notice('请先填写云存储桶名称与服务端点');
                return;
            }
            await this.plugin.syncDocuments();
            updateMetricsUI();
            await refreshSnapshotInfo();
        });

        abortBtn.addEventListener('click', () => {
            this.plugin.abortSync();
        });

        // 订阅插件实时同步进度
        this.unsubscribeProgress = this.plugin.subscribeSyncProgress((progress, isSyncing) => {
            updateSyncHeaderUI(progress, isSyncing);
            if (!isSyncing) {
                updateMetricsUI();
                void refreshSnapshotInfo();
            }
        });

        // ============================================================
        // 3. 渲染三个标签面板内容
        // ============================================================
        const onConnectionConfigChanged = () => {
            updateSyncHeaderUI(this.plugin.getSyncProgress(), this.plugin.isSyncingNow());
        };

        this.renderGeneralTab(panelGeneral, onConnectionConfigChanged, () => activateTab('faq'));
        snapshotSummaryEl = this.renderAdvancedTab(panelAdvanced, async () => {
            await refreshSnapshotInfo();
        });
        this.renderFaqTab(panelFaq);

        activateTab(this.activeTab);
        updateMetricsUI();
        updateSyncHeaderUI(this.plugin.getSyncProgress(), this.plugin.isSyncingNow());
        void refreshSnapshotInfo();
    }

    // ================================================================
    // Tab 1: 同步与连接
    // ================================================================
    private renderGeneralTab(
        container: HTMLElement,
        onConfigChange: () => void,
        onOpenFaq: () => void
    ): void {
        // ── 分区 A: 云存储连接 ──
        const connSection = container.createEl('section', { cls: 'mp-section' });
        const connHeader = connSection.createDiv({ cls: 'mp-section-header' });
        connHeader.createEl('h2', { text: '云存储连接' });
        const providerHintEl = connHeader.createSpan({ cls: 'mp-section-note' });

        const formEl = connSection.createEl('form', { attr: { novalidate: '' } });
        formEl.addEventListener('submit', (e) => e.preventDefault());

        // 存储服务商分段单选
        const providerRow = formEl.createDiv({ cls: 'mp-row is-stack' });
        const providerInfo = providerRow.createDiv({ cls: 'mp-row-info' });
        providerInfo.createSpan({ cls: 'mp-row-label', text: '存储服务商', attr: { id: 'mp-provider-label' } });

        const providerGroup = providerRow.createDiv({
            cls: 'mp-provider-group',
            attr: { role: 'radiogroup', 'aria-labelledby': 'mp-provider-label' }
        });

        const providerKeys: StorageType[] = ['s3', 'aliyun', 'tencent', 'minio'];
        const providerRadios: HTMLInputElement[] = [];

        for (const key of providerKeys) {
            const radioId = `mp-prov-${key}`;
            const radio = providerGroup.createEl('input', {
                attr: { type: 'radio', name: 'mpStorageType', id: radioId, value: key }
            });
            radio.checked = this.plugin.settings.storageType === key;
            providerGroup.createEl('label', { text: PROVIDER_META[key].name, attr: { for: radioId } });
            providerRadios.push(radio);
        }

        // Bucket
        const bucketField = this.createValidatedInputRow(formEl, {
            id: 'mp-input-bucket',
            label: '存储桶名称 (Bucket)',
            desc: '存放剪藏 Markdown 的存储桶名',
            placeholder: '例如 my-clipper-bucket',
            value: this.plugin.settings.s3BucketName,
            type: 'text',
            required: true,
            errorText: '请填写存储桶名称。'
        });

        // Endpoint
        const endpointField = this.createValidatedInputRow(formEl, {
            id: 'mp-input-endpoint',
            label: '服务端点 (Endpoint)',
            desc: '',
            placeholder: 'https://s3.amazonaws.com',
            value: this.plugin.settings.s3Endpoint,
            type: 'url',
            required: true,
            errorText: '请输入以 http:// 或 https:// 开头的有效端点地址。'
        });

        // Region（仅 AWS S3/兼容显示）
        const regionField = this.createValidatedInputRow(formEl, {
            id: 'mp-input-region',
            label: '区域 (Region)',
            desc: 'AWS S3 填实际区域（如 us-east-1），Cloudflare R2 可留空自动填 auto',
            placeholder: 'us-east-1',
            value: this.plugin.settings.s3Region,
            type: 'text',
            required: false
        });

        // Access Key
        const akField = this.createValidatedInputRow(formEl, {
            id: 'mp-input-ak',
            label: '访问密钥 ID (Access Key)',
            desc: '建议使用仅具备 List / Get 只读权限的子账号密钥',
            placeholder: '输入 Access Key ID',
            value: this.plugin.settings.s3AccessKey,
            type: 'text',
            required: true,
            errorText: '请填写访问密钥 ID。'
        });

        // Secret Key（内嵌眼睛切换按钮）
        const skField = this.createValidatedInputRow(formEl, {
            id: 'mp-input-sk',
            label: '访问密钥密文 (Secret Key)',
            desc: '仅保存在本地插件配置中，不会上传至第三方',
            placeholder: '输入 Secret Access Key',
            value: this.plugin.settings.s3AccessSecret,
            type: 'password',
            required: true,
            isSecret: true,
            errorText: '请填写访问密钥密文。'
        });

        // 交互后校验 ARIA 同步（不提前标红）
        const syncFieldAria = (input: HTMLInputElement) => {
            const invalid = input.matches(':user-invalid') || input.classList.contains('user-invalid-fallback');
            input.setAttribute('aria-invalid', invalid ? 'true' : 'false');
            const errId = input.dataset.error;
            if (errId) {
                const ids = (input.getAttribute('aria-describedby') || '')
                    .split(/\s+/)
                    .filter((id) => id && id !== errId);
                if (invalid) ids.push(errId);
                if (ids.length > 0) input.setAttribute('aria-describedby', ids.join(' '));
                else input.removeAttribute('aria-describedby');
            }
        };

        const requiredInputs = [bucketField.input, endpointField.input, akField.input, skField.input];
        for (const input of requiredInputs) {
            input.setAttribute('aria-invalid', 'false');
            input.addEventListener('blur', () => {
                if (!CSS.supports('selector(:user-invalid)')) {
                    input.classList.toggle('user-invalid-fallback', !input.validity.valid);
                }
                syncFieldAria(input);
            });
            input.addEventListener('input', () => {
                if (input.classList.contains('user-invalid-fallback') && input.validity.valid) {
                    input.classList.remove('user-invalid-fallback');
                }
                syncFieldAria(input);
            });
        }

        // 就近连接测试栏
        const connFooter = formEl.createDiv({ cls: 'mp-conn-footer' });
        const connResultEl = connFooter.createDiv({
            cls: 'mp-conn-result',
            text: '修改配置后自动防抖保存，可随时验证连通性',
            attr: { 'aria-live': 'polite' }
        });
        const testConnBtn = connFooter.createEl('button', {
            cls: 'mp-btn',
            text: '测试连接',
            attr: { type: 'button' }
        });

        testConnBtn.addEventListener('click', async () => {
            let firstInvalid: HTMLInputElement | null = null;
            for (const input of requiredInputs) {
                if (!input.validity.valid) {
                    input.classList.add('user-invalid-fallback');
                    syncFieldAria(input);
                    if (!firstInvalid) firstInvalid = input;
                }
            }
            if (firstInvalid) {
                firstInvalid.focus();
                connResultEl.className = 'mp-conn-result is-err';
                connResultEl.setText('请先补全标红的必填连接信息。');
                return;
            }

            testConnBtn.disabled = true;
            testConnBtn.setText('测试中...');
            connResultEl.className = 'mp-conn-result';
            connResultEl.setText('正在验证存储桶连通性与读取权限...');

            const started = Date.now();
            try {
                const client = new S3ApiClient(this.plugin.settings);
                const ok = await client.testConnection();
                const elapsed = Date.now() - started;
                if (ok) {
                    connResultEl.className = 'mp-conn-result is-ok';
                    connResultEl.setText(`连接成功 · 延迟 ${elapsed}ms · 存储桶可读`);
                    new Notice('云存储连接成功！');
                } else {
                    connResultEl.className = 'mp-conn-result is-err';
                    connResultEl.empty();
                    connResultEl.createSpan({ text: '连接失败，请检查密钥、端点或 CORS 跨域策略。' });
                    const faqLink = connResultEl.createEl('button', {
                        cls: 'mp-link-btn',
                        text: '查看排障',
                        attr: { type: 'button' }
                    });
                    faqLink.addEventListener('click', onOpenFaq);
                    new Notice('云存储连接失败，请检查配置信息');
                }
            } finally {
                testConnBtn.disabled = false;
                testConnBtn.setText('测试连接');
            }
        });

        // ── 分区 B: 目录映射与同步规则 ──
        const mapSection = container.createEl('section', { cls: 'mp-section' });
        const mapHeader = mapSection.createDiv({ cls: 'mp-section-header' });
        mapHeader.createEl('h2', { text: '目录映射与同步规则' });
        mapHeader.createSpan({ cls: 'mp-section-note', text: '修改下方字段可实时预览落盘路径' });

        const prefixField = this.createValidatedInputRow(mapSection, {
            id: 'mp-input-prefix',
            label: '云端路径前缀',
            desc: '仅同步存储桶内该前缀下的 .md 文件，留空则同步整个存储桶',
            placeholder: '例如 mpclipper/（可选）',
            value: this.plugin.settings.s3FilePath,
            type: 'text',
            required: false
        });

        const folderField = this.createValidatedInputRow(mapSection, {
            id: 'mp-input-folder',
            label: '本地同步文件夹',
            desc: '建议设为独立“收集箱”目录，阅读整理后再移入工作区',
            placeholder: '例如 Inbox/MpClipper（留空为库根目录）',
            value: this.plugin.settings.syncFolder,
            type: 'text',
            required: false
        });

        const groupByDateToggle = this.createSwitchRow(mapSection, {
            id: 'mp-toggle-groupbydate',
            label: '保留云端日期子目录',
            desc: '开启后按云端原始目录结构建文件夹；关闭则扁平平铺到同步文件夹',
            checked: this.plugin.settings.groupByDate
        });

        // 实时路径映射预览条
        const previewRow = mapSection.createDiv({ cls: 'mp-row is-stack' });
        const previewBox = previewRow.createDiv({ cls: 'mp-path-preview', attr: { 'aria-live': 'polite' } });
        previewBox.createSpan({ cls: 'mp-path-preview-title', text: '实时路径映射示例' });
        const previewLine = previewBox.createDiv({ cls: 'mp-path-line' });
        const previewRemoteEl = previewLine.createSpan();
        previewLine.createSpan({ cls: 'mp-path-arrow', text: '→', attr: { 'aria-hidden': 'true' } });
        const previewLocalEl = previewLine.createSpan({ cls: 'mp-path-dest' });

        const protectionHint = mapSection.createDiv({ cls: 'mp-protection-hint' });
        protectionHint.innerHTML = `${MainSettingTab.ICON_SHIELD}<span>保护规则：仅拉取云端新增文档，绝不覆盖本地修改；已同步后移出收集箱或删除的文档不会重复拉取。</span>`;

        const updatePathPreview = () => {
            const bucket = this.plugin.settings.s3BucketName?.trim() || 'your-bucket';
            let prefix = this.plugin.settings.s3FilePath?.trim() || '';
            if (prefix && !prefix.endsWith('/')) prefix += '/';
            const folder = (this.plugin.settings.syncFolder?.trim() || '').replace(/\/$/, '');
            const sampleRel = '2026-12/深度学习笔记.md';
            const sampleFile = '深度学习笔记.md';

            previewRemoteEl.setText(`s3://${bucket}/${prefix}${sampleRel}`);
            const localRel = this.plugin.settings.groupByDate ? sampleRel : sampleFile;
            previewLocalEl.setText(folder ? `${folder}/${localRel}` : localRel);
        };

        const syncProviderMetaUI = () => {
            const type = this.plugin.settings.storageType in PROVIDER_META
                ? this.plugin.settings.storageType
                : 's3';
            const meta = PROVIDER_META[type];
            providerHintEl.setText(meta.hint);
            endpointField.input.placeholder = meta.placeholder;
            endpointField.descEl.setText(meta.endpointHint);
            regionField.row.classList.toggle('is-hidden', !meta.showRegion);
        };

        // 绑定连接与路径输入持久化
        for (const radio of providerRadios) {
            radio.addEventListener('change', async () => {
                if (!radio.checked) return;
                this.plugin.settings.storageType = radio.value as StorageType;
                syncProviderMetaUI();
                onConfigChange();
                await this.plugin.saveSettings();
            });
        }

        bucketField.input.addEventListener('input', async () => {
            this.plugin.settings.s3BucketName = bucketField.input.value;
            updatePathPreview();
            onConfigChange();
            await this.plugin.saveSettings();
        });
        endpointField.input.addEventListener('input', async () => {
            this.plugin.settings.s3Endpoint = endpointField.input.value;
            onConfigChange();
            await this.plugin.saveSettings();
        });
        regionField.input.addEventListener('input', async () => {
            this.plugin.settings.s3Region = regionField.input.value;
            await this.plugin.saveSettings();
        });
        akField.input.addEventListener('input', async () => {
            this.plugin.settings.s3AccessKey = akField.input.value;
            await this.plugin.saveSettings();
        });
        skField.input.addEventListener('input', async () => {
            this.plugin.settings.s3AccessSecret = skField.input.value;
            await this.plugin.saveSettings();
        });
        prefixField.input.addEventListener('input', async () => {
            this.plugin.settings.s3FilePath = prefixField.input.value;
            updatePathPreview();
            await this.plugin.saveSettings();
        });
        folderField.input.addEventListener('input', async () => {
            this.plugin.settings.syncFolder = folderField.input.value;
            updatePathPreview();
            await this.plugin.saveSettings();
        });
        groupByDateToggle.input.addEventListener('change', async () => {
            this.plugin.settings.groupByDate = groupByDateToggle.input.checked;
            updatePathPreview();
            await this.plugin.saveSettings();
        });

        syncProviderMetaUI();
        updatePathPreview();

        // ── 分区 C: 定时同步与性能 ──
        const autoSection = container.createEl('section', { cls: 'mp-section' });
        const autoHeader = autoSection.createDiv({ cls: 'mp-section-header' });
        autoHeader.createEl('h2', { text: '定时同步与性能' });

        const autoSyncToggle = this.createSwitchRow(autoSection, {
            id: 'mp-toggle-autosync',
            label: '启用定时自动同步',
            desc: '按设定间隔在后台自动拉取新剪藏',
            checked: this.plugin.settings.autoSync
        });

        const intervalSlider = this.createSliderRow(autoSection, {
            id: 'mp-slider-interval',
            label: '自动同步间隔',
            desc: '范围 5～120 分钟',
            min: 5,
            max: 120,
            step: 5,
            value: this.plugin.settings.autoSyncInterval || 30,
            formatValue: (v) => `${v} 分钟`
        });

        const concSlider = this.createSliderRow(autoSection, {
            id: 'mp-slider-concurrency',
            label: '并发下载数',
            desc: '桌面端推荐 6；移动端为保障 WebView 稳定自动限流至 ≤ 3',
            min: 1,
            max: 12,
            step: 1,
            value: this.plugin.settings.concurrentDownloads || 6,
            formatValue: (v) => `${v} 并发`
        });

        const syncAutoDimming = () => {
            const enabled = autoSyncToggle.input.checked;
            intervalSlider.row.classList.toggle('is-dimmed', !enabled);
            intervalSlider.input.disabled = !enabled;
        };
        syncAutoDimming();

        autoSyncToggle.input.addEventListener('change', async () => {
            const value = autoSyncToggle.input.checked;
            this.plugin.settings.autoSync = value;
            syncAutoDimming();
            await this.plugin.saveSettings();
            if (value) {
                this.plugin.startAutoSync();
            } else {
                this.plugin.stopAutoSync();
            }
        });

        intervalSlider.input.addEventListener('input', async () => {
            const value = Number(intervalSlider.input.value);
            intervalSlider.valueEl.setText(`${value} 分钟`);
            this.plugin.settings.autoSyncInterval = value;
            await this.plugin.saveSettings();
            if (this.plugin.settings.autoSync) {
                this.plugin.restartAutoSync();
            }
        });

        concSlider.input.addEventListener('input', async () => {
            const value = Number(concSlider.input.value);
            concSlider.valueEl.setText(`${value} 并发`);
            this.plugin.settings.concurrentDownloads = value;
            await this.plugin.saveSettings();
        });
    }

    // ================================================================
    // Tab 2: 高级与备份
    // ================================================================
    private renderAdvancedTab(
        container: HTMLElement,
        onSnapshotReset: () => Promise<void>
    ): HTMLElement {
        // ── 配置迁移与备份 ──
        const backupSection = container.createEl('section', { cls: 'mp-section' });
        const backupHeader = backupSection.createDiv({ cls: 'mp-section-header' });
        backupHeader.createEl('h2', { text: '配置迁移与备份' });
        backupHeader.createSpan({ cls: 'mp-section-note', text: '多设备迁移配置时，建议优先使用剪贴板导入导出' });

        const redactToggle = this.createSwitchRow(backupSection, {
            id: 'mp-toggle-redact',
            label: '导出时脱敏密钥',
            desc: '开启后导出的 JSON 会隐藏 Secret Key，避免误发到聊天或随库同步泄露',
            checked: this.redactSecretsOnExport
        });
        redactToggle.input.addEventListener('change', () => {
            this.redactSecretsOnExport = redactToggle.input.checked;
        });

        const backupRow = backupSection.createDiv({ cls: 'mp-row' });
        const backupInfo = backupRow.createDiv({ cls: 'mp-row-info' });
        backupInfo.createSpan({ cls: 'mp-row-label', text: '导出或恢复配置' });
        backupInfo.createSpan({ cls: 'mp-row-desc', text: '支持复制 JSON、保存本地文件，以及粘贴校验后一键恢复' });

        const backupCtrl = backupRow.createDiv({ cls: 'mp-row-control is-inline' });
        const copyCfgBtn = backupCtrl.createEl('button', { cls: 'mp-btn', text: '复制配置 JSON', attr: { type: 'button' } });
        const saveCfgBtn = backupCtrl.createEl('button', { cls: 'mp-btn', text: '保存备份文件', attr: { type: 'button' } });
        const importCfgBtn = backupCtrl.createEl('button', { cls: 'mp-btn', text: '导入配置', attr: { type: 'button' } });

        copyCfgBtn.addEventListener('click', () => void this.onCopyConfig());
        saveCfgBtn.addEventListener('click', () => void this.onBackupToFile());
        importCfgBtn.addEventListener('click', () => this.onImport());

        // ── 增量快照管理 ──
        const snapSection = container.createEl('section', { cls: 'mp-section' });
        const snapHeader = snapSection.createDiv({ cls: 'mp-section-header' });
        snapHeader.createEl('h2', { text: '增量快照管理' });
        const snapSummaryEl = snapHeader.createSpan({ cls: 'mp-section-note', text: '正在读取快照信息...' });

        const snapRow = snapSection.createDiv({ cls: 'mp-row' });
        const snapInfo = snapRow.createDiv({ cls: 'mp-row-info' });
        snapInfo.createSpan({ cls: 'mp-row-label', text: '重置同步快照' });
        snapInfo.createSpan({
            cls: 'mp-row-desc',
            text: '清除已同步记录。下次同步不会覆盖仍留在收集箱的文件，但会把此前移出收集箱的历史文档重新拉取一份。'
        });

        const snapCtrl = snapRow.createDiv({ cls: 'mp-row-control is-inline' });
        const resetBtn = snapCtrl.createEl('button', {
            cls: 'mp-btn mp-btn-danger-outline',
            text: '重置快照',
            attr: { type: 'button' }
        });
        resetBtn.addEventListener('click', () => {
            new ConfirmResetModal(
                this.app,
                this.cachedSnapshotInfo?.entityCount ?? null,
                async () => {
                    await this.plugin.resetSyncState();
                    await onSnapshotReset();
                }
            ).open();
        });

        // ── 诊断与调试 ──
        const debugSection = container.createEl('section', { cls: 'mp-section' });
        const debugHeader = debugSection.createDiv({ cls: 'mp-section-header' });
        debugHeader.createEl('h2', { text: '诊断与调试' });

        const debugToggle = this.createSwitchRow(debugSection, {
            id: 'mp-toggle-debug',
            label: '调试日志模式',
            desc: '开启后在开发者控制台（Cmd / Ctrl + Shift + I）输出每个文件的同步决策、分支号与耗时明细',
            checked: this.plugin.settings.debugMode || false
        });
        debugToggle.input.addEventListener('change', async () => {
            const value = debugToggle.input.checked;
            this.plugin.settings.debugMode = value;
            logger.setDebugEnabled(value);
            await this.plugin.saveSettings();
            if (value) {
                new Notice('调试模式已启用，请打开开发者控制台（Ctrl/Cmd+Shift+I）查看日志');
            } else {
                new Notice('调试模式已关闭');
            }
        });

        return snapSummaryEl;
    }

    // ================================================================
    // Tab 3: 常见问题（原生 <details> 手风琴）
    // ================================================================
    private renderFaqTab(container: HTMLElement): void {
        const toolbar = container.createDiv({ cls: 'mp-faq-toolbar' });
        toolbar.createEl('p', { text: '支持直接按 Cmd/Ctrl + F 检索折叠内容，点击展开对应解答。' });

        const toggleAllBtn = toolbar.createEl('button', {
            cls: 'mp-btn mp-toggle-all',
            attr: { type: 'button', 'aria-expanded': 'false' }
        });
        toggleAllBtn.createSpan({ cls: 'label-expand', text: '展开全部' });
        toggleAllBtn.createSpan({ cls: 'label-collapse', text: '收起全部' });

        const faqList = container.createEl('section', { cls: 'mp-faq-list' });

        this.addFaqDetails(faqList, '提示连接失败或 CORS 错误时如何排查？', true, (body) => {
            body.createEl('p', { text: '常见原因有两个：一是存储桶未配置跨域（CORS），二是子账号密钥缺少列举与读取权限。' });
            const p2 = body.createEl('p');
            p2.appendText('请确保在云存储控制台的 CORS 规则中允许 ');
            p2.createEl('code', { text: 'GET' });
            p2.appendText('、');
            p2.createEl('code', { text: 'HEAD' });
            p2.appendText(' 方法，并放行 ');
            p2.createEl('code', { text: 'app://obsidian.md' });
            p2.appendText('（或 ');
            p2.createEl('code', { text: '*' });
            p2.appendText('）；子账号只需授予最小只读权限：');
            body.createEl('pre', { text: 's3:ListBucket\ns3:GetObject' });
        });

        this.addFaqDetails(faqList, '「云端路径前缀」和「本地同步文件夹」有什么区别？', false, (body) => {
            const p1 = body.createEl('p');
            p1.createEl('strong', { text: '云端路径前缀' });
            p1.appendText('决定从存储桶的哪个目录读取。例如存储桶内有 ');
            p1.createEl('code', { text: 'mpclipper/' });
            p1.appendText(' 和 ');
            p1.createEl('code', { text: 'images/' });
            p1.appendText('，填写 ');
            p1.createEl('code', { text: 'mpclipper/' });
            p1.appendText(' 后只会拉取该目录下的 ');
            p1.createEl('code', { text: '.md' });
            p1.appendText(' 文件。');

            const p2 = body.createEl('p');
            p2.createEl('strong', { text: '本地同步文件夹' });
            p2.appendText('决定拉取后存放在 Obsidian 仓库的哪个目录。建议单独建一个收集箱目录（如 ');
            p2.createEl('code', { text: 'Inbox/MpClipper' });
            p2.appendText('），并在「同步与连接」中核对实时路径预览。');
        });

        this.addFaqDetails(faqList, '在本地编辑或移动同步后的文档，会被云端覆盖或重复下载吗？', false, (body) => {
            body.createEl('p', {
                text: '不会。插件严格保护本地数据：留在同步文件夹内的已有文档永不被覆盖；当你把同步好的文章移入工作区其他目录或删除后，快照仍会记住该文档，后续增量同步不会重复拉回。'
            });
        });

        this.addFaqDetails(faqList, '网络中断导致部分文档下载失败怎么办？', false, (body) => {
            const p = body.createEl('p');
            p.appendText('单文件下载失败会自动进行最多 3 次指数退避重试；若仍失败，该文档不会被记入已同步快照，而会登记到 ');
            p.createEl('code', { text: 'failedKeys' });
            p.appendText('，在下次同步时自动优先重试。');
        });

        this.addFaqDetails(faqList, '什么时候需要「重置同步快照」？', false, (body) => {
            body.createEl('p', {
                text: '当你误删了某批此前同步过的剪藏、且希望把云端全部缺失文档重新拉回收集箱时，可在「高级与备份」中重置快照。重拉过程依然不会覆盖收集箱里已经存在的本地文档。'
            });
        });

        const syncToggleAllState = () => {
            const items = faqList.querySelectorAll(':scope > details');
            const allOpen = Array.prototype.every.call(items, (d: HTMLDetailsElement) => d.open);
            toggleAllBtn.setAttribute('aria-expanded', String(allOpen));
        };

        toggleAllBtn.addEventListener('click', () => {
            const shouldExpand = toggleAllBtn.getAttribute('aria-expanded') !== 'true';
            faqList.querySelectorAll(':scope > details').forEach((el) => {
                (el as HTMLDetailsElement).open = shouldExpand;
            });
            syncToggleAllState();
        });

        faqList.addEventListener('toggle', syncToggleAllState, { capture: true });
        syncToggleAllState();
    }

    // ================================================================
    // 组件构造辅助方法
    // ================================================================
    private createMetricItem(parent: HTMLElement, label: string, value: string): HTMLElement {
        const item = parent.createDiv({ cls: 'mp-metric' });
        item.createSpan({ cls: 'mp-metric-label', text: label });
        return item.createSpan({ cls: 'mp-metric-value', text: value });
    }

    private createValidatedInputRow(
        parent: HTMLElement,
        opts: {
            id: string;
            label: string;
            desc: string;
            placeholder: string;
            value: string;
            type: 'text' | 'url' | 'password';
            required: boolean;
            isSecret?: boolean;
            errorText?: string;
        }
    ): { row: HTMLElement; input: HTMLInputElement; descEl: HTMLElement } {
        const row = parent.createDiv({ cls: 'mp-row' });
        const info = row.createDiv({ cls: 'mp-row-info' });
        info.createEl('label', { cls: 'mp-row-label', text: opts.label, attr: { for: opts.id } });
        const hintId = `${opts.id}-hint`;
        const descEl = info.createSpan({ cls: 'mp-row-desc', text: opts.desc, attr: { id: hintId } });

        const ctrl = row.createDiv({ cls: 'mp-row-control' });
        const wrap = ctrl.createDiv({ cls: 'mp-input-wrap' });
        const errId = `${opts.id}-error`;

        const inputAttr: Record<string, string> = {
            id: opts.id,
            type: opts.type,
            placeholder: opts.placeholder,
            autocomplete: 'off',
            spellcheck: 'false',
            'aria-describedby': hintId
        };
        if (opts.required) {
            inputAttr.required = '';
        }
        if (opts.errorText) {
            inputAttr['data-error'] = errId;
        }

        const input = wrap.createEl('input', {
            cls: opts.isSecret ? 'mp-input has-suffix' : 'mp-input',
            attr: inputAttr
        });
        input.value = opts.value || '';

        if (opts.isSecret) {
            const toggleBtn = wrap.createEl('button', {
                cls: 'mp-input-suffix-btn',
                attr: { type: 'button', 'aria-label': '显示访问密钥密文', 'aria-pressed': 'false' }
            });
            toggleBtn.innerHTML = MainSettingTab.ICON_EYE_OPEN;
            toggleBtn.addEventListener('click', () => {
                const show = input.type === 'password';
                input.type = show ? 'text' : 'password';
                toggleBtn.innerHTML = show ? MainSettingTab.ICON_EYE_CLOSED : MainSettingTab.ICON_EYE_OPEN;
                toggleBtn.setAttribute('aria-pressed', String(show));
                toggleBtn.setAttribute('aria-label', show ? '隐藏访问密钥密文' : '显示访问密钥密文');
            });
        }

        if (opts.errorText) {
            ctrl.createDiv({
                cls: 'mp-field-error',
                text: opts.errorText,
                attr: { id: errId }
            });
        }

        return { row, input, descEl };
    }

    private createSwitchRow(
        parent: HTMLElement,
        opts: { id: string; label: string; desc: string; checked: boolean }
    ): { row: HTMLElement; input: HTMLInputElement } {
        const row = parent.createDiv({ cls: 'mp-row' });
        const info = row.createDiv({ cls: 'mp-row-info' });
        info.createEl('label', { cls: 'mp-row-label', text: opts.label, attr: { for: opts.id } });
        info.createSpan({ cls: 'mp-row-desc', text: opts.desc });

        const ctrl = row.createDiv({ cls: 'mp-row-control is-inline' });
        const input = ctrl.createEl('input', {
            cls: 'mp-switch',
            attr: { type: 'checkbox', id: opts.id }
        });
        input.checked = opts.checked;

        return { row, input };
    }

    private createSliderRow(
        parent: HTMLElement,
        opts: {
            id: string;
            label: string;
            desc: string;
            min: number;
            max: number;
            step: number;
            value: number;
            formatValue: (v: number) => string;
        }
    ): { row: HTMLElement; input: HTMLInputElement; valueEl: HTMLElement } {
        const row = parent.createDiv({ cls: 'mp-row' });
        const info = row.createDiv({ cls: 'mp-row-info' });
        info.createEl('label', { cls: 'mp-row-label', text: opts.label, attr: { for: opts.id } });
        info.createSpan({ cls: 'mp-row-desc', text: opts.desc });

        const ctrl = row.createDiv({ cls: 'mp-row-control' });
        const wrap = ctrl.createDiv({ cls: 'mp-slider-wrap' });
        const input = wrap.createEl('input', {
            cls: 'mp-slider',
            attr: {
                type: 'range',
                id: opts.id,
                min: String(opts.min),
                max: String(opts.max),
                step: String(opts.step)
            }
        });
        input.value = String(opts.value);
        const valueEl = wrap.createSpan({ cls: 'mp-slider-val', text: opts.formatValue(opts.value) });

        return { row, input, valueEl };
    }

    private addFaqDetails(
        parent: HTMLElement,
        question: string,
        openByDefault: boolean,
        buildBody: (bodyEl: HTMLElement) => void
    ): void {
        const details = parent.createEl('details');
        if (openByDefault) {
            details.open = true;
        }
        details.createEl('summary', { text: question });
        const body = details.createDiv({ cls: 'mp-faq-body' });
        buildBody(body);
    }

    // ================================================================
    // 导出 / 备份 / 导入逻辑
    // ================================================================
    private buildExportPayload(): DocumentSyncerSettings {
        const copy = JSON.parse(JSON.stringify(this.plugin.settings)) as DocumentSyncerSettings;
        if (this.redactSecretsOnExport && copy.s3AccessSecret) {
            copy.s3AccessSecret = MainSettingTab.REDACTED_SECRET;
        }
        return copy;
    }

    private async onCopyConfig(): Promise<void> {
        try {
            const jsonString = JSON.stringify(this.buildExportPayload(), null, 2);
            if (!navigator.clipboard?.writeText) {
                new Notice('当前环境不支持剪贴板写入，请使用「保存备份文件」');
                return;
            }
            await navigator.clipboard.writeText(jsonString);
            new Notice(
                this.redactSecretsOnExport
                    ? '已复制脱敏配置 JSON 到剪贴板（已隐藏 Secret Key）'
                    : '已复制完整配置 JSON 到剪贴板（包含密钥，请妥善保管）'
            );
        } catch (error) {
            logger.error('SettingTab', '复制配置失败:', error);
            new Notice('复制配置失败，请尝试使用「保存备份文件」');
        }
    }

    private async onBackupToFile(): Promise<void> {
        try {
            const jsonString = JSON.stringify(this.buildExportPayload(), null, 2);
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            const filename = `mpclipper-sync-backup-${timestamp}.json`;

            await this.app.vault.adapter.write(filename, jsonString);

            new Notice(
                this.redactSecretsOnExport
                    ? `脱敏配置已备份到: ${filename}`
                    : `完整配置已备份到: ${filename}\n请妥善保管此文件，其中包含敏感密钥。`
            );
        } catch (error) {
            logger.error('SettingTab', '备份配置失败:', error);
            new Notice('备份配置失败，请检查控制台获取更多信息。');
        }
    }

    private onImport(): void {
        new ImportConfigModal(this.app, (jsonString) => {
            void this.applyImport(jsonString);
        }).open();
    }

    private async applyImport(jsonString: string): Promise<void> {
        try {
            const importedSettings = JSON.parse(jsonString);
            const validationError = validateImportedSettingsObject(importedSettings);
            if (validationError) {
                new Notice(`配置验证失败：${validationError}`);
                return;
            }

            const currentSettings = this.plugin.settings;
            const prevAutoSync = currentSettings.autoSync;
            const prevInterval = currentSettings.autoSyncInterval;

            for (const key in importedSettings) {
                if (!Object.prototype.hasOwnProperty.call(importedSettings, key)) continue;
                const typedKey = key as keyof DocumentSyncerSettings;

                if (typedKey === 's3AccessSecret' && importedSettings[typedKey] === MainSettingTab.REDACTED_SECRET) {
                    // 导入脱敏备份时保留本地已有密钥
                    continue;
                }
                if (typedKey === 'lastSyncTimestamp' || typedKey === 'lastSyncTime') {
                    if (!currentSettings[typedKey] || currentSettings[typedKey] === 0) {
                        Object.assign(currentSettings, { [typedKey]: importedSettings[typedKey] });
                    }
                } else if (typedKey === 'storageType') {
                    Object.assign(currentSettings, { [typedKey]: importedSettings[typedKey] });
                } else if (typedKey === 's3Endpoint' && !('storageType' in importedSettings)) {
                    Object.assign(currentSettings, { [typedKey]: importedSettings[typedKey] });
                    if (
                        typeof importedSettings[typedKey] === 'string' &&
                        importedSettings[typedKey].toLowerCase().includes('minio')
                    ) {
                        currentSettings.storageType = 'minio';
                    }
                } else if (typedKey in currentSettings) {
                    Object.assign(currentSettings, { [typedKey]: importedSettings[typedKey] });
                }
            }

            logger.setDebugEnabled(currentSettings.debugMode || false);
            await this.plugin.saveSettings();

            if (currentSettings.autoSync !== prevAutoSync || currentSettings.autoSyncInterval !== prevInterval) {
                if (currentSettings.autoSync) {
                    this.plugin.restartAutoSync();
                } else {
                    this.plugin.stopAutoSync();
                }
            }

            this.activeTab = 'general';
            this.display();
            new Notice('配置导入成功！');
        } catch (error) {
            logger.error('SettingTab', '导入配置失败:', error);
            new Notice('导入失败：无效的 JSON 格式或数据不匹配。');
        }
    }

    // ================================================================
    // 格式化辅助
    // ================================================================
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
}
