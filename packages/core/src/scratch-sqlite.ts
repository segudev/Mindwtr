import { createRequire } from 'node:module';
import type { SqliteClient } from './sqlite-adapter';

type Statement = { run: (...params: unknown[]) => unknown; all: (...params: unknown[]) => unknown[]; get: (...params: unknown[]) => unknown };
type Database = { exec: (sql: string) => void; close: () => void; prepare?: (sql: string) => Statement; query?: (sql: string) => Statement };
const require = createRequire(import.meta.url);
const openDatabase = (file: string): Database => {
    const bun = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined';
    const Database = bun
        ? (require('bun:sqlite') as { Database: new (file: string) => Database }).Database
        : (require('node:sqlite') as { DatabaseSync: new (file: string) => Database }).DatabaseSync;
    const database = new Database(file);
    database.exec('PRAGMA synchronous = OFF');
    return database;
};

const clientOf = (database: Database): SqliteClient => {
    const statement = (sql: string) => {
        const prepared = database.prepare ? database.prepare(sql) : database.query!(sql);
        return (method: keyof Statement, params: unknown[] = []) => (database.prepare ? prepared[method](...params) : prepared[method](params));
    };
    return {
        run: async (sql, params) => { statement(sql)('run', params); },
        all: async <T,>(sql: string, params?: unknown[]) => statement(sql)('all', params) as T[],
        get: async <T,>(sql: string, params?: unknown[]) => (statement(sql)('get', params) ?? undefined) as T | undefined,
        exec: async (sql) => { database.exec(sql); },
    };
};

export const openScratchSqlite = (file: string) => {
    const database = openDatabase(file);
    return { client: clientOf(database), close: () => database.close() };
};
