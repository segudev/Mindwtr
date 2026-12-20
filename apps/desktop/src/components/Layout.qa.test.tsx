import { act, render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import * as events from '@tauri-apps/api/event';
import { KeybindingProvider } from '../contexts/keybinding-context';
import { LanguageProvider } from '../contexts/language-context';
import * as runtime from '../lib/runtime';
import { Layout } from './Layout';

vi.mock('../lib/things-desktop', () => ({ thingsDesktop: true }));
vi.mock('@tauri-apps/api/event', { spy: true });

it('routes native Go commands to the QA window and stops listening on unmount', async () => {
    const navigate = vi.fn();
    const stop = vi.fn();
    let send: ((command: string) => void) | undefined;
    vi.spyOn(runtime, 'isTauriRuntime').mockReturnValue(true);
    vi.spyOn(events, 'listen').mockImplementation(async (name, handler, options) => {
        if (name !== 'qa-navigation' || options?.target !== 'main') return () => {};
        send = command => handler({ event: name, id: 1, payload: command as never });
        return stop;
    });
    const { container, unmount } = render(
        <LanguageProvider>
            <KeybindingProvider currentView="inbox" onNavigate={navigate}>
                <Layout currentView="inbox" onViewChange={navigate}><div>Main</div></Layout>
            </KeybindingProvider>
        </LanguageProvider>,
    );
    try {
        await waitFor(() => expect(send).toBeDefined());
        act(() => send?.('calendar'));
        expect(navigate).toHaveBeenCalledWith('calendar');
        act(() => send?.('unknown'));
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(container.querySelector('.things-sidebar')).toBeInTheDocument();
        act(() => send?.('sidebar'));
        expect(container.querySelector('.things-sidebar')).toBeNull();
        act(() => send?.('toolbar'));
        expect(container.querySelector('.things-shell')).toHaveClass('things-hide-toolbar');
    } finally {
        unmount();
        vi.restoreAllMocks();
    }
    expect(stop).toHaveBeenCalled();
});
