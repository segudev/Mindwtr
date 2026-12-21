import { describe, expect, it } from 'vitest';
import { getManageEditorText, getManageEditorDraft, planManageEditorSave, isManageAreaNameTaken, isManageEditorSaveDisabled, type ManageUntranslatedText } from './manage-settings-model';
import type { Area } from './types';


describe('a new area with a name an area already has', () => {
    const areas = [{ name: 'Home' }, { name: ' Work ' }] as Area[];

    it('turns Save off, as a blank name does, and the editor says why', () => {
        expect(isManageAreaNameTaken('newArea', ' home ', areas)).toBe(true);
        expect(isManageAreaNameTaken('newArea', 'WORK', areas)).toBe(true);
        expect(isManageEditorSaveDisabled('newArea', 'home', areas)).toBe(true);
        expect(isManageEditorSaveDisabled('newArea', 'Garden', areas)).toBe(false);
        expect(isManageEditorSaveDisabled('newArea', '  ', areas)).toBe(true);

        expect(isManageEditorSaveDisabled('area', 'home', areas)).toBe(false);
        const text = (type: 'newArea' | 'area') => getManageEditorText((key) => key, type, {} as ManageUntranslatedText).nameTaken;
        expect(text('newArea')).toBe('An area with this name already exists.');
        expect(text('area')).toBeNull();
    });
});


describe('saved context and tag creation', () => {
    it.each([
        ['newContext', 'addContext', 'New context'],
        ['newTag', 'addTag', 'New tag'],
    ] as const)('plans %s without assigning a task', (type, kind, title) => {
        const target = { type };
        const draft = getManageEditorDraft(target);
        expect(draft.name).toBe('');
        expect(getManageEditorText((key) => key, type, {} as ManageUntranslatedText).title).toBe(title);
        expect(planManageEditorSave(target, { ...draft, name: '  Garden  ' }, {})).toEqual([{ kind, name: 'Garden' }]);
        expect(planManageEditorSave(target, { ...draft, name: '  ' }, {})).toBeNull();
        expect(isManageEditorSaveDisabled(type, '  ', [])).toBe(true);
    });
});
