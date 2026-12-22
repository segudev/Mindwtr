import type { Task } from './types';

const RTL_CHAR_REGEX = /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/;

export function detectTextDirection(text: string): 'ltr' | 'rtl' {
    return RTL_CHAR_REGEX.test(text) ? 'rtl' : 'ltr';
}

export function resolveAutoTextDirection(text: string): 'ltr' | 'rtl' {
    return detectTextDirection(text);
}

export function resolveTaskTextDirection(task: Task): 'ltr' | 'rtl' {
    const combined = [task.title, task.description].filter(Boolean).join(' ').trim();
    return resolveAutoTextDirection(combined);
}
