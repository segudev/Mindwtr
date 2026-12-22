import { getPersonNameKey, normalizePersonName, normalizePersonNote, normalizePersonReferenceLink } from './people';

import { nextRevision } from './store-helpers';
import type { Person, Task } from './types';

export type PersonEditRows = { people: Person[]; tasks: Task[] };
export type PersonEditResult = { id: string; personId: string; name: string };
export type PersonEditScope = { person: Person; destination: Person | null; tasks: Task[] };
export type PersonEditEffect = { people: Array<{ before: Person; after: Person }>;
    tasks: Array<{ before: Task; after: Task }> };

export function planPersonMetadataUpdates(person: Person, updates: Partial<Person>): Partial<Person> | null {
    const name = updates.name !== undefined ? normalizePersonName(updates.name) : person.name;
    if (!name) return null;
    return { ...updates, name,
        note: Object.prototype.hasOwnProperty.call(updates, 'note') ? normalizePersonNote(updates.note) : person.note,
        referenceLink: Object.prototype.hasOwnProperty.call(updates, 'referenceLink')
            ? normalizePersonReferenceLink(updates.referenceLink) : person.referenceLink };
}

export const selectPersonRenameDestination = (people: readonly Person[], id: string, name: string): Person | null =>
    people.find((row) => row.id !== id && !row.deletedAt && getPersonNameKey(row.name) === getPersonNameKey(name)) ?? null;

export function planPersonRename(rows: PersonEditRows, id: string, name: string, updateTasks: boolean,
    deviceId: string, now: string): (PersonEditRows & { changed: boolean; result: PersonEditResult }) | null {
    const source = rows.people.find((row) => row.id === id);
    const nextName = normalizePersonName(name);
    if (!source || !nextName) return null;
    if (getPersonNameKey(source.name) === getPersonNameKey(nextName) && source.name === nextName)
        return { ...rows, changed: false, result: { id, personId: id, name: source.name } };
    const destination = selectPersonRenameDestination(rows.people, id, nextName);
    const people = rows.people.map((row) => {
        if (row.id === id) return { ...row, ...(destination ? { deletedAt: now } : { name: nextName }),
            updatedAt: now, rev: nextRevision(row.rev), revBy: deviceId };
        if (row.id === destination?.id) return { ...row, note: row.note ?? source.note,
            referenceLink: row.referenceLink ?? source.referenceLink,
            updatedAt: now, rev: nextRevision(row.rev), revBy: deviceId };
        return row;
    });
    const oldKey = getPersonNameKey(source.name);
    const tasks = updateTasks ? rows.tasks.map((row) => row.deletedAt || getPersonNameKey(row.assignedTo) !== oldKey
        ? row : { ...row, assignedTo: nextName, updatedAt: now, rev: nextRevision(row.rev), revBy: deviceId }) : rows.tasks;
    return { people, tasks, changed: true, result: { id, personId: destination?.id ?? id,
        name: destination?.name ?? nextName } };
}

