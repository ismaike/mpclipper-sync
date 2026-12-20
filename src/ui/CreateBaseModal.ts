/**
 * 创建 Obsidian Base (.base) 数据库弹窗
 * 自动分析本地同步文件夹（或本地为空时只读采样云端近 10 篇）的共有属性，确认后生成并打开 .base 文件
 */

import { App, Modal, Notice, TFile, TFolder } from 'obsidian';
import { DocumentSyncerSettings } from '../types';
import {
    discoverBaseProperties,
    generateBaseYaml,
    PropertyDiscoveryResult
} from '../core/BaseGenerator';
import { logger } from '../Logger';

export class CreateBaseModal extends Modal {
    private settings: DocumentSyncerSettings;
    private discovery: PropertyDiscoveryResult | null = null;
    private selectedProps = new Set<string>();
    private baseName = 'MpClipper 数据库';
    private targetFolder = '';
    private includeCardsView = true;
    private includeModifiedTime = true;
    private isClosed = false;

    constructor(app: App, settings: DocumentSyncerSettings) {
        super(app);
        this.settings = settings;
        this.targetFolder = (settings.syncFolder || '').replace(/^\/+|\/+$/g, '');
    }

    onOpen(): void {
        this.isClosed = false;
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('mpclipper-create-base-modal');

        contentEl.createEl('h2', { text: '创建 Obsidian Base 数据库' });

        const loadingWrap = contentEl.createDiv({ cls: 'mp-base-loading' });
        const loadingText = loadingWrap.createEl('p', {
            cls: 'mp-modal-desc',
            text: '正在分析本地同步文件夹中的文档属性...'
        });
        const loadingBar = loadingWrap.createEl('progress', {
            cls: 'mp-base-progress',
            attr: { 'aria-label': '正在分析属性' }
        });
        loadingBar.removeAttribute('value');

        void this.loadDiscovery(loadingText);
    }

    onClose(): void {
        this.isClosed = true;
        this.contentEl.empty();
    }

    private async loadDiscovery(loadingTextEl: HTMLElement): Promise<void> {
        try {
            const result = await discoverBaseProperties(this.app, this.settings, (msg) => {
                if (!this.isClosed) {
                    loadingTextEl.setText(msg);
                }
            });
            if (this.isClosed) return;

            this.discovery = result;
            this.selectedProps.clear();

            // 默认全选所有严格 100% 共有属性；若严格交集为空，回退推荐覆盖率 >= 50% 的高频属性
            if (result.commonProperties.length > 0) {
                for (const p of result.commonProperties) {
                    this.selectedProps.add(p);
                }
            } else if (result.properties.length > 0 && result.docsWithFrontmatter > 0) {
                const half = Math.ceil(result.docsWithFrontmatter / 2);
                for (const prop of result.properties) {
                    if (prop.count >= half) {
                        this.selectedProps.add(prop.name);
                    }
                }
            }

            this.renderForm();
        } catch (error) {
            if (this.isClosed) return;
            logger.error('CreateBaseModal', '分析属性失败:', error);
            this.renderError((error as Error).message || '分析文档属性失败');
        }
    }

    private renderError(message: string): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: '创建 Obsidian Base 数据库' });

        const errBox = contentEl.createDiv({ cls: 'mpclipper-warning is-danger' });
        errBox.createEl('p', { text: message });

        const actions = contentEl.createDiv({ cls: 'mp-modal-actions' });
        const closeBtn = actions.createEl('button', {
            text: '关闭',
            cls: 'mp-btn',
            attr: { type: 'button' }
        });
        closeBtn.addEventListener('click', () => this.close());
        requestAnimationFrame(() => closeBtn.focus());
    }

    private renderForm(): void {
        const result = this.discovery;
        if (!result) return;

        const { contentEl } = this;
        contentEl.empty();

        contentEl.createEl('h2', { text: '创建 Obsidian Base 数据库' });

        // 1. 数据来源摘要说明
        const sourceBox = contentEl.createDiv({
            cls: result.source === 'remote' ? 'mp-base-source is-remote' : 'mp-base-source'
        });
        if (result.source === 'local') {
            sourceBox.createEl('p', {
                text: `数据来源：本地同步文件夹（共扫描 ${result.totalDocsScanned} 篇文档，其中 ${result.docsWithFrontmatter} 篇包含 YAML 属性）`
            });
        } else if (result.totalDocsScanned === 0) {
            sourceBox.createEl('p', {
                text: '本地与云存储均暂无 Markdown 文档，仍可先创建基础数据库框架（包含文件名与修改时间）。'
            });
        } else {
            sourceBox.createEl('p', {
                text: `数据来源：本地暂无文档，已只读采样云存储近 ${result.totalDocsScanned} 篇文档（${result.docsWithFrontmatter} 篇含属性；纯查询，不影响同步记录与快照）`
            });
        }

        // 2. 数据库名称与存放目录
        const pathGrid = contentEl.createDiv({ cls: 'mp-base-path-grid' });

        const nameField = pathGrid.createDiv({ cls: 'mp-base-field' });
        nameField.createEl('label', { text: '数据库名称', attr: { for: 'mp-base-name-input' } });
        const nameInput = nameField.createEl('input', {
            cls: 'mp-base-input',
            attr: {
                id: 'mp-base-name-input',
                type: 'text',
                placeholder: 'MpClipper 数据库'
            }
        });
        nameInput.value = this.baseName;

        const folderField = pathGrid.createDiv({ cls: 'mp-base-field' });
        folderField.createEl('label', { text: '存放目录（留空为库根目录）', attr: { for: 'mp-base-folder-input' } });
        const folderInput = folderField.createEl('input', {
            cls: 'mp-base-input',
            attr: {
                id: 'mp-base-folder-input',
                type: 'text',
                placeholder: '例如 20_MpClipper'
            }
        });
        folderInput.value = this.targetFolder;

        const targetPathNote = contentEl.createDiv({ cls: 'mp-base-path-note' });

        // 3. 共有属性与候选属性勾选区
        const propSection = contentEl.createDiv({ cls: 'mp-base-prop-section' });
        const propHeader = propSection.createDiv({ cls: 'mp-base-prop-header' });
        const propTitleEl = propHeader.createSpan({ cls: 'mp-row-label' });
        const propQuickActions = propHeader.createDiv({ cls: 'mp-base-prop-actions' });

        const btnCommonOnly = propQuickActions.createEl('button', {
            cls: 'mp-link-btn',
            text: '仅选共有',
            attr: { type: 'button' }
        });
        const btnSelectAll = propQuickActions.createEl('button', {
            cls: 'mp-link-btn',
            text: '全选',
            attr: { type: 'button' }
        });
        const btnClearAll = propQuickActions.createEl('button', {
            cls: 'mp-link-btn',
            text: '清空',
            attr: { type: 'button' }
        });

        const propCheckboxes: Array<{ name: string; input: HTMLInputElement }> = [];

        if (result.properties.length === 0) {
            propSection.createDiv({
                cls: 'mp-base-empty-props',
                text: '未检测到 Frontmatter 属性，将默认展示「文件名」与「修改时间」列。'
            });
            propQuickActions.hidden = true;
        } else {
            if (result.commonProperties.length === 0) {
                propSection.createDiv({
                    cls: 'mp-base-prop-tip',
                    text: '所有含属性文档暂无 100% 共有属性，已默认勾选覆盖率 ≥ 50% 的高频属性，可自由调整。'
                });
            }

            const propList = propSection.createDiv({ cls: 'mp-base-prop-list' });
            for (const prop of result.properties) {
                const itemLabel = propList.createEl('label', {
                    cls: prop.isCommon ? 'mp-base-prop-item is-common' : 'mp-base-prop-item'
                });
                const cb = itemLabel.createEl('input', { attr: { type: 'checkbox' } });
                cb.checked = this.selectedProps.has(prop.name);
                itemLabel.createSpan({ cls: 'mp-base-prop-name', text: prop.name });
                itemLabel.createSpan({
                    cls: 'mp-base-prop-ratio',
                    text: prop.isCommon
                        ? `${prop.count}/${prop.totalWithFrontmatter} 共有`
                        : `${prop.count}/${prop.totalWithFrontmatter}`
                });
                cb.addEventListener('change', () => {
                    if (cb.checked) this.selectedProps.add(prop.name);
                    else this.selectedProps.delete(prop.name);
                    refreshPreview();
                });
                propCheckboxes.push({ name: prop.name, input: cb });
            }
        }

        // 4. 视图选项
        const optRow = contentEl.createDiv({ cls: 'mp-base-options' });
        const cardsLabel = optRow.createEl('label', { cls: 'mp-base-opt-check' });
        const cardsCb = cardsLabel.createEl('input', { attr: { type: 'checkbox' } });
        cardsCb.checked = this.includeCardsView;
        cardsLabel.createSpan({ text: '附带「卡片视图」' });

        const mtimeLabel = optRow.createEl('label', { cls: 'mp-base-opt-check' });
        const mtimeCb = mtimeLabel.createEl('input', { attr: { type: 'checkbox' } });
        mtimeCb.checked = this.includeModifiedTime;
        mtimeLabel.createSpan({ text: '显示修改时间列 (file.mtime)' });

        // 5. 可折叠实时 YAML 预览
        const yamlDetails = contentEl.createEl('details', { cls: 'mp-base-yaml-preview' });
        yamlDetails.createEl('summary', { text: '预览生成的 .base YAML' });
        const yamlPre = yamlDetails.createEl('pre');

        // 6. 底部按钮
        const actionsEl = contentEl.createDiv({ cls: 'mp-modal-actions' });
        const cancelBtn = actionsEl.createEl('button', {
            text: '取消',
            cls: 'mp-btn',
            attr: { type: 'button' }
        });
        cancelBtn.addEventListener('click', () => this.close());

        const createBtn = actionsEl.createEl('button', {
            text: '创建并打开',
            cls: 'mp-btn mp-btn-primary',
            attr: { type: 'button' }
        });

        const getTargetFullPath = (): string => {
            const rawName = (this.baseName || '').trim().replace(/[\\/:*?"<>|]/g, '-');
            const cleanName = rawName || 'MpClipper 数据库';
            const fileName = cleanName.endsWith('.base') ? cleanName : `${cleanName}.base`;
            const folder = (this.targetFolder || '').trim().replace(/^\/+|\/+$/g, '');
            return folder ? `${folder}/${fileName}` : fileName;
        };

        const getOrderedSelectedProps = (): string[] => {
            const ordered: string[] = [];
            for (const prop of result.properties) {
                if (this.selectedProps.has(prop.name)) {
                    ordered.push(prop.name);
                }
            }
            return ordered;
        };

        const refreshPreview = () => {
            const orderedSelected = getOrderedSelectedProps();
            propTitleEl.setText(
                `选择数据库列（共有 ${result.commonProperties.length} 个 · 已选 ${orderedSelected.length} 个）`
            );

            const fullPath = getTargetFullPath();
            const existing = this.app.vault.getAbstractFileByPath(fullPath);
            if (existing instanceof TFile) {
                targetPathNote.className = 'mp-base-path-note is-warn';
                targetPathNote.setText(`将覆盖已存在的数据库文件：${fullPath}`);
            } else {
                targetPathNote.className = 'mp-base-path-note';
                targetPathNote.setText(`将创建到：${fullPath}`);
            }

            const yaml = generateBaseYaml({
                syncFolder: this.settings.syncFolder,
                selectedProperties: orderedSelected,
                includeCardsView: this.includeCardsView,
                includeModifiedTime: this.includeModifiedTime
            });
            yamlPre.setText(yaml);
        };

        nameInput.addEventListener('input', () => {
            this.baseName = nameInput.value;
            refreshPreview();
        });
        folderInput.addEventListener('input', () => {
            this.targetFolder = folderInput.value;
            refreshPreview();
        });
        cardsCb.addEventListener('change', () => {
            this.includeCardsView = cardsCb.checked;
            refreshPreview();
        });
        mtimeCb.addEventListener('change', () => {
            this.includeModifiedTime = mtimeCb.checked;
            refreshPreview();
        });

        btnCommonOnly.addEventListener('click', () => {
            this.selectedProps = new Set(result.commonProperties);
            for (const item of propCheckboxes) {
                item.input.checked = this.selectedProps.has(item.name);
            }
            refreshPreview();
        });
        btnSelectAll.addEventListener('click', () => {
            this.selectedProps = new Set(result.properties.map((p) => p.name));
            for (const item of propCheckboxes) {
                item.input.checked = true;
            }
            refreshPreview();
        });
        btnClearAll.addEventListener('click', () => {
            this.selectedProps.clear();
            for (const item of propCheckboxes) {
                item.input.checked = false;
            }
            refreshPreview();
        });

        createBtn.addEventListener('click', async () => {
            createBtn.disabled = true;
            createBtn.setText('创建中...');
            try {
                const fullPath = getTargetFullPath();
                const yaml = generateBaseYaml({
                    syncFolder: this.settings.syncFolder,
                    selectedProperties: getOrderedSelectedProps(),
                    includeCardsView: this.includeCardsView,
                    includeModifiedTime: this.includeModifiedTime
                });

                const targetFile = await this.writeBaseFile(fullPath, yaml);
                this.close();
                await this.app.workspace.getLeaf(false).openFile(targetFile);
                new Notice(`已创建并打开数据库：${fullPath}`);
            } catch (error) {
                logger.error('CreateBaseModal', '创建 .base 文件失败:', error);
                new Notice(`创建数据库失败：${(error as Error).message}`);
                createBtn.disabled = false;
                createBtn.setText('创建并打开');
            }
        });

        refreshPreview();
        requestAnimationFrame(() => createBtn.focus());
    }

    private async writeBaseFile(fullPath: string, content: string): Promise<TFile> {
        const lastSlash = fullPath.lastIndexOf('/');
        if (lastSlash > 0) {
            await this.ensureFolder(fullPath.slice(0, lastSlash));
        }

        const existing = this.app.vault.getAbstractFileByPath(fullPath);
        if (existing instanceof TFile) {
            await this.app.vault.modify(existing, content);
            return existing;
        }
        return await this.app.vault.create(fullPath, content);
    }

    private async ensureFolder(folderPath: string): Promise<void> {
        const existing = this.app.vault.getAbstractFileByPath(folderPath);
        if (existing instanceof TFolder) {
            return;
        }
        const lastSlash = folderPath.lastIndexOf('/');
        if (lastSlash > 0) {
            await this.ensureFolder(folderPath.slice(0, lastSlash));
        }
        try {
            await this.app.vault.createFolder(folderPath);
        } catch (error) {
            const msg = (error as Error).message?.toLowerCase() || '';
            if (!msg.includes('already exists') && !msg.includes('folder exists')) {
                throw error;
            }
        }
    }
}
