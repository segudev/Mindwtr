import { en } from './locales/en';

/** The app is English only. The type stays because settings and view models still name the language they format for. */
export type Language = 'en';

export type TranslateFn = (key: string) => string;

export const translate: TranslateFn = (key) => en[key] ?? key;

export const getTranslations = (): Record<string, string> => en;

let englishTextToKey: Map<string, string> | null = null;

export function getI18nKeyForEnglishText(text: string): string | undefined {
    if (!englishTextToKey) {
        englishTextToKey = new Map();
        for (const [key, value] of Object.entries(en)) {
            if (englishTextToKey.has(value)) continue;
            englishTextToKey.set(value, key);
        }
    }
    return englishTextToKey.get(text);
}

export function getEnglishI18nValue(key: string): string | undefined {
    return en[key];
}

export function translateWithFallback(t: TranslateFn, key: string, fallback: string): string {
    const translated = t(key);
    return translated && translated !== key ? translated : fallback;
}

export type I18nTemplateValues = Record<string, string | number | boolean | null | undefined>;

export function resolveI18nText(
    t: TranslateFn,
    key: string,
    options?: { fallback?: string; values?: I18nTemplateValues },
): string {
    const translated = t(key);
    const text = translated && translated !== key
        ? translated
        : options?.fallback ?? getEnglishI18nValue(key) ?? key;
    return options?.values ? formatI18nTemplate(text, options.values) : text;
}

const I18N_TEMPLATE_SLOT_PATTERN = /\{\{?\s*([A-Za-z0-9_]+)\s*\}\}?/g;

export function formatI18nTemplate(
    template: string,
    values: I18nTemplateValues,
): string {
    return template.replace(I18N_TEMPLATE_SLOT_PATTERN, (match, key: string) => (
        Object.prototype.hasOwnProperty.call(values, key)
            ? String(values[key] ?? '')
            : match
    ));
}

export const tFallback = translateWithFallback;
