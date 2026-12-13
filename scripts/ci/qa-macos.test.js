import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';

for (const variant of ['unsigned', 'testflight']) {
    test(`macOS ${variant} builds the isolated compact QA app with its own signing settings`, () => {
        const workflow = parse(readFileSync(`.github/workflows/qa-macos-${variant}.yml`, 'utf8'));
        const { steps } = workflow.jobs[`qa-${variant}`];
        const script = steps.map(step => step.run?.match(/node - <<'NODE'\n([\s\S]*?)\nNODE/)).find(Boolean)[1];
        const build = steps.find(step => step.run?.includes('bunx @tauri-apps/cli')).run;
        const config = build.match(/--config src-tauri\/(\S+)/)[1];
        const cwd = mkdtempSync(join(tmpdir(), 'mindwtr-qa-'));
        const base = 'apps/desktop/src-tauri';
        const dir = join(cwd, base);
        try {
            mkdirSync(dir, { recursive: true });
            for (const file of ['tauri.conf.json', 'tauri.appstore.conf.json', 'tauri.qa.conf.json']) {
                copyFileSync(join(base, file), join(dir, file));
            }
            const run = () => execFileSync('node', ['-'], { cwd, input: script, stdio: 'pipe', env: {
                PATH: process.env.PATH, QA_BUNDLE_ID: 'test.qa', QA_PRODUCT_NAME: 'Mindwtr QA',
                APP_IDENTITY: 'test-signer', GITHUB_RUN_NUMBER: '12', BUILD_NUMBER: '12',
            } });
            run();
            const main = JSON.parse(readFileSync(join(dir, 'tauri.conf.json'), 'utf8'));
            const overlay = JSON.parse(readFileSync(join(dir, config), 'utf8'));
            expect(overlay.identifier ?? main.identifier).toBe('test.qa');
            expect(overlay.build.features).toContain('qa-profile');
            expect(overlay.app.security.capabilities).toContainEqual(expect.objectContaining({ identifier: 'qa-drag' }));
            expect(overlay.bundle.macOS.signingIdentity).toBe(variant === 'unsigned' ? '-' : 'test-signer');
            expect(overlay.bundle.macOS.entitlements).toBe(variant === 'unsigned' ? './Entitlements.qa.plist' : './Entitlements.mas.plist');
            writeFileSync(join(dir, 'tauri.qa.conf.json'), '{}');
            expect(run).toThrow(/Missing isolated QA profile/);
        } finally {
            rmSync(cwd, { recursive: true, force: true });
        }
    });
}
