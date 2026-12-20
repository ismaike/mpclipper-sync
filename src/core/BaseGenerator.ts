/**
 * Obsidian Base (.base) 数据库生成器
 * 严格只读：优先从本地同步文件夹提取文档共有属性；本地无文档时只读采样云端近 10 篇文档
 * 不修改 snapshot.json / sync-history.json / syncStats，绝不写入任何云端 .md 文件
 */

import { App, TFile, TFolder, parseYaml } from 'obsidian';
import { DocumentSyncerSettings } from '../types';
import { S3ApiClient } from '../storage';
import { PlatformDetector } from '../CryptoUtils';
import { logger } from '../Logger';

export interface DiscoveredProperty {
    name: string;
    count: number;
    totalWithFrontmatter: number;
    isCommon: boolean;
}

export interface PropertyDiscoveryResult {
    source: 'local' | 'remote';
    totalDocsScanned: number;
    docsWithFrontmatter: number;
    properties: DiscoveredProperty[];
    commonProperties: string[];
}

export interface GenerateBaseOptions {
    syncFolder: string;
    selectedProperties: string[];
    includeCardsView: boolean;
    includeModifiedTime: boolean;
    tableViewName?: string;
    cardsViewName?: string;
}

const REMOTE_SAMPLE_LIMIT = 10;

/**
 * 从 Markdown 文本中解析 YAML frontmatter 的顶层属性名（纯内存解析，不写盘）
 */
export function extractFrontmatterKeysFromMarkdown(content: string): string[] {
    if (!content) return [];
    const normalized = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
    if (!normalized.startsWith('---')) return [];

    const firstLineEnd = normalized.indexOf('\n');
    if (firstLineEnd === -1) return [];
    const openingLine = normalized.slice(0, firstLineEnd).replace(/\r$/, '').trim();
    if (openingLine !== '---') return [];

    const rest = normalized.slice(firstLineEnd + 1);
    const closingMatch = rest.match(/(?:^|\r?\n)(?:---|\.\.\.)(?:\r?\n|$)/);
    if (!closingMatch || closingMatch.index === undefined) return [];

    const yamlBlock = rest.slice(0, closingMatch.index);
    if (!yamlBlock.trim()) return [];

    try {
        const parsed = parseYaml(yamlBlock);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return extractValidKeysFromObject(parsed as Record<string, unknown>);
        }
    } catch (error) {
        logger.debug('BaseGenerator', 'parseYaml 解析 frontmatter 失败，回退逐行键名提取', error);
    }

    // 兜底：若某篇文档 YAML 语法略有瑕疵，按顶层 "key:" 规则温和提取
    const fallbackKeys: string[] = [];
    const seen = new Set<string>();
    const lines = yamlBlock.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line || line.startsWith(' ') || line.startsWith('\t') || line.startsWith('#')) {
            continue;
        }
        const match = line.match(/^([^:#]+?)\s*:/);
        if (match) {
            const key = match[1].trim().replace(/^["']|["']$/g, '');
            if (key && key !== 'position' && !seen.has(key)) {
                seen.add(key);
                fallbackKeys.push(key);
            }
        }
    }
    return fallbackKeys;
}

function extractValidKeysFromObject(obj: Record<string, unknown>): string[] {
    const keys: string[] = [];
    for (const key of Object.keys(obj)) {
        if (!key || key === 'position') continue;
        keys.push(key);
    }
    return keys;
}

/**
 * 汇总多篇文档的属性统计，计算严格 100% 共有属性（忽略无 frontmatter 的空文档）
 */
export function analyzePropertyStats(
    source: 'local' | 'remote',
    docKeyLists: string[][]
): PropertyDiscoveryResult {
    const totalDocsScanned = docKeyLists.length;
    const counts = new Map<string, number>();
    let docsWithFrontmatter = 0;

    for (let i = 0; i < docKeyLists.length; i++) {
        const keys = docKeyLists[i];
        if (!keys || keys.length === 0) continue;
        docsWithFrontmatter++;

        const uniqueInDoc = new Set<string>();
        for (let j = 0; j < keys.length; j++) {
            const k = keys[j];
            if (!k || k === 'position' || uniqueInDoc.has(k)) continue;
            uniqueInDoc.add(k);
            counts.set(k, (counts.get(k) || 0) + 1);
        }
    }

    const common: DiscoveredProperty[] = [];
    const partial: DiscoveredProperty[] = [];

    for (const [name, count] of counts.entries()) {
        const isCommon = docsWithFrontmatter > 0 && count === docsWithFrontmatter;
        const item: DiscoveredProperty = {
            name,
            count,
            totalWithFrontmatter: docsWithFrontmatter,
            isCommon
        };
        if (isCommon) {
            common.push(item);
        } else {
            partial.push(item);
        }
    }

    // 非常见属性按覆盖率降序排列；共有属性保留自然出现顺序
    partial.sort((a, b) => b.count - a.count);

    const properties = [...common, ...partial];
    const commonProperties = common.map((p) => p.name);

    return {
        source,
        totalDocsScanned,
        docsWithFrontmatter,
        properties,
        commonProperties
    };
}

/**
 * 收集同步文件夹内的本地 Markdown 文件（复用零 I/O 子树遍历）
 */
function collectLocalMarkdownFiles(app: App, syncFolder: string): TFile[] {
    const normalizedFolder = (syncFolder || '').replace(/\/$/, '');
    const results: TFile[] = [];

    if (normalizedFolder) {
        const folder = app.vault.getAbstractFileByPath(normalizedFolder);
        if (!(folder instanceof TFolder)) {
            return [];
        }
        if (Array.isArray(folder.children)) {
            const stack: TFolder[] = [folder];
            while (stack.length > 0) {
                const current = stack.pop()!;
                for (let i = 0; i < current.children.length; i++) {
                    const child = current.children[i];
                    if (child instanceof TFile) {
                        if (child.path.endsWith('.md')) {
                            results.push(child);
                        }
                    } else if (child instanceof TFolder) {
                        stack.push(child);
                    }
                }
            }
        } else {
            const prefix = normalizedFolder + '/';
            for (const file of app.vault.getMarkdownFiles()) {
                if (file.path.startsWith(prefix) && file.path.endsWith('.md')) {
                    results.push(file);
                }
            }
        }
        return results;
    }

    for (const file of app.vault.getMarkdownFiles()) {
        if (!file.path.startsWith('.') && file.path.endsWith('.md')) {
            results.push(file);
        }
    }
    return results;
}

/**
 * 只读发现属性：优先本地同步文件夹全量文档，本地为空时只读采样云存储近 10 篇文档
 */
export async function discoverBaseProperties(
    app: App,
    settings: DocumentSyncerSettings,
    onStage?: (message: string) => void
): Promise<PropertyDiscoveryResult> {
    const localFiles = collectLocalMarkdownFiles(app, settings.syncFolder);

    if (localFiles.length > 0) {
        onStage?.(`正在分析本地同步文件夹中的 ${localFiles.length} 篇文档属性...`);
        const docKeyLists: string[][] = [];

        for (let i = 0; i < localFiles.length; i++) {
            const file = localFiles[i];
            const cached = app.metadataCache.getFileCache(file);
            if (cached?.frontmatter && typeof cached.frontmatter === 'object') {
                docKeyLists.push(extractValidKeysFromObject(cached.frontmatter as Record<string, unknown>));
            } else if (cached !== null) {
                // 缓存已建立且明确无 frontmatter
                docKeyLists.push([]);
            } else {
                // 尚未被 metadataCache 索引的极新文件，只读回退解析
                try {
                    const raw = await app.vault.cachedRead(file);
                    docKeyLists.push(extractFrontmatterKeysFromMarkdown(raw));
                } catch {
                    docKeyLists.push([]);
                }
            }
        }

        return analyzePropertyStats('local', docKeyLists);
    }

    // 本地同步文件夹为空：只读查询云存储近 10 篇文档（独立客户端，不干扰任何同步状态）
    if (!settings.s3BucketName?.trim() || !settings.s3Endpoint?.trim() || !settings.s3AccessKey?.trim() || !settings.s3AccessSecret?.trim()) {
        throw new Error('本地同步文件夹暂无文档，且云存储连接尚未配置完成。请先配置云存储或同步文档后再试。');
    }

    onStage?.('本地同步文件夹暂无文档，正在只读查询云端近 10 篇文档（不影响同步状态）...');
    const readOnlyClient = new S3ApiClient(settings);
    const allObjects = await readOnlyClient.listAllFiles();

    if (allObjects.length === 0) {
        return {
            source: 'remote',
            totalDocsScanned: 0,
            docsWithFrontmatter: 0,
            properties: [],
            commonProperties: []
        };
    }

    // 按云端修改时间倒序取最近 10 篇
    const recentObjects = [...allObjects]
        .sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime())
        .slice(0, REMOTE_SAMPLE_LIMIT);

    onStage?.(`正在只读采样云端最近 ${recentObjects.length} 篇文档的属性...`);

    const docKeyLists: string[][] = new Array(recentObjects.length);
    const concurrency = PlatformDetector.isMobile() ? 2 : Math.min(5, recentObjects.length);
    let nextIdx = 0;

    const worker = async (): Promise<void> => {
        while (nextIdx < recentObjects.length) {
            const currentIdx = nextIdx++;
            const obj = recentObjects[currentIdx];
            try {
                const content = await readOnlyClient.downloadFile(obj.key);
                docKeyLists[currentIdx] = content ? extractFrontmatterKeysFromMarkdown(content) : [];
            } catch (error) {
                logger.warn('BaseGenerator', `只读采样云端文档失败（已跳过）: ${obj.key}`, error);
                docKeyLists[currentIdx] = [];
            }
        }
    };

    const workers: Promise<void>[] = [];
    for (let i = 0; i < concurrency; i++) {
        workers.push(worker());
    }
    await Promise.all(workers);

    return analyzePropertyStats('remote', docKeyLists);
}

/**
 * 转义 YAML 双引号字符串
 */
function yamlDoubleQuote(value: string): string {
    return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * 转义 YAML 单引号字符串（Obsidian Bases 过滤器含双引号时使用单引号包裹）
 */
function yamlSingleQuote(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}

/**
 * 格式化 note.<prop> 字段名，必要时加引号以保证严格合法 YAML
 */
function formatNotePropRef(propName: string): string {
    const ref = `note.${propName}`;
    // 若仅含常见安全字符（字母数字下划线连字符及中文）可直接书写，否则双引号包裹
    if (/^[A-Za-z0-9_.\-\u4e00-\u9fa5]+$/.test(ref)) {
        return ref;
    }
    return yamlDoubleQuote(ref);
}

/**
 * 生成符合 Obsidian Bases 官方规范的 .base YAML 内容
 */
export function generateBaseYaml(options: GenerateBaseOptions): string {
    const normalizedFolder = (options.syncFolder || '').replace(/^\/+|\/+$/g, '');
    const tableViewName = options.tableViewName || '全部剪藏';
    const cardsViewName = options.cardsViewName || '卡片视图';

    // 过滤并去重用户选择的 frontmatter 属性
    const uniqueProps: string[] = [];
    const seen = new Set<string>();
    for (const raw of options.selectedProperties) {
        const name = raw.trim();
        if (!name || name === 'file.name' || name === 'file.mtime' || seen.has(name)) continue;
        seen.add(name);
        uniqueProps.push(name);
    }

    const lines: string[] = [];

    // 1. 全局过滤器：限定在同步文件夹（若设置）且仅含 .md 文件（自动排除 .base 自身）
    lines.push('filters:');
    lines.push('  and:');
    if (normalizedFolder) {
        const escapedFolder = normalizedFolder.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        lines.push(`    - ${yamlSingleQuote(`file.inFolder("${escapedFolder}")`)}`);
    }
    lines.push(`    - 'file.ext == "md"'`);
    lines.push('');

    // 2. 视图定义
    lines.push('views:');
    lines.push('  - type: table');
    lines.push(`    name: ${yamlDoubleQuote(tableViewName)}`);
    lines.push('    sort:');
    lines.push('      - property: file.mtime');
    lines.push('        direction: DESC');
    lines.push('    order:');
    lines.push('      - file.name');
    for (const prop of uniqueProps) {
        lines.push(`      - ${formatNotePropRef(prop)}`);
    }
    if (options.includeModifiedTime) {
        lines.push('      - file.mtime');
    }

    if (options.includeCardsView) {
        lines.push('');
        lines.push('  - type: cards');
        lines.push(`    name: ${yamlDoubleQuote(cardsViewName)}`);
        lines.push('    sort:');
        lines.push('      - property: file.mtime');
        lines.push('        direction: DESC');
        lines.push('    order:');
        lines.push('      - file.name');
        // 卡片视图展示前 6 个选中属性，保持卡片清爽易读
        for (const prop of uniqueProps.slice(0, 6)) {
            lines.push(`      - ${formatNotePropRef(prop)}`);
        }
    }

    lines.push('');
    return lines.join('\n');
}
