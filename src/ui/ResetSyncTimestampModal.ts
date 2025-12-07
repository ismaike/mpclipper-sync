/**
 * 重置同步时间戳弹窗
 * 用于手动设置同步起始时间
 */

import { App, Modal, Setting } from 'obsidian';

export class ResetSyncTimestampModal extends Modal {
    private onSave: (result: number) => void;
    private selectedDate: string;
    private selectedTime: string;

    constructor(app: App, onSave: (result: number) => void) {
        super(app);
        this.onSave = onSave;
        
        // 初始化为当前日期和时间
        const now = new Date();
        this.selectedDate = now.toISOString().split('T')[0];
        this.selectedTime = now.toTimeString().split(' ')[0].substring(0, 5);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: '重置同步起始时间' });

        new Setting(contentEl)
            .setName('选择日期')
            .addText(text => {
                text.inputEl.type = 'date';
                text.setValue(this.selectedDate)
                    .onChange(value => this.selectedDate = value);
            });
            
        new Setting(contentEl)
            .setName('选择时间')
            .addText(text => {
                text.inputEl.type = 'time';
                text.setValue(this.selectedTime)
                    .onChange(value => this.selectedTime = value);
            });

        new Setting(contentEl)
            .addButton(button => button
                .setButtonText('保存')
                .setCta()
                .onClick(() => {
                    const newTimestamp = new Date(`${this.selectedDate}T${this.selectedTime}`).getTime();
                    this.onSave(newTimestamp);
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

