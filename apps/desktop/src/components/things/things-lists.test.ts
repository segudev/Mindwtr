import { afterEach, expect, it, vi } from 'vitest';
import { useTaskStore } from '@mindwtr/core';
import { useUiStore } from '../../store/ui-store';
import { updateListTasks } from './things-lists';

afterEach(() => vi.restoreAllMocks());

it('shows a rejected sidebar drop instead of silently ignoring it', async () => {
    const toast = vi.spyOn(useUiStore.getState(), 'showToast').mockImplementation(() => {});
    const update = vi.spyOn(useTaskStore.getState(), 'updateTask')
        .mockResolvedValueOnce({ success: false, error: 'Project archived' });
    expect(await updateListTasks(['a'], { projectId: 'target' }, 'Move failed')).toBe(false);
    expect(update).toHaveBeenCalledWith('a', { projectId: 'target' });
    expect(toast).toHaveBeenCalledWith('Project archived', 'error');
});

it('reports one failure for a rejected group move without retrying individual rows', async () => {
    const toast = vi.spyOn(useUiStore.getState(), 'showToast').mockImplementation(() => {});
    const single = vi.spyOn(useTaskStore.getState(), 'updateTask');
    const batch = vi.spyOn(useTaskStore.getState(), 'batchUpdateTasks').mockRejectedValueOnce(new Error('offline'));
    expect(await updateListTasks(['a', 'b'], { status: 'next' }, 'Move failed')).toBe(false);
    expect(batch).toHaveBeenCalledOnce();
    expect(single).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledExactlyOnceWith('Move failed', 'error');
});
