/** How long a just-completed row stays visible, checked, before it leaves the list. */
const DEFAULT_TASK_COMPLETION_LINGER_MS = 1500;
const TASK_ROW_EXIT_MS = 210;

let lingerMs = DEFAULT_TASK_COMPLETION_LINGER_MS;

export const getTaskCompletionLingerMs = (): number => lingerMs;

export const getTaskRowExitMs = (): number => (lingerMs === 0 ? 0 : TASK_ROW_EXIT_MS);

/** Tests set this to 0 so completions commit on the next tick. */
export const setTaskCompletionLingerMs = (value: number): void => {
    lingerMs = Math.max(0, value);
};

export const resetTaskCompletionLingerMs = (): void => {
    lingerMs = DEFAULT_TASK_COMPLETION_LINGER_MS;
};
