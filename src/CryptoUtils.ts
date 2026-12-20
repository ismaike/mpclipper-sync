/**
 * 移动端兼容的加密工具类
 * 解决WebView环境中SubtleCrypto API兼容性问题
 */

import { Platform } from 'obsidian';
import { Sha256 } from '@aws-crypto/sha256-browser';
import { Sha256 as Sha256Node } from '@aws-crypto/sha256-js';
import { logger } from './Logger';

/**
 * 平台检测工具
 */
export class PlatformDetector {
    /**
     * 检测是否在移动端环境
     */
    static isMobile(): boolean {
        // 优先使用 Obsidian 官方 Platform API，避免访问全局 window.app
        if (Platform?.isMobile) {
            return true;
        }
        
        // 检测用户代理（非 Obsidian 环境兜底）
        const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
        return /android|iphone|ipad|ipod|blackberry|iemobile|opera mini/.test(userAgent);
    }

    /**
     * 检测是否为Android设备
     */
    static isAndroid(): boolean {
        if (Platform?.isAndroidApp) {
            return true;
        }
        const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
        return /android/.test(userAgent);
    }

    /**
     * 检测是否为iOS设备
     */
    static isiOS(): boolean {
        if (Platform?.isIosApp) {
            return true;
        }
        const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
        return /iphone|ipad|ipod/.test(userAgent);
    }

    /**
     * 检测是否在WebView环境
     */
    static isWebView(): boolean {
        const userAgent = navigator.userAgent;
        
        // iOS WebView检测
        if (/iphone|ipad|ipod/.test(userAgent.toLowerCase())) {
            return !userAgent.includes('Safari/') || userAgent.includes('WebView');
        }
        
        // Android WebView检测（更严格的检测）
        if (/android/.test(userAgent.toLowerCase())) {
            // 多种Android WebView特征检测
            return userAgent.includes('wv') || 
                   !userAgent.includes('Chrome/') || 
                   userAgent.includes('Version/') ||
                   userAgent.includes('WebView') ||
                   // Obsidian Android特征
                   userAgent.includes('obsidian');
        }
        
        return false;
    }

    /**
     * 检测SubtleCrypto是否可用
     */
    static isSubtleCryptoAvailable(): boolean {
        try {
            return !!(window.crypto && window.crypto.subtle && typeof window.crypto.subtle.digest === 'function');
        } catch (error) {
            logger.warn('CryptoUtils', 'SubtleCrypto检测失败:', error);
            return false;
        }
    }

    /**
     * 获取运行环境信息
     */
    static getEnvironmentInfo(): {
        isMobile: boolean;
        isAndroid: boolean;
        isiOS: boolean;
        isWebView: boolean;
        hasSubtleCrypto: boolean;
        userAgent: string;
        platform: string;
    } {
        return {
            isMobile: this.isMobile(),
            isAndroid: this.isAndroid(),
            isiOS: this.isiOS(),
            isWebView: this.isWebView(),
            hasSubtleCrypto: this.isSubtleCryptoAvailable(),
            userAgent: navigator.userAgent,
            platform: navigator.platform
        };
    }
}

/**
 * Crypto工具类 - 提供跨平台兼容的加密功能
 */
export class CryptoUtils {
    private static _isInitialized = false;
    private static _polyfillInstalled = false;

    /**
     * 初始化加密环境
     */
    static async initialize(): Promise<void> {
        if (this._isInitialized) {
            return;
        }

        const envInfo = PlatformDetector.getEnvironmentInfo();
        logger.debug('CryptoUtils', '初始化加密环境，环境信息:', envInfo);

        // 如果SubtleCrypto不可用，尝试安装polyfill
        if (!envInfo.hasSubtleCrypto) {
            await this.installCryptoPolyfill();
        }

        this._isInitialized = true;
        logger.debug('CryptoUtils', '加密环境初始化完成');
    }

    /**
     * 安装crypto polyfill
     */
    private static async installCryptoPolyfill(): Promise<void> {
        if (this._polyfillInstalled) {
            return;
        }

        const envInfo = PlatformDetector.getEnvironmentInfo();
        logger.debug('CryptoUtils', '正在安装crypto polyfill，环境:', envInfo);

        try {
            // Android设备需要更多的初始化时间
            if (envInfo.isAndroid) {
                logger.debug('CryptoUtils', '检测到Android设备，使用Android优化的polyfill策略');
                // Android设备等待更长时间让WebView环境稳定
                await new Promise(resolve => setTimeout(resolve, 500));
            }

            // 动态导入polyfill
            const crypto = await import('isomorphic-webcrypto');
            
            // 获取polyfill实例
            const polyfillCrypto = crypto.default || crypto;
            
            // Android设备使用更激进的polyfill策略
            if (envInfo.isAndroid) {
                // 完全替换crypto对象
                window.crypto = polyfillCrypto;
                logger.debug('CryptoUtils', 'Android设备：完整替换crypto对象');
            } else {
                // 其他设备使用渐进式安装
                if (!window.crypto) {
                    window.crypto = polyfillCrypto;
                    logger.debug('CryptoUtils', '完整crypto对象polyfill安装成功');
                } else if (!window.crypto.subtle) {
                    // @ts-expect-error - 替换只读的 window.crypto.subtle
                    window.crypto.subtle = polyfillCrypto.subtle;
                    logger.debug('CryptoUtils', 'SubtleCrypto polyfill安装成功');
                }
            }

            // 多次验证polyfill是否正常工作（Android需要更多验证）
            const maxRetries = envInfo.isAndroid ? 5 : 3;
            let verified = false;
            
            for (let i = 0; i < maxRetries; i++) {
                try {
                    if (window.crypto && window.crypto.subtle && typeof window.crypto.subtle.digest === 'function') {
                        // 进行实际的digest测试
                        const testData = new TextEncoder().encode('test');
                        await window.crypto.subtle.digest('SHA-256', testData);
                        verified = true;
                        break;
                    }
                } catch (testError) {
                    logger.warn('CryptoUtils', `Polyfill验证尝试 ${i + 1}/${maxRetries} 失败:`, testError);
                    if (i < maxRetries - 1) {
                        await new Promise(resolve => setTimeout(resolve, 200));
                    }
                }
            }

            if (verified) {
                this._polyfillInstalled = true;
                logger.debug('CryptoUtils', `Crypto polyfill验证成功 (${envInfo.isAndroid ? 'Android优化模式' : '标准模式'})`);
            } else {
                throw new Error('Polyfill安装后多次验证都失败');
            }
        } catch (error) {
            logger.error('CryptoUtils', '安装crypto polyfill失败:', error);
            this._polyfillInstalled = false;
            
            // Android设备提供更详细的错误信息
            if (envInfo.isAndroid) {
                throw new Error(`Android设备加密库初始化失败: ${(error as Error).message}。请尝试重启Obsidian或检查网络连接。`);
            } else {
                throw new Error(`无法安装加密库polyfill: ${(error as Error).message}`);
            }
        }
    }

    /**
     * 获取适合当前环境的SHA256实现
     */
    static getSha256Implementation(): typeof Sha256 | typeof Sha256Node {
        const envInfo = PlatformDetector.getEnvironmentInfo();
        
        // 在移动端或WebView环境中，优先使用JS实现
        if (envInfo.isMobile || envInfo.isWebView || !envInfo.hasSubtleCrypto) {
            logger.debug('CryptoUtils', '使用JS版本的SHA256实现');
            return Sha256Node;
        }
        
        // 桌面端使用浏览器原生实现
        logger.debug('CryptoUtils', '使用浏览器原生SHA256实现');
        return Sha256;
    }

    /**
     * 检查加密环境是否就绪
     */
    static isReady(): boolean {
        return this._isInitialized && (
            PlatformDetector.isSubtleCryptoAvailable() || 
            this._polyfillInstalled
        );
    }

    /**
     * 重置初始化状态（热重载时调用，防止静态标志污染）
     */
    static reset(): void {
        CryptoUtils._isInitialized = false;
        CryptoUtils._polyfillInstalled = false;
    }

    /**
     * 获取环境诊断信息
     */
    static getDiagnosticInfo(): {
        environment: ReturnType<typeof PlatformDetector.getEnvironmentInfo>;
        cryptoReady: boolean;
        polyfillInstalled: boolean;
        initialized: boolean;
    } {
        return {
            environment: PlatformDetector.getEnvironmentInfo(),
            cryptoReady: this.isReady(),
            polyfillInstalled: this._polyfillInstalled,
            initialized: this._isInitialized
        };
    }
} 