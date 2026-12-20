type LogLevel = 'debug' | 'info' | 'warn' | 'error';

class Logger {
    private static instance: Logger;
    private debugEnabled: boolean = false;

    private constructor() {}

    static getInstance(): Logger {
        if (!Logger.instance) {
            Logger.instance = new Logger();
        }
        return Logger.instance;
    }

    setDebugEnabled(enabled: boolean): void {
        this.debugEnabled = enabled;
    }

    isDebugEnabled(): boolean {
        return this.debugEnabled;
    }

    private formatMessage(level: LogLevel, module: string, message: string): string {
        const timestamp = new Date().toISOString().split('T')[1].slice(0, 12);
        return `[${timestamp}][${level.toUpperCase()}][${module}] ${message}`;
    }

    debug(module: string, message: string, data?: unknown): void {
        if (!this.debugEnabled) return;
        const formatted = this.formatMessage('debug', module, message);
        if (data !== undefined) {
            console.debug(formatted, typeof data === 'object' ? JSON.stringify(data, null, 2) : data);
        } else {
            console.debug(formatted);
        }
    }

    info(module: string, message: string, data?: unknown): void {
        if (!this.debugEnabled) return;
        const formatted = this.formatMessage('info', module, message);
        if (data !== undefined) {
            console.debug(formatted, typeof data === 'object' ? JSON.stringify(data, null, 2) : data);
        } else {
            console.debug(formatted);
        }
    }

    warn(module: string, message: string, data?: unknown): void {
        const formatted = this.formatMessage('warn', module, message);
        if (data !== undefined) {
            console.warn(formatted, typeof data === 'object' ? JSON.stringify(data, null, 2) : data);
        } else {
            console.warn(formatted);
        }
    }

    error(module: string, message: string, data?: unknown): void {
        const formatted = this.formatMessage('error', module, message);
        if (data !== undefined) {
            console.error(formatted, typeof data === 'object' ? JSON.stringify(data, null, 2) : data);
        } else {
            console.error(formatted);
        }
    }
}

export const logger = Logger.getInstance();
