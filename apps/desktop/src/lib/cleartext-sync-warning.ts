import { deterministicHash128Hex, isAllowedInsecureUrl, normalizeCloudUrl } from '@mindwtr/core';
import { getLocalStorage } from './local-storage';


export function getCleartextSyncDestination(rawUrl: string): string | null {
    try {
        const url = new URL(rawUrl.trim());
        if (url.protocol !== 'http:' || isAllowedInsecureUrl(url.href)) return null;
        url.username = '';
        url.password = '';
        url.hash = '';
        const endpoint = normalizeCloudUrl(url.href);
        return `mindwtr:cleartextSyncDismissed:cloud:${deterministicHash128Hex(endpoint)}`;
    } catch {
        return null;
    }
}

export function isCleartextSyncDismissed(destination: string): boolean {
    try {
        return getLocalStorage()?.getItem(destination) === 'true';
    } catch {
        return false;
    }
}

export function dismissCleartextSyncWarning(destination: string): void {
    try {
        getLocalStorage()?.setItem(destination, 'true');
    } catch {

    }
}
