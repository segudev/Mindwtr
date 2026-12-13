// Set by the isolated macOS QA window before the renderer starts.
export const thingsDesktop = typeof window !== 'undefined' && '__MINDWTR_QA_DESKTOP__' in window;
