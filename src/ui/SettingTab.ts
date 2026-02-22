/**
 * 插件设置页面
 * 提供插件配置界面
 */

import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import DocumentSyncerPlugin from '../../main';
import { S3ApiClient } from '../storage';
import { DocumentSyncerSettings, StorageType } from '../types';
import { ConflictAction } from '../core/types';
import { ImportConfigModal } from './ImportConfigModal';
import { ResetSyncTimestampModal } from './ResetSyncTimestampModal';
import { logger } from '../Logger';

export class MainSettingTab extends PluginSettingTab {
    plugin: DocumentSyncerPlugin;

    constructor(app: App, plugin: DocumentSyncerPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    private static readonly ICON_SETTINGS = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>';
    private static readonly ICON_HELP = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>';

    display(): void {
        const { containerEl } = this;
        containerEl.empty();
        containerEl.addClass('mpclipper-sync-settings');

        // --- Plugin Header ---
        const header = containerEl.createDiv('plugin-header');
        const titleRow = header.createDiv({ cls: 'plugin-header-title-row' });
        titleRow.createEl('h1', { text: 'MpClipper Sync' });
        titleRow.createEl('span', { text: 'v' + this.plugin.manifest.version, cls: 'plugin-version-badge' });
        header.createEl('p', { text: '从云端对象存储同步 Markdown 文档到 Obsidian' });

        // --- Tab Navigation ---
        const navContainer = containerEl.createDiv('nav-container');
        const settingsButton = navContainer.createEl('button', { cls: 'nav-button active' });
        settingsButton.innerHTML = MainSettingTab.ICON_SETTINGS + '<span>配置</span>';
        const faqButton = navContainer.createEl('button', { cls: 'nav-button' });
        faqButton.innerHTML = MainSettingTab.ICON_HELP + '<span>常见问题</span>';

        // --- Content Container ---
        const contentContainer = containerEl.createDiv('content-container');

        const clearContent = () => contentContainer.empty();
        const setActiveTab = (button: HTMLButtonElement) => {
            settingsButton.removeClass('active');
            faqButton.removeClass('active');
            button.addClass('active');
        };

        settingsButton.onClickEvent(() => {
            clearContent();
            setActiveTab(settingsButton);
            this.displaySettings(contentContainer);
        });

        faqButton.onClickEvent(() => {
            clearContent();
            setActiveTab(faqButton);
            this.displayFaq(contentContainer);
        });

        // Display default tab
        this.displaySettings(contentContainer);
    }
    
    private createSettingsGroup(containerEl: HTMLElement, title: string): HTMLElement {
        const group = containerEl.createDiv({ cls: 'settings-group' });
        group.createDiv({ cls: 'settings-group-title', text: title });
        return group;
    }

    displaySettings(containerEl: HTMLElement): void {
        containerEl.empty();

        // ── 连接配置 ──
        const connectionGroup = this.createSettingsGroup(containerEl, '连接配置');

        let regionSetting: Setting | null = null;

        new Setting(connectionGroup)
            .setName('存储类型')
            .setDesc('选择对象存储类型')
            .addDropdown(dropdown => dropdown
                .addOption('s3', 'AWS S3/其他S3兼容服务')
                .addOption('aliyun', '阿里云 OSS')
                .addOption('tencent', '腾讯云 COS')
                .addOption('minio', 'MinIO')
                .setValue(this.plugin.settings.storageType)
                .onChange(async (value: string) => {
                    this.plugin.settings.storageType = value as StorageType;
                    await this.plugin.saveSettings();
                    if (regionSetting) {
                        if (value === 'minio') {
                            regionSetting.settingEl.hide();
                        } else {
                            regionSetting.settingEl.show();
                        }
                    }
                }));

        new Setting(connectionGroup)
            .setName('S3 桶名称')
            .setDesc('存储文档的 S3 桶名称')
            .addText(text => text
                .setPlaceholder('my-documents-bucket')
                .setValue(this.plugin.settings.s3BucketName)
                .onChange(async (value) => {
                    this.plugin.settings.s3BucketName = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(connectionGroup)
            .setName('S3 端点')
            .setDesc('S3 服务的端点 URL')
            .addText(text => text
                .setPlaceholder('https://s3.amazonaws.com')
                .setValue(this.plugin.settings.s3Endpoint)
                .onChange(async (value) => {
                    this.plugin.settings.s3Endpoint = value;
                    await this.plugin.saveSettings();
                }));

        regionSetting = new Setting(connectionGroup)
            .setName('区域')
            .setDesc('S3 区域（如 us-east-1）')
            .addText(text => text
                .setPlaceholder('us-east-1')
                .setValue(this.plugin.settings.s3Region)
                .onChange(async (value) => {
                    this.plugin.settings.s3Region = value;
                    await this.plugin.saveSettings();
                }));

        if (this.plugin.settings.storageType === 'minio') {
            regionSetting.settingEl.hide();
        }

        new Setting(connectionGroup)
            .setName('访问密钥 ID')
            .setDesc('S3 访问密钥 ID')
            .addText(text => text
                .setPlaceholder('AKIAIOSFODNN7EXAMPLE')
                .setValue(this.plugin.settings.s3AccessKey)
                .onChange(async (value) => {
                    this.plugin.settings.s3AccessKey = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(connectionGroup)
            .setName('访问密钥密文')
            .setDesc('S3 访问密钥密文')
            .addText(text => {
                const textEl = text.inputEl as HTMLInputElement;
                textEl.type = 'password';

                const toggleBtn = textEl.parentElement!.createEl('button', {
                    cls: 'password-toggle-btn',
                    attr: { 'aria-label': '显示/隐藏密码', type: 'button' },
                });
                toggleBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
                toggleBtn.addEventListener('click', () => {
                    const isPassword = textEl.type === 'password';
                    textEl.type = isPassword ? 'text' : 'password';
                    toggleBtn.innerHTML = isPassword
                        ? '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>'
                        : '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
                });

                return text
                    .setPlaceholder('访问密钥密文')
                    .setValue(this.plugin.settings.s3AccessSecret)
                    .onChange(async (value: string) => {
                        this.plugin.settings.s3AccessSecret = value;
                        await this.plugin.saveSettings();
                    });
            });

        // ── 同步设置 ──
        const syncGroup = this.createSettingsGroup(containerEl, '同步设置');

        new Setting(syncGroup)
            .setName('同步文件夹')
            .setDesc('文档将被同步到的文件夹路径')
            .addText(text => text
                .setPlaceholder('文档/同步')
                .setValue(this.plugin.settings.syncFolder)
                .onChange(async (value) => {
                    this.plugin.settings.syncFolder = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(syncGroup)
            .setName('文件路径前缀')
            .setDesc('要同步的文件路径前缀（可选）')
            .addText(text => text
                .setPlaceholder('documents/')
                .setValue(this.plugin.settings.s3FilePath)
                .onChange(async (value) => {
                    this.plugin.settings.s3FilePath = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(syncGroup)
            .setName('按日期分组')
            .setDesc('开启后，将根据文件在对象存储中的原始路径创建子文件夹。')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.groupByDate)
                .onChange(async (value) => {
                    this.plugin.settings.groupByDate = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(syncGroup)
            .setName('冲突处理策略')
            .setDesc('当本地和远端文件都有修改时的处理方式')
            .addDropdown(dropdown => dropdown
                .addOption('keep_newer', '保留较新版本')
                .addOption('keep_remote', '始终保留远端版本')
                .addOption('skip', '跳过冲突文件')
                .setValue(this.plugin.settings.conflictAction || 'keep_newer')
                .onChange(async (value: string) => {
                    this.plugin.settings.conflictAction = value as ConflictAction;
                    await this.plugin.saveSettings();
                }));

        // ── 自动同步 ──
        const autoSyncGroup = this.createSettingsGroup(containerEl, '自动同步');

        new Setting(autoSyncGroup)
            .setName('自动同步')
            .setDesc('启用自动同步')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.autoSync)
                .onChange(async (value) => {
                    this.plugin.settings.autoSync = value;
                    await this.plugin.saveSettings();
                    if (value) {
                        this.plugin.startAutoSync();
                    } else {
                        this.plugin.stopAutoSync();
                    }
                }));

        new Setting(autoSyncGroup)
            .setName('自动同步间隔')
            .setDesc('自动同步的间隔时间（分钟）')
            .addSlider(slider => slider
                .setLimits(5, 120, 5)
                .setValue(this.plugin.settings.autoSyncInterval)
                .setDynamicTooltip()
                .onChange(async (value) => {
                    this.plugin.settings.autoSyncInterval = value;
                    await this.plugin.saveSettings();
                    if (this.plugin.settings.autoSync) {
                        this.plugin.restartAutoSync();
                    }
                }));

        new Setting(autoSyncGroup)
            .setName('上次同步')
            .setDesc('上次成功同步的时间')
            .addText(text => text
                .setValue(this.plugin.settings.lastSyncTime || '从未同步')
                .setDisabled(true))
            .addButton(button => button
                .setButtonText('重置')
                .setTooltip('手动设置同步起始时间')
                .onClick(() => {
                    new ResetSyncTimestampModal(this.app, async (newTimestamp) => {
                        this.plugin.settings.lastSyncTimestamp = newTimestamp;
                        this.plugin.settings.lastSyncTime = new Date(newTimestamp).toLocaleString();
                        await this.plugin.saveSettings();
                        this.display();
                        new Notice('同步起始时间已成功重置！');
                    }).open();
                }));

        if (this.plugin.settings.lastSyncTimestamp > 0) {
            new Setting(autoSyncGroup)
                .setName('上次同步时间戳')
                .setDesc('上次同步的时间戳（毫秒）')
                .addText(text => text
                    .setValue(this.plugin.settings.lastSyncTimestamp.toString())
                    .setDisabled(true));
        }

        // ── 操作 ──
        const actionGroup = this.createSettingsGroup(containerEl, '操作');

        new Setting(actionGroup)
            .setName('测试连接')
            .setDesc('测试与服务的连接')
            .addButton(button => button
                .setButtonText('测试')
                .onClick(async () => {
                    button.setButtonText('测试中...');
                    button.setDisabled(true);
                    try {
                        const s3Client = new S3ApiClient(this.plugin.settings);
                        const success = await s3Client.testConnection();
                        if (success) {
                            new Notice('S3 连接成功！');
                        } else {
                            new Notice('S3 连接失败，请检查配置信息');
                        }
                    } finally {
                        button.setButtonText('测试');
                        button.setDisabled(false);
                    }
                }));

        new Setting(actionGroup)
            .setName('立即同步')
            .setDesc('立即从服务器同步文档')
            .addButton(button => button
                .setButtonText('同步')
                .setCta()
                .onClick(async () => {
                    button.setButtonText('同步中...');
                    button.setDisabled(true);
                    try {
                        await this.plugin.syncDocuments();
                    } finally {
                        button.setButtonText('同步');
                        button.setDisabled(false);
                    }
                }));

        // ── 高级设置 ──
        const advancedGroup = this.createSettingsGroup(containerEl, '高级设置');

        new Setting(advancedGroup)
            .setName('调试模式')
            .setDesc('启用后在控制台输出详细日志，用于排查同步问题。开启后请在开发者控制台查看日志。')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.debugMode || false)
                .onChange(async (value) => {
                    this.plugin.settings.debugMode = value;
                    logger.setDebugEnabled(value);
                    await this.plugin.saveSettings();
                    if (value) {
                        new Notice('调试模式已启用，请打开开发者控制台（Ctrl/Cmd+Shift+I）查看日志');
                    } else {
                        new Notice('调试模式已关闭');
                    }
                }));

        new Setting(advancedGroup)
            .setName('备份/恢复配置')
            .setDesc('通过导出和导入JSON配置，快速备份和恢复您的设置。')
            .addButton(button => button
                .setButtonText('备份当前配置')
                .onClick(() => this.onBackup()))
            .addButton(button => button
                .setButtonText('从剪贴板导入')
                .onClick(() => this.onImport())
                .setWarning());

        new Setting(advancedGroup)
            .setName('重置同步快照')
            .setDesc('清除同步快照，下次同步时将重新进行全量同步（不会覆盖已存在的本地文件）')
            .addButton(button => button
                .setButtonText('重置')
                .setWarning()
                .onClick(async () => {
                    await this.plugin.resetSyncState();
                    await this.plugin.saveSettings();
                    this.display();
                }));

        // ── 支持与联系 ──
        const supportGroup = this.createSettingsGroup(containerEl, '支持与联系');

        const bannerContainer = supportGroup.createDiv({ cls: 'mp-support-banner-container' });
        bannerContainer.createEl('img', {
            attr: {
                src: 'https://res.cloudinary.com/dwal1nlws/image/upload/v1751077342/rasbz7k3x8maw8hgmoz6.bmp'
            },
            cls: 'mp-support-banner-image'
        });
    }

    private createFaqItem(containerEl: HTMLElement, question: string, buildAnswer: (answerEl: HTMLElement) => void): void {
        const item = containerEl.createDiv({ cls: 'faq-accordion' });
        const header = item.createDiv({ cls: 'faq-accordion-header' });
        header.createSpan({ text: question, cls: 'faq-accordion-question' });
        const chevron = header.createSpan({ cls: 'faq-accordion-chevron' });
        chevron.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>';

        const body = item.createDiv({ cls: 'faq-accordion-body' });
        buildAnswer(body);

        header.addEventListener('click', () => {
            item.toggleClass('is-open', !item.hasClass('is-open'));
        });
    }

    displayFaq(containerEl: HTMLElement): void {
        containerEl.empty();

        const faqIntro = containerEl.createDiv({ cls: 'faq-intro' });
        faqIntro.createEl('p', { text: '以下是使用过程中最常见的问题，点击展开查看详细解答。' });

        this.createFaqItem(containerEl, '提示连接失败需要怎么做？', (el) => {
            const p1a = el.createEl('p');
            p1a.createEl('strong', { text: '原因一：检查图床 CORS 跨域配置' });
            p1a.appendText('，缤纷云的跨域配置如下：');
            el.createEl('img', {
                attr: { src: 'https://res.cloudinary.com/dwal1nlws/image/upload/v1751080692/yrcg2nojpjdm862tnt4p.jpg' },
                cls: 'faq-image'
            });
            const p1b = el.createEl('p');
            p1b.createEl('strong', { text: '原因二：检查子用户权限' });
            p1b.appendText('，缤纷云的子用户权限配置如下：');
            el.createEl('img', {
                attr: { src: 'https://res.cloudinary.com/dwal1nlws/image/upload/v1751080843/ei7orbw7oxgroiuf16sy.jpg' },
                cls: 'faq-image'
            });
        });

        this.createFaqItem(containerEl, '【文件路径前缀】和【同步文件夹】有什么区别？', (el) => {
            const p1 = el.createEl('p');
            p1.appendText('【文件路径前缀】是指从 S3 中同步的路径，例如 S3 存储桶中有两个文件夹 ');
            p1.createEl('code', { text: 'mpclipper' });
            p1.appendText('、');
            p1.createEl('code', { text: 'obclipper' });
            p1.appendText('。你选择的路径前缀是 ');
            p1.createEl('code', { text: 'obclipper' });
            p1.appendText('，则只会同步 ');
            p1.createEl('code', { text: 'obclipper' });
            p1.appendText(' 文件夹下的内容到你的 Obsidian 仓库中。');

            const p2 = el.createEl('p');
            p2.appendText('【同步文件夹】是指你要把 S3 中的内容同步到你 Obsidian 仓库中的哪个文件夹下，我建议单独设置一个同步文件夹，例如 ');
            p2.createEl('code', { text: 'obclipper' });
            p2.appendText('、');
            p2.createEl('code', { text: 'docsync' });
            p2.appendText(' 等。');
        });

        this.createFaqItem(containerEl, '重置或重装后重新同步会覆盖本地文件吗？', (el) => {
            el.createEl('p', { text: '基于尊重用户数据的原则，当本地文件存在时，会跳过该文件的同步。如果你就是想全量拉取一份到本地，可以更改【同步文件夹】。' });
            el.createEl('p', { text: '事实上，我个人倾向于将剪藏文件夹作为一个单纯的【收集箱】，只负责采集数据的中转站，当你需要处理文档时，移动文档到你的【工作区】吧。' });
        });
    }

    /**
     * 备份当前配置到文件
     */
    async onBackup() {
        try {
            // 1. 创建设置的深拷贝，避免直接修改原始设置
            const backupSettings = JSON.parse(JSON.stringify(this.plugin.settings));
            
            // 2. 转换为格式化的 JSON 字符串
            const jsonString = JSON.stringify(backupSettings, null, 2);
            
            // 3. 生成带时间戳的文件名
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            const filename = `mpclipper-sync-backup-${timestamp}.json`;
            
            // 4. 使用 Vault Adapter 写入文件
            await this.app.vault.adapter.write(filename, jsonString);
            
            new Notice(`✅ 配置已成功备份到: ${filename}\n请妥善保管此文件，它可能包含敏感信息。`);
        } catch (error) {
            logger.error('SettingTab', '备份配置失败:', error);
            new Notice('❌ 备份配置失败，请检查控制台获取更多信息。');
        }
    }

    /**
     * 验证导入的配置数据
     * @param data 解析后的配置对象
     * @returns 错误信息字符串，或 null 表示验证通过
     */
    private validateImportedSettings(data: unknown): string | null {
        if (typeof data !== 'object' || data === null) {
            return '配置必须是一个对象';
        }
        const obj = data as Record<string, unknown>;

        const validStorageTypes = ['s3', 'aliyun', 'tencent', 'minio'];
        if ('storageType' in obj && !validStorageTypes.includes(obj.storageType as string)) {
            return `storageType 无效，必须是: ${validStorageTypes.join(', ')}`;
        }

        const validConflictActions = ['keep_newer', 'keep_remote', 'skip'];
        if ('conflictAction' in obj && !validConflictActions.includes(obj.conflictAction as string)) {
            return `conflictAction 无效，必须是: ${validConflictActions.join(', ')}`;
        }

        const numericFields = ['autoSyncInterval', 'concurrentDownloads'];
        for (const field of numericFields) {
            if (field in obj) {
                const val = obj[field];
                if (typeof val !== 'number' || val <= 0 || !isFinite(val)) {
                    return `${field} 必须是一个正数`;
                }
            }
        }

        const stringFields = ['s3BucketName', 's3Endpoint', 's3Region', 's3AccessKey', 's3AccessSecret', 'syncFolder', 's3FilePath'];
        for (const field of stringFields) {
            if (field in obj && typeof obj[field] !== 'string') {
                return `${field} 必须是字符串类型`;
            }
        }

        return null;
    }

    /**
     * 从剪贴板导入配置
     */
    async onImport() {
        new ImportConfigModal(this.app, (jsonString) => {
            this.applyImport(jsonString);
        }).open();
    }
    
    /**
     * 应用导入的配置
     * @param jsonString 包含配置的 JSON 字符串
     */
    private async applyImport(jsonString: string) {
        try {
            const importedSettings = JSON.parse(jsonString);
            const validationError = this.validateImportedSettings(importedSettings);
            if (validationError) {
                new Notice(`❌ 配置验证失败：${validationError}`);
                return;
            }
            const currentSettings = this.plugin.settings;
            
            // 智能合并
            for (const key in importedSettings) {
                if (Object.prototype.hasOwnProperty.call(importedSettings, key)) {
                    const typedKey = key as keyof DocumentSyncerSettings;
                    if (typedKey === 'lastSyncTimestamp' || typedKey === 'lastSyncTime') {
                        if (!currentSettings[typedKey] || currentSettings[typedKey] === 0) {
                            Object.assign(currentSettings, { [typedKey]: importedSettings[typedKey] });
                        }
                    } 
                    // 特殊处理 storageType，如果导入的配置中有则使用，否则根据 endpoint 判断
                    else if (typedKey === 'storageType') {
                        Object.assign(currentSettings, { [typedKey]: importedSettings[typedKey] });
                    }
                    // 兼容旧版本配置，如果没有 storageType 字段，则根据 endpoint 判断是否为 minio
                    else if (typedKey === 's3Endpoint' && !('storageType' in importedSettings)) {
                        Object.assign(currentSettings, { [typedKey]: importedSettings[typedKey] });
                        // 如果 endpoint 包含 minio 关键词，则设置为 minio 类型
                        if (importedSettings[typedKey] && importedSettings[typedKey].toLowerCase().includes('minio')) {
                            currentSettings.storageType = 'minio';
                        }
                    }
                    else if (typedKey in currentSettings) {
                        Object.assign(currentSettings, { [typedKey]: importedSettings[typedKey] });
                    }
                }
            }
            
            await this.plugin.saveSettings();
            this.display(); // 刷新设置页面
            new Notice('✅ 配置导入成功！');
            
        } catch (error) {
            logger.error('SettingTab', '导入配置失败:', error);
            new Notice('❌ 导入失败：无效的 JSON 格式或数据不匹配。');
        }
    }
}

