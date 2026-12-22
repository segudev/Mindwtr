#!/usr/bin/env bun
import { readFileSync } from 'node:fs';

import {
    TASK_SQLITE_COLUMNS,
    TASK_SQLITE_MIGRATION_COLUMNS,
    TASK_SYNC_FIELD_SCHEMA,
    TASK_SYNC_SCHEMA_FIXTURE,
} from '../packages/core/src/task-sync-schema';
import { PROJECT_SYNC_FIELD_SCHEMA } from '../packages/core/src/project-sync-schema';
import { SECTION_SYNC_FIELD_SCHEMA } from '../packages/core/src/section-sync-schema';
import { AREA_SYNC_FIELD_SCHEMA } from '../packages/core/src/area-sync-schema';
import { PERSON_SYNC_FIELD_SCHEMA } from '../packages/core/src/person-sync-schema';
import {
    normalizeTaskForContentComparison,
    TASK_CONTENT_COMPARISON_EXCLUDED_KEYS,
} from '../packages/core/src/sync-signatures';
import { CLOUD_TASK_PATCH_ALLOWED_PROP_KEYS } from '../apps/cloud/src/server-config';

import { TASK_WRITE_FIELD_EXCLUSIONS } from '../apps/mcp-server/src/task-write-field-exclusions';
type Entity = 'task' | 'project' | 'section' | 'area' | 'person';

const expectedTaskSqliteFields = Array.from(new Set(
    TASK_SYNC_FIELD_SCHEMA
        .map((field) => field.sqliteColumn)
        .filter((column): column is string => column !== null),
));

const expectedSqliteFields = (schema: readonly { sqliteColumn: string | null }[]): string[] => Array.from(new Set(
    schema
        .map((field) => field.sqliteColumn)
        .filter((column): column is string => column !== null),
));

const EXPECTED: Record<Entity, string[]> = {
    task: expectedTaskSqliteFields,
    project: expectedSqliteFields(PROJECT_SYNC_FIELD_SCHEMA),
    section: expectedSqliteFields(SECTION_SYNC_FIELD_SCHEMA),
    area: expectedSqliteFields(AREA_SYNC_FIELD_SCHEMA),
    person: expectedSqliteFields(PERSON_SYNC_FIELD_SCHEMA),
};

const PATHS = {
    coreTypes: 'packages/core/src/types.ts',
    coreSqliteSchema: 'packages/core/src/sqlite-schema.ts',

    desktopRustStorage: 'apps/desktop/src-tauri/src/storage.rs',
    mcpQueries: 'apps/mcp-server/src/queries.ts',
};

const read = (path: string) => readFileSync(path, 'utf8');

const unique = (fields: string[], label: string): string[] => {
    const seen = new Set<string>();
    const duplicates = fields.filter((field) => {
        if (seen.has(field)) return true;
        seen.add(field);
        return false;
    });
    if (duplicates.length > 0) {
        throw new Error(`${label} has duplicate fields: ${Array.from(new Set(duplicates)).join(', ')}`);
    }
    return fields;
};

const parseCreateTableColumns = (source: string, table: string): string[] => {
    const match = source.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)\\n\\);`));
    if (!match) throw new Error(`Could not find CREATE TABLE for ${table}.`);
    return unique(match[1]
        .split('\n')
        .map((line) => line.trim().replace(/,$/, ''))
        .filter(Boolean)
        .map((line) => line.split(/\s+/)[0])
        .filter((name) => !name.startsWith('FOREIGN') && !name.startsWith('PRIMARY')),
    `CREATE TABLE ${table}`);
};

const parseRustInsertColumns = (source: string, table: string): string[] => {
    const match = source.match(new RegExp(`INSERT OR REPLACE INTO ${table} \\(([^)]*)\\) VALUES`))
        ?? source.match(new RegExp(`INSERT INTO ${table} \\(([^)]*)\\) VALUES`));
    if (!match) throw new Error(`Could not find Rust INSERT columns for ${table}.`);
    return unique(match[1].split(',').map((column) => column.trim()).filter(Boolean), `Rust INSERT ${table}`);
};

const parseFtsTableColumnLists = (source: string, table: string): string[][] => {
    const pattern = new RegExp(
        `CREATE VIRTUAL TABLE IF NOT EXISTS ${table} USING fts5\\(([\\s\\S]*?)\\n\\s*\\)`,
        'g',
    );
    return Array.from(source.matchAll(pattern), (match, index) => unique(
        match[1]
            .split('\n')
            .map((line) => line.trim().replace(/,$/, ''))
            .filter((line) => Boolean(line) && !line.includes('='))
            .map((line) => line.split(/\s+/)[0]),
        `${table} definition ${index + 1}`,
    ));
};

const compareFtsTableDefinitions = (
    label: string,
    actualDefinitions: string[][],
    expected: string[],
): string[] => {
    if (actualDefinitions.length === 0) return [`${label}: missing definition`];
    return actualDefinitions.flatMap((actual, index) => compareSet(
        `${label} definition ${index + 1}`,
        actual,
        expected,
    ));
};

const normalizeSql = (sql: string): string => sql
    .replace(/;?\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

const parseFtsTriggers = (source: string): Map<string, string[]> => {
    const triggers = new Map<string, string[]>();
    const pattern = /CREATE TRIGGER IF NOT EXISTS ([A-Za-z0-9_]+)\s+[\s\S]*?\bEND\b;?/g;
    for (const match of source.matchAll(pattern)) {
        if (!match[0].includes('_fts')) continue;
        const definitions = triggers.get(match[1]) ?? [];
        definitions.push(normalizeSql(match[0]));
        triggers.set(match[1], definitions);
    }
    return triggers;
};

const compareFtsTriggers = (
    label: string,
    actual: Map<string, string[]>,
    expected: Map<string, string[]>,
): string[] => {
    const failures: string[] = [];
    for (const [name, expectedDefinitions] of expected) {
        if (expectedDefinitions.length !== 1) {
            failures.push(`core SQLite ${name} trigger: expected one definition, got ${expectedDefinitions.length}`);
            continue;
        }
        const expectedSql = expectedDefinitions[0];
        const actualDefinitions = actual.get(name) ?? [];
        if (actualDefinitions.length === 0) {
            failures.push(`${label} ${name} trigger: missing definition`);
            continue;
        }
        actualDefinitions.forEach((actualSql, index) => {
            if (actualSql !== expectedSql) {
                failures.push(`${label} ${name} trigger definition ${index + 1} differs from core`);
            }
        });
    }
    for (const name of actual.keys()) {
        if (!expected.has(name)) failures.push(`${label} ${name} trigger: unexpected definition`);
    }
    return failures;
};

const parseForeignKeyReferences = (source: string, table: string): Record<string, string> => {
    const match = source.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)\\n\\);`));
    if (!match) throw new Error(`Could not find CREATE TABLE for ${table}.`);
    const references: Record<string, string> = {};
    for (const line of match[1].split('\n')) {
        const columnMatch = line.trim().match(/^(\w+)\s+TEXT(?:\s+NOT NULL)?\s+REFERENCES\s+(\w+)\(/);
        if (columnMatch) references[columnMatch[1]] = columnMatch[2];
    }
    return references;
};

const compareForeignKeys = (
    label: string,
    actual: Record<string, string>,
    expected: Record<string, string>
): string[] => Object.entries(expected)
    .filter(([column, table]) => actual[column] !== table)
    .map(([column, table]) => `${label}: expected "${column} REFERENCES ${table}(id)", got ${
        actual[column] ? `REFERENCES ${actual[column]}(id)` : 'no REFERENCES clause'
    }`);

const REQUIRED_SQLITE_PRAGMAS = [
    'PRAGMA journal_mode = WAL;',
    'PRAGMA foreign_keys = ON;',
    'PRAGMA busy_timeout = 5000;',
    'PRAGMA temp_store = MEMORY;',
];

const compareRequiredPragmas = (label: string, source: string): string[] => REQUIRED_SQLITE_PRAGMAS
    .filter((pragma) => !source.includes(pragma))
    .map((pragma) => `${label}: missing "${pragma}"`);

const compareDesktopRequiredPragmas = (label: string, source: string): string[] => {
    const failures = compareRequiredPragmas(label, source)
        .filter((failure) => !failure.includes('PRAGMA busy_timeout = 5000;'));
    const configuresBusyTimeout = source.includes('const SQLITE_BUSY_TIMEOUT_MS: u64 = 5_000;')
        && source.includes('busy_timeout(Duration::from_millis(SQLITE_BUSY_TIMEOUT_MS))');
    if (!configuresBusyTimeout) {
        failures.push(`${label}: missing 5000ms busy_timeout connection configuration`);
    }
    return failures;
};

const coreTaskUpdateColumns = (): string[] => unique(
    TASK_SQLITE_COLUMNS.filter((column) => column !== 'id'),
    'TASK_UPSERT_UPDATE_CLAUSE',
);

const coreTaskMigrationColumns = (): string[] => unique(
    TASK_SQLITE_MIGRATION_COLUMNS.map((entry) => entry.name),
    'ensureTaskColumns',
);

type ParsedTaskField = {
    name: string;
    nullability: 'required' | 'optional' | 'optional-nullable';
};

const parseTaskInterfaceFields = (source: string): ParsedTaskField[] => {
    const match = source.match(/export interface Task \{([\s\S]*?)\n\}/);
    if (!match) throw new Error('Could not find Task interface.');
    return match[1]
        .split('\n')
        .map((line) => line.replace(/\/\/.*$/, '').trim())
        .map((line) => line.match(/^([A-Za-z][A-Za-z0-9]*)(\?)?:\s*([^;]+);$/))
        .filter((entry): entry is RegExpMatchArray => entry !== null)
        .map((entry) => ({
            name: entry[1],
            nullability: entry[2]
                ? /\bnull\b/.test(entry[3])
                    ? 'optional-nullable' as const
                    : 'optional' as const
                : 'required' as const,
        }));
};

const assertSuperset = (label: string, actual: Iterable<string>, required: string[]): string[] => {
    const actualSet = new Set(actual);
    const missing = required.filter((field) => !actualSet.has(field));
    return missing.length > 0 ? [`${label} missing: ${missing.join(', ')}`] : [];
};

const compareSet = (label: string, actual: string[], expected: string[]): string[] => {
    const actualSet = new Set(actual);
    const expectedSet = new Set(expected);
    const missing = expected.filter((field) => !actualSet.has(field));
    const extra = actual.filter((field) => !expectedSet.has(field));
    if (missing.length === 0 && extra.length === 0) return [];
    const lines = [`${label}:`];
    if (missing.length > 0) lines.push(`  missing: ${missing.join(', ')}`);
    if (extra.length > 0) lines.push(`  extra: ${extra.join(', ')}`);
    return lines;
};

const requireSourcePattern = (label: string, source: string, pattern: RegExp): string[] => (
    pattern.test(source) ? [] : [`${label} is not derived from the synced SQLite schema.`]
);

const compareTaskInterface = (source: string): string[] => {
    const actual = parseTaskInterfaceFields(source);
    unique(actual.map((field) => field.name), 'Task interface');
    const failures = compareSet(
        'core Task interface',
        actual.map((field) => field.name),
        TASK_SYNC_FIELD_SCHEMA.map((field) => field.name),
    );
    const actualByName = new Map(actual.map((field) => [field.name, field]));
    const mismatches = TASK_SYNC_FIELD_SCHEMA
        .filter((field) => actualByName.get(field.name)?.nullability !== field.nullability)
        .map((field) => {
            const actualNullability = actualByName.get(field.name)?.nullability ?? 'missing';
            return field.name + ' expected ' + field.nullability + ', got ' + actualNullability;
        });
    if (mismatches.length > 0) {
        failures.push('core Task interface nullability:');
        failures.push('  ' + mismatches.join('; '));
    }
    return failures;
};

const failures: string[] = [];

const coreTypes = read(PATHS.coreTypes);
const coreSqliteSchema = read(PATHS.coreSqliteSchema);
const desktopRustStorage = read(PATHS.desktopRustStorage);
const desktopRustProductionStorage = desktopRustStorage.split(/\n#\[cfg\(test\)\]\nmod tests\s*\{/)[0];
const mcpQueries = read(PATHS.mcpQueries);
const ENTITIES: Entity[] = ['task', 'project', 'section', 'area', 'person'];
failures.push(...compareTaskInterface(coreTypes));

const syncSignatureComparableKeys = Object.keys(
    normalizeTaskForContentComparison(TASK_SYNC_SCHEMA_FIXTURE),
);
const syncSignatureExcludedKeys: readonly string[] = TASK_CONTENT_COMPARISON_EXCLUDED_KEYS;
const syncSignatureTaskFieldUnion = Array.from(new Set([
    ...syncSignatureComparableKeys,
    ...syncSignatureExcludedKeys,
]));

const SYNC_SIGNATURE_FIELD_UNION_EXCEPTIONS: string[] = [];
failures.push(...compareSet(
    'sync-signatures.ts task field union',
    syncSignatureTaskFieldUnion,
    TASK_SYNC_FIELD_SCHEMA
        .map((field) => field.name)
        .filter((name) => !SYNC_SIGNATURE_FIELD_UNION_EXCEPTIONS.includes(name)),
));

const requiredCloudTaskPatchFields = Array.from(new Set(
    TASK_SYNC_FIELD_SCHEMA
        .filter((field) => field.cloudWrite === 'create-patch' || field.cloudWrite === 'patch')
        .map((field) => field.name)
));
failures.push(...assertSuperset(
    'cloud CLOUD_TASK_PATCH_ALLOWED_PROP_KEYS',
    CLOUD_TASK_PATCH_ALLOWED_PROP_KEYS as Iterable<string>,
    requiredCloudTaskPatchFields,
));
failures.push(...compareSet('core TASK_SQLITE_COLUMNS', Array.from(TASK_SQLITE_COLUMNS), EXPECTED.task));
failures.push(...compareSet(
    'core TASK_UPSERT_UPDATE_CLAUSE',
    coreTaskUpdateColumns(),
    EXPECTED.task.filter((field) => field !== 'id'),
));
failures.push(...compareSet(
    'core ensureTaskColumns',
    coreTaskMigrationColumns(),
    EXPECTED.task.filter((field) => !['id', 'title', 'status'].includes(field)),
));
failures.push(...requireSourcePattern(
    'MCP task projection',
    mcpQueries,
    /const BASE_TASK_COLUMNS = \[\.\.\.TASK_SQLITE_COLUMNS\];/,
));
failures.push(...requireSourcePattern(
    'MCP project projection',
    mcpQueries,
    /const BASE_PROJECT_COLUMNS = \[\.\.\.PROJECT_SQLITE_COLUMNS\];/,
));

failures.push(...assertSuperset(
    'MCP TASK_WRITE_FIELD_EXCLUSIONS',
    TASK_SYNC_FIELD_SCHEMA
        .filter((field) => field.cloudWrite === 'create-patch' || field.cloudWrite === 'patch')
        .map((field) => field.name),
    Object.keys(TASK_WRITE_FIELD_EXCLUSIONS),
));

for (const entity of ENTITIES) {
    const table = entity === 'person' ? 'people' : `${entity}s`;

    const legacySqlite = entity === 'area'
        ? ['deletedAtBeforeProjectArchive', 'projectArchivedAt']
        : [];
    const expectedSqlite = [...EXPECTED[entity], ...legacySqlite];

    failures.push(...compareSet(`core SQLite schema ${table}`, parseCreateTableColumns(coreSqliteSchema, table), expectedSqlite));
    failures.push(...compareSet(`desktop Rust schema ${table}`, parseCreateTableColumns(desktopRustStorage, table), expectedSqlite));
    failures.push(...compareSet(`desktop Rust storage INSERT ${table}`, parseRustInsertColumns(desktopRustStorage, table), expectedSqlite));

    failures.push(...compareForeignKeys(
        `desktop Rust schema ${table}`,
        parseForeignKeyReferences(desktopRustStorage, table),
        parseForeignKeyReferences(coreSqliteSchema, table)
    ));
}

failures.push(...compareRequiredPragmas('core SQLite schema', coreSqliteSchema));
    failures.push(...compareDesktopRequiredPragmas('desktop Rust schema', desktopRustStorage));

for (const table of ['tasks_fts', 'projects_fts']) {
    const coreDefinitions = parseFtsTableColumnLists(coreSqliteSchema, table);
    if (coreDefinitions.length !== 1) {
        failures.push(`core SQLite ${table} schema: expected one definition, got ${coreDefinitions.length}`);
        continue;
    }
    failures.push(...compareFtsTableDefinitions(
        `desktop Rust ${table} schema`,
        parseFtsTableColumnLists(desktopRustProductionStorage, table),
        coreDefinitions[0],
    ));
}

failures.push(...compareFtsTriggers(
    'desktop Rust',
    parseFtsTriggers(desktopRustProductionStorage),
    parseFtsTriggers(coreSqliteSchema),
));

if (failures.length > 0) {
    console.error('Synced field parity check failed. Update all schema/mapper field lists together.');
    console.error(failures.join('\n'));
    process.exit(1);
}

console.log('Synced field parity check passed.');
