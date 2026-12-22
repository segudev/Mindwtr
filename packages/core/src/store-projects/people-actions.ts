import {
    ensureDeviceId,
    getNextDataChangeAt,
    nextRevision,
    persist,
    replaceEntitiesInArray,
} from '../store-helpers';
import { logWarn } from '../logger';
import { clearDerivedCache } from '../store-settings';
import { getPersonNameKey, normalizePersonName, normalizePersonNote, normalizePersonReferenceLink } from '../people';

import { planPersonMetadataUpdates, planPersonRename, } from '../person-edit';

import { generateUUID as uuidv4 } from '../uuid';
import type { PeopleActions, Person, ProjectActionContext } from './shared';
import { actionFail, actionOk, mutateEntities } from './shared';

export const resolvePersonAddition = (people: readonly Person[], name: string): Person | null => {
    const key = getPersonNameKey(name);
    const matches = (person: Person) => getPersonNameKey(person.name) === key;
    return people.find((person) => !person.deletedAt && matches(person))
        ?? people.find((person) => person.deletedAt && matches(person)) ?? null;
};

export function planPersonAddition(people: readonly Person[], name: string, props: Partial<Person> | undefined,
    id: string, deviceId: string, now: string):
    { kind: 'live' | 'fresh' | 'restored'; before: Person | null; person: Person } | null {
    const normalizedName = normalizePersonName(name);
    if (!normalizedName) return null;
    const before = resolvePersonAddition(people, normalizedName);
    if (before && !before.deletedAt) return { kind: 'live', before, person: before };
    const person: Person = before ? {
        ...before, ...props, name: normalizedName, deletedAt: undefined,
        note: Object.prototype.hasOwnProperty.call(props ?? {}, 'note') ? normalizePersonNote(props?.note) : before.note,
        referenceLink: Object.prototype.hasOwnProperty.call(props ?? {}, 'referenceLink')
            ? normalizePersonReferenceLink(props?.referenceLink) : before.referenceLink,
        rev: nextRevision(before.rev), revBy: deviceId, updatedAt: now,
    } : {
        id, ...props, name: normalizedName,
        note: normalizePersonNote(props?.note), referenceLink: normalizePersonReferenceLink(props?.referenceLink),
        rev: 1, revBy: deviceId, createdAt: props?.createdAt ?? now, updatedAt: now,
    };
    return { kind: before ? 'restored' : 'fresh', before, person };
}

export const personDeleteUpdates = (now: string): Pick<Person, 'deletedAt'> => ({ deletedAt: now });

export const createPeopleActions = ({
    set,
    debouncedSave,
}: ProjectActionContext): PeopleActions => ({
    addPerson: async (name: string, initialProps?: Partial<Person>) => {
        if (!normalizePersonName(name)) return null;
        const now = new Date().toISOString();
        let person: Person | null = null;
        set((state) => {
            const live = resolvePersonAddition(state._allPeople, name);
            if (live && !live.deletedAt) { person = live; return state; }
            const device = ensureDeviceId(state.settings);
            const planned = planPersonAddition(state._allPeople, name, initialProps, uuidv4(), device.deviceId, now);
            if (!planned || planned.kind === 'live') return state;
            const people = planned.before
                ? replaceEntitiesInArray(state._allPeople, [planned.person])
                : [...state._allPeople, planned.person];

            person = planned.before && planned.before.id !== planned.person.id ? null : planned.person;
            persist(set, debouncedSave, state, { people, ...(device.updated ? { settings: device.settings } : {}) });
            return { _allPeople: people, lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt),
                ...(device.updated ? { settings: device.settings } : {}) };
        });
        return person;
    },

    updatePerson: async (id: string, updates: Partial<Person>) => {
        let invalidName = false;
        const result = await mutateEntities({ set, debouncedSave }, {
            collection: 'people',
            select: (state) => state._allPeople.filter((person) => person.id === id),
            buildUpdates: (person) => {
                const normalizedUpdates = planPersonMetadataUpdates(person, updates);
                if (!normalizedUpdates) invalidName = true;
                return normalizedUpdates;
            },
            missingMessage: 'Person not found',
        });
        if (!result.success) {
            const message = result.error ?? 'Person not found';
            logWarn('updatePerson skipped: person not found', {
                scope: 'store',
                category: 'validation',
                context: { id },
            });
            set({ error: message });
            return actionFail(message);
        }
        if (invalidName) {
            const message = 'Person name is required';
            set({ error: message });
            return actionFail(message);
        }
        return result;
    },

    renamePerson: async (id: string, name: string, options?: { updateTasks?: boolean }) => {
        const nextName = normalizePersonName(name);
        if (!nextName) {
            const message = 'Person name is required';
            set({ error: message });
            return actionFail(message);
        }
        const now = new Date().toISOString();
        const changeAt = Date.now();
        let missingPerson = false;
        set((state) => {
            const person = state._allPeople.find((item) => item.id === id);
            if (!person) {
                missingPerson = true;
                return state;
            }
            if (getPersonNameKey(person.name) === getPersonNameKey(nextName) && person.name === nextName) return state;
            const deviceState = ensureDeviceId(state.settings);
            const planned = planPersonRename({ people: state._allPeople, tasks: state._allTasks }, id, nextName,
                options?.updateTasks !== false, deviceState.deviceId, now)!;
            const nextAllPeople = planned.people;
            const nextAllTasks = planned.tasks;

            clearDerivedCache();
            persist(set, debouncedSave, state, {
                people: nextAllPeople,
                tasks: nextAllTasks,
                ...(deviceState.updated ? { settings: deviceState.settings } : {}),
            });
            return {
                _allPeople: nextAllPeople,
                _allTasks: nextAllTasks,
                lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt, changeAt),
                ...(deviceState.updated ? { settings: deviceState.settings } : {}),
            };
        });
        if (missingPerson) {
            const message = 'Person not found';
            set({ error: message });
            return actionFail(message);
        }
        return actionOk();
    },

    deletePerson: async (id: string) => {
        const result = await mutateEntities({ set, debouncedSave }, {
            collection: 'people',
            select: (state) => state._allPeople.filter((person) => person.id === id && !person.deletedAt),
            buildUpdates: (_person, { now }) => personDeleteUpdates(now),
            missingMessage: 'Person not found',
        });
        if (!result.success) {
            const message = result.error ?? 'Person not found';
            set({ error: message });
            return actionFail(message);
        }
        return result;
    },

});
