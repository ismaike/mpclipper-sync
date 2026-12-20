/**
 * 导入配置弹窗
 * 支持粘贴或读取剪贴板 JSON，并实时进行 Schema 校验与变更预览
 */

import { App, Modal, Notice } from 'obsidian';

const KNOWN_SETTING_KEYS = new Set([
    'storageType',
    's3BucketName',
    's3Endpoint',
    's3Region',
    's3AccessKey',
    's3AccessSecret',
    's3FilePath',
    'syncFolder',
    'groupByDate',
    'conflictAction',
    'autoSync',
    'autoSyncInterval',
    'concurrentDownloads',
    'debugMode',
    'lastSyncTimestamp',
    'lastSyncTime'
]);

/**
 * 验证导入的配置对象结构与类型
 */
export function validateImportedSettingsObject(data: unknown): string | null {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        return '根节点必须是 JSON 对象';
    }
    const obj = data as Record<string, unknown>;

    const validStorageTypes = ['s3', 'aliyun', 'tencent', 'minio'];
    if ('storageType' in obj && !validStorageTypes.includes(obj.storageType as string)) {
        return `storageType 无效，必须为: ${validStorageTypes.join(' / ')}`;
    }

    const validConflictActions = ['keep_newer', 'keep_remote', 'skip'];
    if ('conflictAction' in obj && !validConflictActions.includes(obj.conflictAction as string)) {
        return `conflictAction 无效，必须为: ${validConflictActions.join(' / ')}`;
    }

    const numericFields = ['autoSyncInterval', 'concurrentDownloads'];
    for (const field of numericFields) {
        if (field in obj) {
            const val = obj[field];
            if (typeof val !== 'number' || val <= 0 || !isFinite(val)) {
                return `${field} 必须是大于 0 的数字`;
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

export class ImportConfigModal extends Modal {
    private onSave: (result: string) => void;
    private jsonInput: string = '';

    constructor(app: App, onSave: (result: string) => void) {
        super(app);
        this.onSave = onSave;
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('mpclipper-import-modal');

        contentEl.createEl('h2', { text: '导入配置 JSON' });

        const warningEl = contentEl.createDiv({ cls: 'mpclipper-warning' });
        warningEl.createEl('p', {
            text: '导入会更新连接与同步参数，但不会清除本地同步快照与历史记录。若 JSON 中密钥为脱敏占位符，将自动保留本地现有密文。'
        });

        const labelRow = contentEl.createDiv({ cls: 'mp-modal-label-row' });
        labelRow.createEl('label', {
            text: '粘贴配置 JSON',
            cls: 'mp-row-label',
            attr: { for: 'mpclipper-import-textarea' }
        });

        const pasteBtn = labelRow.createEl('button', {
            text: '从剪贴板粘贴',
            cls: 'mp-link-btn',
            attr: { type: 'button' }
        });

        const textEl = contentEl.createEl('textarea', {
            cls: 'mp-textarea',
            placeholder: '{"storageType": "aliyun", "s3BucketName": "...", "s3Endpoint": "..."}',
            attr: { id: 'mpclipper-import-textarea', spellcheck: 'false' }
        });

        const feedbackEl = contentEl.createDiv({
            cls: 'mp-json-feedback',
            text: '粘贴 JSON 后将实时校验字段合法性',
            attr: { 'aria-live': 'polite' }
        });

        const actionsEl = contentEl.createDiv({ cls: 'mp-modal-actions' });

        const cancelBtn = actionsEl.createEl('button', {
            text: '取消',
            cls: 'mp-btn',
            attr: { type: 'button' }
        });
        cancelBtn.addEventListener('click', () => this.close());

        const confirmBtn = actionsEl.createEl('button', {
            text: '确认导入',
            cls: 'mp-btn mp-btn-primary',
            attr: { type: 'button' }
        });
        confirmBtn.disabled = true;

        const validateAndUpdate = (raw: string): boolean => {
            this.jsonInput = raw;
            if (!raw.trim()) {
                feedbackEl.className = 'mp-json-feedback';
                feedbackEl.setText('粘贴 JSON 后将实时校验字段合法性');
                confirmBtn.disabled = true;
                return false;
            }
            try {
                const parsed = JSON.parse(raw);
                const err = validateImportedSettingsObject(parsed);
                if (err) {
                    feedbackEl.className = 'mp-json-feedback is-err';
                    feedbackEl.setText(`校验失败：${err}`);
                    confirmBtn.disabled = true;
                    return false;
                }
                const matchedFields = Object.keys(parsed as Record<string, unknown>).filter((k) => KNOWN_SETTING_KEYS.has(k));
                if (matchedFields.length === 0) {
                    feedbackEl.className = 'mp-json-feedback is-err';
                    feedbackEl.setText('未检测到可识别的插件配置字段');
                    confirmBtn.disabled = true;
                    return false;
                }
                feedbackEl.className = 'mp-json-feedback is-ok';
                feedbackEl.setText(`校验通过：将更新 ${matchedFields.length} 项配置`);
                confirmBtn.disabled = false;
                return true;
            } catch (error) {
                feedbackEl.className = 'mp-json-feedback is-err';
                feedbackEl.setText(`JSON 格式错误：${(error as Error).message}`);
                confirmBtn.disabled = true;
                return false;
            }
        };

        textEl.addEventListener('input', () => {
            validateAndUpdate(textEl.value);
        });

        pasteBtn.addEventListener('click', async () => {
            try {
                if (!navigator.clipboard?.readText) {
                    new Notice('当前环境不支持自动读取剪贴板，请手动粘贴');
                    textEl.focus();
                    return;
                }
                const clip = await navigator.clipboard.readText();
                if (!clip.trim()) {
                    new Notice('剪贴板为空');
                    return;
                }
                textEl.value = clip;
                validateAndUpdate(clip);
            } catch {
                new Notice('无法读取剪贴板权限，请手动粘贴到输入框');
                textEl.focus();
            }
        });

        confirmBtn.addEventListener('click', () => {
            if (!validateAndUpdate(this.jsonInput)) {
                new Notice('请输入有效的 JSON 配置。');
                return;
            }
            this.onSave(this.jsonInput);
            this.close();
        });

        requestAnimationFrame(() => textEl.focus());
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
