const DEFAULT_TASK_COMPLETION_LINGER_MS = 1500;
const TASK_ROW_EXIT_MS = 210;

let lingerMs = DEFAULT_TASK_COMPLETION_LINGER_MS;

export const getTaskCompletionLingerMs = (): number => lingerMs;

export const getTaskRowExitMs = (): number => (lingerMs === 0 ? 0 : TASK_ROW_EXIT_MS);

export const setTaskCompletionLingerMs = (value: number): void => {
    lingerMs = Math.max(0, value);
};

export const resetTaskCompletionLingerMs = (): void => {
    lingerMs = DEFAULT_TASK_COMPLETION_LINGER_MS;
};
