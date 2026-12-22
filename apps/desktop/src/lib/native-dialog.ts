type DialogPlugin = typeof import('@tauri-apps/plugin-dialog');

export const open = (async (options?: Parameters<DialogPlugin['open']>[0]) => {
    const dialog = await import('@tauri-apps/plugin-dialog');
    return dialog.open(options);
}) as DialogPlugin['open'];

export const save = (async (options?: Parameters<DialogPlugin['save']>[0]) => {
    const dialog = await import('@tauri-apps/plugin-dialog');
    return dialog.save(options);
}) as DialogPlugin['save'];
