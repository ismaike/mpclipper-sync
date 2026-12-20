/**
 * 插件更新说明弹窗
 * 在插件升级后自动展示一次本版核心改动，支持随时通过命令面板或设置页版本号回看
 */

import { App, Modal, setIcon } from 'obsidian';
import { getReleaseNote, RELEASE_NOTES, ReleaseNoteEntry } from '../releaseNotes';

export interface ReleaseNotesModalOptions {
    currentVersion: string;
    previousVersion?: string;
    showReleaseNotes: boolean;
    onToggleAutoShow: (enabled: boolean) => void;
    onOpenSyncCenter: () => void;
}

export class ReleaseNotesModal extends Modal {
    private options: ReleaseNotesModalOptions;

    constructor(app: App, options: ReleaseNotesModalOptions) {
        super(app);
        this.options = options;
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('mpclipper-release-notes-modal');

        const note = getReleaseNote(this.options.currentVersion);

        // 1. 标题与版本信息
        const headerEl = contentEl.createDiv({ cls: 'mp-rn-header' });
        const titleRow = headerEl.createDiv({ cls: 'mp-rn-title-row' });
        const titleIcon = titleRow.createSpan({ cls: 'mp-rn-title-icon', attr: { 'aria-hidden': 'true' } });
        setIcon(titleIcon, 'sparkles');
        titleRow.createEl('h2', { text: `MpClipper Sync v${note.version} 更新说明` });

        const metaText = this.options.previousVersion
            ? `已从 v${this.options.previousVersion} 升级 · 发布于 ${note.date}`
            : `发布于 ${note.date}`;
        headerEl.createDiv({ cls: 'mp-rn-meta', text: metaText });

        contentEl.createEl('p', { cls: 'mp-rn-summary', text: note.summary });

        // 2. 当前版本分组亮点
        const bodyEl = contentEl.createDiv({ cls: 'mp-rn-body' });
        this.renderNoteSections(bodyEl, note);

        // 3. 更早版本记录（可折叠）
        const olderNotes = RELEASE_NOTES.filter((entry) => entry.version !== note.version);
        if (olderNotes.length > 0) {
            const historyDetails = bodyEl.createEl('details', { cls: 'mp-rn-history' });
            historyDetails.createEl('summary', { text: '查看更早版本记录' });
            const historyInner = historyDetails.createDiv({ cls: 'mp-rn-history-body' });
            for (const older of olderNotes) {
                const block = historyInner.createDiv({ cls: 'mp-rn-older-block' });
                block.createDiv({ cls: 'mp-rn-older-title', text: `v${older.version}（${older.date}）` });
                block.createEl('p', { cls: 'mp-rn-older-summary', text: older.summary });
                const ul = block.createEl('ul', { cls: 'mp-rn-list' });
                for (const section of older.sections) {
                    for (const item of section.items) {
                        ul.createEl('li', { text: item });
                    }
                }
            }
        }

        // 4. 底部开关与操作按钮
        const footerEl = contentEl.createDiv({ cls: 'mp-rn-footer' });

        const autoShowLabel = footerEl.createEl('label', { cls: 'mp-rn-auto-check' });
        const autoShowCb = autoShowLabel.createEl('input', { attr: { type: 'checkbox' } });
        autoShowCb.checked = this.options.showReleaseNotes;
        autoShowLabel.createSpan({ text: '后续版本更新时自动提示' });
        autoShowCb.addEventListener('change', () => {
            this.options.onToggleAutoShow(autoShowCb.checked);
        });

        const actionsEl = footerEl.createDiv({ cls: 'mp-modal-actions' });
        const openCenterBtn = actionsEl.createEl('button', {
            cls: 'mp-btn',
            text: '打开同步中心',
            attr: { type: 'button' }
        });
        openCenterBtn.addEventListener('click', () => {
            this.close();
            this.options.onOpenSyncCenter();
        });

        const okBtn = actionsEl.createEl('button', {
            cls: 'mp-btn mp-btn-primary',
            text: '知道了',
            attr: { type: 'button' }
        });
        okBtn.addEventListener('click', () => this.close());

        requestAnimationFrame(() => okBtn.focus());
    }

    onClose(): void {
        this.contentEl.empty();
    }

    private renderNoteSections(parent: HTMLElement, note: ReleaseNoteEntry): void {
        for (const section of note.sections) {
            const secEl = parent.createDiv({ cls: 'mp-rn-section' });
            const secHead = secEl.createDiv({ cls: 'mp-rn-section-title' });
            const iconSpan = secHead.createSpan({ cls: 'mp-rn-section-icon', attr: { 'aria-hidden': 'true' } });
            setIcon(iconSpan, section.icon);
            secHead.createSpan({ text: section.title });

            const ul = secEl.createEl('ul', { cls: 'mp-rn-list' });
            for (const item of section.items) {
                ul.createEl('li', { text: item });
            }
        }
    }
}
