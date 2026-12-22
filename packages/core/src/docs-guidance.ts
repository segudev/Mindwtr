export function getDocsGuideUrl(path: string, section?: 'sync-encryption'): string {
    return `https://docs.mindwtr.app/${path}${section ? `#${section}` : ''}`;
}
