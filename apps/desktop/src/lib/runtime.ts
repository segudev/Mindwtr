export function isTauriRuntime(): boolean {
    return typeof window !== 'undefined' && Boolean((window as any).__TAURI__ || (window as any).__TAURI_INTERNALS__);
}

type DesktopTimerHost = {
    setTimeout: typeof globalThis.setTimeout;
    clearTimeout: typeof globalThis.clearTimeout;
};

export function getDesktopTimerHost(): DesktopTimerHost {
    if (typeof window !== 'undefined') {
        return {
            setTimeout: window.setTimeout.bind(window) as typeof globalThis.setTimeout,
            clearTimeout: window.clearTimeout.bind(window) as typeof globalThis.clearTimeout,
        };
    }

    return {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
}
