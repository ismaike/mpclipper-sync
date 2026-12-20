/**
 * 清空历史同步记录确认弹窗
 * 仅清除 sync-history.json，不影响 snapshot.json 与本地笔记，默认聚焦取消按钮
 */

import { App, Modal } from 'obsidian';

export class ConfirmClearHistoryModal extends Modal {
    private onConfirm: () => void;

    constructor(app: App, onConfirm: () => void) {
        super(app);
        this.onConfirm = onConfirm;
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('mpclipper-confirm-modal');

        contentEl.createEl('h2', { text: '清空历史同步记录？' });
        contentEl.createEl('p', {
            cls: 'mp-modal-desc',
            text: '仅清除本页面的同步历史日志（sync-history.json），不会删除你的任何本地笔记，也不会影响增量同步快照。'
        });

        const actionsEl = contentEl.createDiv({ cls: 'mp-modal-actions' });

        const cancelBtn = actionsEl.createEl('button', {
            text: '取消',
            cls: 'mp-btn',
            attr: { type: 'button' }
        });
        cancelBtn.addEventListener('click', () => this.close());

        const confirmBtn = actionsEl.createEl('button', {
            text: '确认清空',
            cls: 'mp-btn mp-btn-danger',
            attr: { type: 'button' }
        });
        confirmBtn.addEventListener('click', () => {
            this.onConfirm();
            this.close();
        });

        requestAnimationFrame(() => cancelBtn.focus());
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
