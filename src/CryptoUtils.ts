/**
 * 移动端兼容的加密工具类
 * 解决WebView环境中SubtleCrypto API兼容性问题
 */

import { Sha256 } from '@aws-crypto/sha256-browser';
import { Sha256 as Sha256Node } from '@aws-crypto/sha256-js';

/**
 * 平台检测工具
 */
export class PlatformDetector {
    /**
     * 检测是否在移动端环境
     */
    static isMobile(): boolean {
        // 检测Obsidian移动端
        // @ts-ignore
        if (window.app?.isMobile) {
            return true;
        }
        
        // 检测用户代理
        const userAgent = navigator.userAgent.toLowerCase();
        return /android|iphone|ipad|ipod|blackberry|iemobile|opera mini/.test(userAgent);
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
        
        // Android WebView检测
        if (/android/.test(userAgent.toLowerCase())) {
            return userAgent.includes('wv') || !userAgent.includes('Chrome/');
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
            console.warn('SubtleCrypto检测失败:', error);
            return false;
        }
    }

    /**
     * 获取运行环境信息
     */
    static getEnvironmentInfo(): {
        isMobile: boolean;
        isWebView: boolean;
        hasSubtleCrypto: boolean;
        userAgent: string;
        platform: string;
    } {
        return {
            isMobile: this.isMobile(),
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
        console.log('初始化加密环境，环境信息:', envInfo);

        // 如果SubtleCrypto不可用，尝试安装polyfill
        if (!envInfo.hasSubtleCrypto) {
            await this.installCryptoPolyfill();
        }

        this._isInitialized = true;
        console.log('加密环境初始化完成');
    }

    /**
     * 安装crypto polyfill
     */
    private static async installCryptoPolyfill(): Promise<void> {
        if (this._polyfillInstalled) {
            return;
        }

        try {
            // 动态导入polyfill
            const crypto = await import('isomorphic-webcrypto');
            
            // 获取polyfill实例
            const polyfillCrypto = crypto.default || crypto;
            
            // 安装到全局对象
            if (!window.crypto) {
                // @ts-ignore
                window.crypto = polyfillCrypto;
                console.log('完整crypto对象polyfill安装成功');
            } else if (!window.crypto.subtle) {
                // @ts-ignore
                window.crypto.subtle = polyfillCrypto.subtle;
                console.log('SubtleCrypto polyfill安装成功');
            }

            // 验证polyfill是否正常工作
            if (window.crypto && window.crypto.subtle && typeof window.crypto.subtle.digest === 'function') {
                this._polyfillInstalled = true;
                console.log('Crypto polyfill验证成功');
            } else {
                throw new Error('Polyfill安装后验证失败');
            }
        } catch (error) {
            console.error('安装crypto polyfill失败:', error);
            this._polyfillInstalled = false;
            throw new Error(`无法安装加密库polyfill: ${error.message}`);
        }
    }

    /**
     * 获取适合当前环境的SHA256实现
     */
    static getSha256Implementation(): typeof Sha256 | typeof Sha256Node {
        const envInfo = PlatformDetector.getEnvironmentInfo();
        
        // 在移动端或WebView环境中，优先使用JS实现
        if (envInfo.isMobile || envInfo.isWebView || !envInfo.hasSubtleCrypto) {
            console.log('使用JS版本的SHA256实现');
            return Sha256Node;
        }
        
        // 桌面端使用浏览器原生实现
        console.log('使用浏览器原生SHA256实现');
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