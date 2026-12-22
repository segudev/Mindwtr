import type { WindowSettings } from '@mindwtr/core';

export type DesktopCloseBehavior = NonNullable<WindowSettings['closeBehavior']>;

export const resolveCloseBehavior = (
    closeBehavior: WindowSettings['closeBehavior'] | undefined,
): DesktopCloseBehavior => closeBehavior ?? 'ask';

export type DesktopCloseRequestAction = 'prompt' | 'tray' | 'quit';

export const resolveCloseRequestAction = (
    closeBehavior: WindowSettings['closeBehavior'] | undefined,
    showTray: WindowSettings['showTray'] | undefined,
): DesktopCloseRequestAction => {
    const resolvedBehavior = resolveCloseBehavior(closeBehavior);
    if (resolvedBehavior === 'quit') return 'quit';
    if (resolvedBehavior === 'tray') {
        return showTray === false ? 'quit' : 'tray';
    }
    return 'prompt';
};
