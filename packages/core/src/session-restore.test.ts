import { expect, it } from 'vitest';
import { buildLastRouteSnapshot, parseRestorableLastRoute } from './session-restore';

it('restores the Home, Today, Focus and area pages', () => {
    for (const pathname of ['/menu', '/today', '/focus', '/area/home']) {
        const snapshot = buildLastRouteSnapshot(pathname, undefined, null, 1000);
        expect(parseRestorableLastRoute(snapshot, 2000)?.pathname).toBe(pathname);
    }
});
