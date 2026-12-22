export const RECOVERY_SNAPSHOT_FILE_PATTERN = /^data\.(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})(?:\.(\d{3})(?:\.(\d+))?)?\.snapshot\.json$/u;

export const sortRecoverySnapshotNames = (names: readonly string[]): string[] => names
    .map((name) => {
        const match = name.match(RECOVERY_SNAPSHOT_FILE_PATTERN);
        if (!match) return null;
        return {
            name,
            timestampKey: `${match[1]}.${match[2] ?? '000'}`,
            collisionIndex: Number(match[3] ?? 0),
        };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort((left, right) =>
        right.timestampKey.localeCompare(left.timestampKey)
        || right.collisionIndex - left.collisionIndex
    )
    .map(({ name }) => name);

export const formatRecoverySnapshotLabel = (fileName: string): string => {
    const match = fileName.match(
        /^data\.(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:\.(\d{3})(?:\.\d+)?)?\.snapshot\.json$/i,
    );
    if (!match) return fileName;
    const [, datePart, hour, minute, second, milliseconds = '000'] = match;
    const localDate = new Date(`${datePart}T${hour}:${minute}:${second}.${milliseconds}Z`);
    return `${localDate.toLocaleDateString()} ${localDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};
