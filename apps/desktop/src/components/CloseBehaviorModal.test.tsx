import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CloseBehaviorModal } from './CloseBehaviorModal';

vi.mock('../lib/things-desktop', () => ({ thingsDesktop: true }));

describe('QA window close prompt', () => {
    it('keeps hide and quit distinct, supports remembering the choice and cancels on Escape', () => {
        const onStay = vi.fn();
        const onQuit = vi.fn();
        const onCancel = vi.fn();
        const onRememberChange = vi.fn();
        const { getByRole } = render(
            <CloseBehaviorModal
                isOpen title="Fermer Mindwtr QA ?" description="Choisir une action"
                remember={false} rememberLabel="Ne plus demander" stayLabel="Masquer la fenêtre"
                quitLabel="Quitter" cancelLabel="Annuler" onStay={onStay} onQuit={onQuit}
                onCancel={onCancel} onRememberChange={onRememberChange}
            />,
        );
        const dialog = getByRole('dialog', { name: 'Fermer Mindwtr QA ?' });
        expect(dialog).toHaveAccessibleDescription('Choisir une action');
        fireEvent.keyDown(dialog, { key: 'Escape' });
        expect(onCancel).toHaveBeenCalledOnce();
        expect(onQuit).not.toHaveBeenCalled();
        fireEvent.click(getByRole('checkbox', { name: 'Ne plus demander' }));
        expect(onRememberChange).toHaveBeenCalledWith(true);
        fireEvent.click(getByRole('button', { name: 'Masquer la fenêtre' }));
        expect(onStay).toHaveBeenCalledOnce();
        expect(onQuit).not.toHaveBeenCalled();
        fireEvent.click(getByRole('button', { name: 'Quitter' }));
        expect(onQuit).toHaveBeenCalledOnce();
    });
});
