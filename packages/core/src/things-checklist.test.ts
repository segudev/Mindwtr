import { expect, it } from 'vitest';
import { applyTaskChecklistEdit } from './task-checklist-model';

it('inserts parsed lines at the selection and preserves surrounding items and text', () => {
    const current = { id: 'a', title: 'Get milk today', isCompleted: false };
    const other = { id: 'b', title: 'Call', isCompleted: true };
    const result = applyTaskChecklistEdit([current, other], {
        kind: 'paste', index: 0, title: current.title, start: 4, end: 8, text: '- eggs\r\n\n1. [x] Tea',
    }, { newId: () => 'c' });
    expect(result?.checklist).toEqual([
        { ...current, title: 'Get eggs today' }, { id: 'c', title: 'Tea', isCompleted: true }, other,
    ]);
    expect(current.title).toBe('Get milk today');
});

it('applies the same selection and completion rules to the new item', () => {
    let count = 0;
    expect(applyTaskChecklistEdit([], {
        kind: 'paste', index: null, title: 'AB', start: 1, end: 1, text: '[x] x\n- y',
    }, { newId: () => String(++count) })?.checklist).toEqual([
        { id: '1', title: 'AxB', isCompleted: true }, { id: '2', title: 'y', isCompleted: false },
    ]);
});
