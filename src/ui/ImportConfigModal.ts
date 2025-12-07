/**
 * 导入配置弹窗
 * 用于从剪贴板导入 JSON 配置
 */

import { App, Modal, Notice, Setting } from 'obsidian';

export class ImportConfigModal extends Modal {
    private onSave: (result: string) => void;
    private jsonInput: string = '';

    constructor(app: App, onSave: (result: string) => void) {
        super(app);
        this.onSave = onSave;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('mpclipper-import-modal');

        contentEl.createEl('h2', { text: '从剪贴板导入配置' });

        const warningEl = contentEl.createDiv({ cls: 'mpclipper-warning' });
        warningEl.createEl('strong', { text: '⚠️ 警告:' });
        warningEl.createEl('p', { text: '此操作将覆盖您当前的配置（同步历史除外）。强烈建议您在继续之前先备份当前配置。' });

        const textEl = contentEl.createEl('textarea', {
            placeholder: '请在此处粘贴您的 JSON 配置...',
        });
        textEl.rows = 10;
        textEl.style.width = '100%';
        textEl.addEventListener('input', (e) => {
            this.jsonInput = (e.target as HTMLTextAreaElement).value;
        });

        const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });

        new Setting(buttonContainer)
            .addButton(button => button
                .setButtonText('导入')
                .setCta() // Call to action
                .onClick(() => {
                    if (!this.jsonInput.trim()) {
                        new Notice('请输入 JSON 配置。');
                        return;
                    }
                    this.onSave(this.jsonInput);
                    this.close();
                }))
            .addButton(button => button
                .setButtonText('取消')
                .onClick(() => this.close()));
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
    }
}

