import { build } from 'esbuild';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lazyChrono } from './lazy-chrono.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const outfile = resolve(app, 'android/app/src/main/assets/core-host.js');
const repo = resolve(app, '../..');

const result = await build({
    entryPoints: [resolve(app, 'bundle/host-entry.ts')],
    outfile,
    write: false,
    bundle: true,
    format: 'iife',
    target: 'es2020',
    minify: true,
    legalComments: 'none',
    banner: { js: readFileSync(resolve(app, 'bundle/host-polyfills.js'), 'utf8') },

    plugins: [lazyChrono],
    metafile: true,
});

const root = realpathSync(repo);
const foreign = Object.keys(result.metafile.inputs).map((input) => resolve(input)).filter((path) => existsSync(path))
    .map((path) => realpathSync(path)).filter((path) => !path.split(sep).includes('node_modules') && relative(root, path).startsWith('..'));
if (foreign.length) {
    console.error(`build-bundle: refused: ${foreign.length} source(s) from outside ${root}, first ${foreign[0]}. Is node_modules a symlink to another tree?`);
    process.exit(1);
}

const body = result.outputFiles[0].contents;
mkdirSync(dirname(outfile), { recursive: true });
const temporary = `${outfile}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
writeFileSync(temporary, Buffer.concat([Buffer.from(`//mindwtr-bundle-sha256:${createHash('sha256').update(body).digest('hex')}\n`), body]), { flag: 'wx' });
renameSync(temporary, outfile);
rmSync(`${outfile}.sha256`, { force: true });
