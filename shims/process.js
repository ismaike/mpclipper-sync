// Minimal `process` shim for browser-like runtimes (Obsidian desktop/mobile).
// Aliases `process` in esbuild to this file so bundled dependencies never pull
// in a scheduler that falls back to injecting <script> elements.
// Scheduling prefers native nextTick, then queueMicrotask, then setTimeout.

const env = {};

function nextTick(fn, ...args) {
    if (typeof globalThis.process?.nextTick === 'function') {
        return globalThis.process.nextTick(fn, ...args);
    }
    if (typeof queueMicrotask === 'function') {
        queueMicrotask(() => fn(...args));
        return;
    }
    setTimeout(() => fn(...args), 0);
}

const processShim = {
    browser: true,
    env,
    platform: 'browser',
    arch: 'browser',
    pid: 0,
    version: '',
    versions: { node: '' },
    nextTick,
};

export default processShim;
