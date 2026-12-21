/**
 * 本地离线版本更新说明数据
 * 零网络请求，插件升级后自动向老用户展示一次本版亮点
 */

export interface ReleaseNoteSection {
    title: string;
    icon: string;
    items: string[];
}

export interface ReleaseNoteEntry {
    version: string;
    date: string;
    summary: string;
    sections: ReleaseNoteSection[];
}

export const RELEASE_NOTES: ReleaseNoteEntry[] = [
    {
        version: '1.0.3',
        date: '2026-12-21',
        summary: '设置页标题遵循市场规范：插件名不再重复出现在标题中。',
        sections: [
            {
                title: '修复',
                icon: 'check-circle',
                items: [
                    '优化设置页顶部标题排版（插件名已由设置页标题栏显示，此处仅保留版本入口）。'
                ]
            }
        ]
    },
    {
        version: '1.0.2',
        date: '2026-12-21',
        summary: '通过社区市场源码规范审核，设置页标题与平台检测改用官方 API。',
        sections: [
            {
                title: '修复',
                icon: 'check-circle',
                items: [
                    '设置页与同步中心标题改用官方 Setting 标题组件，视觉保持一致。',
                    '平台与移动端检测改用官方 Platform API。',
                    '腾讯云 COS 客户端改用 SDK Promise 接口，类型更安全。'
                ]
            }
        ]
    },
    {
        version: '1.0.1',
        date: '2026-12-21',
        summary: '修复市场审核提示的描述与兼容性问题。',
        sections: [
            {
                title: '修复',
                icon: 'check-circle',
                items: [
                    '修正插件描述文案，符合社区市场规范。',
                    '优化打包依赖的兼容性处理，提升同步功能在各平台的稳定性。'
                ]
            }
        ]
    },
    {
        version: '1.0.0',
        date: '2026-12-21',
        summary: 'MpClipper Sync 正式版：同步中心与 Bases 数据库生成能力已完整交付，正式登陆社区插件市场。',
        sections: [
            {
                title: '新功能',
                icon: 'sparkles',
                items: [
                    '插件正式登陆社区插件市场：可直接在市场内搜索安装，后续版本自动跟随官方更新通道。',
                    '新增「MpClipper 同步中心」自定义工作区页面：点击左侧栏同步图标即可查看 4 阶段实时进度、历史同步记录、收集箱待整理清单并一键打开笔记。',
                    '新增「创建数据库（Bases）」功能：在同步中心点击按钮，自动分析本地同步目录（本地为空时只读采样云端近 10 篇，不影响同步）的共有属性，一键生成表格与卡片视图的 .base 文件。',
                    '全面重构插件设置页：顶部新增同步状态中枢与统计指标，支持云厂商字段智能联动、实时路径映射预览、脱敏导出配置、剪贴板导入实时校验与重置快照二次确认。'
                ]
            },
            {
                title: '性能优化',
                icon: 'zap',
                items: [
                    '本地文件扫描改用 Obsidian 内存缓存与子树遍历，消除逐文件磁盘 stat I/O，大数据量下提速百倍以上。',
                    '云端列举分页提升至协议上限（桌面端 1000 / 移动端 500），大幅减少网络往返与移动端 TLS 握手耗时。',
                    '快照文件改为紧凑 JSON 并新增基于文件指纹的内存缓存，空闲同步零写盘；生产构建开启压缩，产物体积缩小 65%。'
                ]
            },
            {
                title: '稳定性与可靠性',
                icon: 'shield',
                items: [
                    '同步差异模型升级为集合差集 + keyRaw 兜底 + failedKeys 持久化追踪，彻底修复下载失败无法重试与同步窗口/时钟偏差导致的漏同步问题。',
                    '同步中止改为即时响应，且全面适配自定义配置目录（vault.configDir）与移动端响应式布局。'
                ]
            }
        ]
    },
    {
        version: '0.1.0',
        date: '2026-12-20',
        summary: '全新推出「MpClipper 同步中心」主工作区视图与「创建 Obsidian Base 数据库」能力，并对同步可靠性与全链路性能进行了深度优化。',
        sections: [
            {
                title: '新功能',
                icon: 'sparkles',
                items: [
                    '新增「MpClipper 同步中心」自定义工作区页面：点击左侧栏同步图标即可查看 4 阶段实时进度、历史同步记录、收集箱待整理清单并一键打开笔记。',
                    '新增「创建数据库（Obsidian Base）」功能：在同步中心点击按钮，自动分析本地同步目录（本地为空时只读采样云端近 10 篇，不影响同步）的共有属性，一键生成表格与卡片视图的 .base 文件。',
                    '全面重构插件设置页：顶部新增同步状态中枢与统计指标，支持云厂商字段智能联动、实时路径映射预览、脱敏导出配置、剪贴板导入实时校验与重置快照二次确认。'
                ]
            },
            {
                title: '性能优化',
                icon: 'zap',
                items: [
                    '本地文件扫描改用 Obsidian 内存缓存与子树遍历，消除逐文件磁盘 stat I/O，大数据量下提速百倍以上。',
                    '云端列举分页提升至协议上限（桌面端 1000 / 移动端 500），大幅减少网络往返与移动端 TLS 握手耗时。',
                    '快照文件改为紧凑 JSON 并新增基于文件指纹的内存缓存，空闲同步零写盘；生产构建开启压缩，产物体积缩小 65%。'
                ]
            },
            {
                title: '稳定性与可靠性',
                icon: 'shield',
                items: [
                    '同步差异模型升级为集合差集 + keyRaw 兜底 + failedKeys 持久化追踪，彻底修复下载失败无法重试与同步窗口/时钟偏差导致的漏同步问题。',
                    '同步中止改为即时响应，且全面适配自定义配置目录（vault.configDir）与移动端响应式布局。'
                ]
            }
        ]
    },
    {
        version: '0.0.3',
        date: '2026-02-22',
        summary: '支持多云对象存储、移动端兼容客户端、按日期分组与配置备份恢复。',
        sections: [
            {
                title: '主要更新',
                icon: 'check-circle',
                items: [
                    '支持 AWS S3、阿里云 OSS、腾讯云 COS、MinIO 等多云对象存储与基于 ETag 的增量同步。',
                    '新增移动端兼容 S3 客户端与 SubtleCrypto polyfill，优化 Android WebView 稳定性。',
                    '新增按日期分组、配置 JSON 备份导入与调试日志模式。'
                ]
            }
        ]
    }
];

/**
 * 获取指定版本的更新说明；若无精确匹配则回退到最新一条
 */
export function getReleaseNote(version: string): ReleaseNoteEntry {
    return RELEASE_NOTES.find((entry) => entry.version === version) || RELEASE_NOTES[0];
}

/**
 * 判断是否应当在启动时弹出更新说明
 * - 新安装（无历史配置且无 lastSeenVersion）：静默记录，不弹窗
 * - 老用户升级（已有历史配置或 lastSeenVersion !== currentVersion）：若用户开启提示则弹窗
 */
export function shouldShowReleaseNotesOnStartup(params: {
    currentVersion: string;
    lastSeenVersion: string;
    hadExistingData: boolean;
    showReleaseNotes: boolean;
}): { shouldShow: boolean; shouldPersistVersion: boolean; previousVersion?: string } {
    const { currentVersion, lastSeenVersion, hadExistingData, showReleaseNotes } = params;
    if (!currentVersion || lastSeenVersion === currentVersion) {
        return { shouldShow: false, shouldPersistVersion: false };
    }

    // 全新首次安装：静默记录版本号，避免在用户尚未配置插件前弹更新日志
    if (!lastSeenVersion && !hadExistingData) {
        return { shouldShow: false, shouldPersistVersion: true };
    }

    return {
        shouldShow: showReleaseNotes,
        shouldPersistVersion: true,
        previousVersion: lastSeenVersion || undefined
    };
}
