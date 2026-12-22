


import { afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import vm from 'node:vm';
import { build } from 'esbuild';

const databases: Database[] = [];
let source: string;

beforeAll(async () => {
    const built = await build({
        stdin: { contents: `
            import './host-entry';
            import { NativeReceiptSqliteAdapter } from '../../../packages/core/src/native-request-receipts';
            const reads = [];
            const read = NativeReceiptSqliteAdapter.prototype.getData;
            NativeReceiptSqliteAdapter.prototype.getData = async function (options) {
                const data = await read.call(this, options);
                reads.push(new WeakRef(data));
                return data;
            };
            globalThis.fixture = { reads };
        `, resolveDir: import.meta.dir, loader: 'ts' },
        bundle: true, write: false, format: 'iife', target: 'es2022', logLevel: 'silent',
    });
    source = built.outputFiles[0].text;
});
afterEach(() => { for (const database of databases.splice(0)) database.close(); });

const settle = () => new Promise((done) => setImmediate(done));
const fixture = () => {
    const database = new Database(':memory:'); databases.push(database);
    const state: Record<string, any> = {
        AbortController, URL, TextEncoder, TextDecoder, setTimeout, clearTimeout, WeakRef,

        console: { info() {}, warn() {}, error() {}, log() {} },
        __mindwtrNative: {
            sqlExec: (sql: string) => { database.exec(sql); return null; },
            sqlRun: (sql: string, params: string) => { database.query(sql).run(...JSON.parse(params)); return null; },
            sqlAll: (sql: string, params: string) => JSON.stringify(database.query(sql).all(...JSON.parse(params))),
            nowMs: () => Date.now(), randomBytes: (count: number) => JSON.stringify(Array(count).fill(7)),
            log: () => null, logFile: (operation: string) => (['path', 'ensure'].includes(operation) ? 'files/logs/mindwtr.log' : ''),
            kvGet: () => '[null]', kvSet: () => null, kvRemove: () => null,
            fileList: () => 'null', fileRead: () => '', fileDelete: () => null,
        },
    };
    vm.runInNewContext(source, state);
    const poll = async (ticket: string) => {
        for (let step = 0; step < 500; step++) {
            const answer = state.MindwtrHost.poll(ticket);
            if (answer !== null) return JSON.parse(answer);
            await new Promise((done) => setTimeout(done, 0));
        }
        throw new Error('Host operation did not settle');
    };

    const reachable = async () => {
        await settle(); Bun.gc(true); await settle(); Bun.gc(true);
        return (state.fixture.reads as WeakRef<object>[]).filter((ref) => ref.deref() !== undefined).length;
    };
    return { state, poll, reachable, reads: () => (state.fixture.reads as unknown[]).length };
};
describe('the host storage adapter keeps no read document', () => {
    it('a boot keeps none of its reads', async () => {
        const f = fixture();
        expect((await f.poll(f.state.MindwtrHost.boot())).ok).toBe(true);
        expect(f.reads()).toBeGreaterThan(0);
        expect(await f.reachable()).toBe(0);
    });
    it('a recovery boot and its later activation keep none of their reads', async () => {
        const f = fixture();
        expect((await f.poll(f.state.MindwtrHost.bootRecovery())).ok).toBe(true);
        expect((await f.poll(f.state.MindwtrHost.resumeActivation())).ok).toBe(true);
        expect(f.reads()).toBeGreaterThan(0);
        expect(await f.reachable()).toBe(0);
    });
});
