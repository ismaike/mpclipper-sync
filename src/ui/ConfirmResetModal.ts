/**
 * 重置同步快照二次确认弹窗
 * 防止误触清除 snapshot.json，默认聚焦于安全的取消按钮
 */

import { App, Modal } from 'obsidian';

export class ConfirmResetModal extends Modal {
    private entityCount: number | null;
    private onConfirm: () => void;

    constructor(app: App, entityCount: number | null, onConfirm: () => void) {
        super(app);
        this.entityCount = entityCount;
        this.onConfirm = onConfirm;
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('mpclipper-confirm-modal');

        contentEl.createEl('h2', { text: '确认重置同步快照？' });

        const countText = this.entityCount !== null
            ? `（当前记录 ${this.entityCount.toLocaleString()} 条）`
            : '';
        contentEl.createEl('p', {
            cls: 'mp-modal-desc',
            text: `重置将删除本地 snapshot.json${countText}。下次同步将重新扫描云端全量文档：`
        });

        const warningEl = contentEl.createDiv({ cls: 'mpclipper-warning is-danger' });
        const warnP = warningEl.createEl('p');
        warnP.appendText('仍留在同步文件夹内的文档不会被覆盖，但');
        warnP.createEl('strong', { text: '此前已移出收集箱或本地删除的历史剪藏会被重新拉取一份' });
        warnP.appendText('。');

        const actionsEl = contentEl.createDiv({ cls: 'mp-modal-actions' });

        const cancelBtn = actionsEl.createEl('button', {
            text: '取消',
            cls: 'mp-btn',
            attr: { type: 'button' }
        });
        cancelBtn.addEventListener('click', () => this.close());

        const confirmBtn = actionsEl.createEl('button', {
            text: '确认重置',
            cls: 'mp-btn mp-btn-danger',
            attr: { type: 'button' }
        });
        confirmBtn.addEventListener('click', () => {
            this.onConfirm();
            this.close();
        });

        // 安全默认聚焦到取消按钮，避免回车误触破坏性操作
        requestAnimationFrame(() => cancelBtn.focus());
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
