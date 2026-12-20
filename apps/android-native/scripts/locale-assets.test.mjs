import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';
import { localeAssets } from './locale-assets.mjs';

test('Android reads each requested dictionary once and matches the shared loader', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'mindwtr-locales-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const reads = [];
    async function loader(plugins) {
        const result = await build({
            stdin: {
                contents: "export { loadTranslations } from './i18n-loader'; export { LOCALES } from './i18n-locales';",
                resolveDir: fileURLToPath(new URL('../../../packages/core/src/i18n/', import.meta.url)),
            },
            bundle: true, format: 'iife', globalName: 'translations', write: false, plugins,
        });
        return vm.runInNewContext(result.outputFiles[0].text + '\ntranslations', {
            __mindwtrNative: { localeAsset(name) {
                reads.push(name);
                return readFileSync(join(dir, name + '.json'), 'utf8');
            } },
        });
    }
    const original = await loader([]);
    const android = await loader([localeAssets(dir)]);
    await android.loadTranslations('en');
    assert.deepEqual(reads, []);
    for (const [language, descriptor] of Object.entries(original.LOCALES)) {
        const expected = await original.loadTranslations(language);
        const actual = await android.loadTranslations(language);
        assert.deepEqual({ ...actual }, { ...expected }, language);
        assert.equal(await android.loadTranslations(language), actual);
        assert.deepEqual(reads.splice(0), language === 'en' ? [] : [descriptor.file]);
    }
});
