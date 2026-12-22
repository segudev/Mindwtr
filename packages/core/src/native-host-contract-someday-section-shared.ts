export const SOMEDAY_SECTION_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export const SOMEDAY_SECTION_REQUEST_BYTES = 1_000_000;

export const hasUnpairedSurrogate = (value: string): boolean => {
    for (let index = 0; index < value.length; index++) {
        const unit = value.charCodeAt(index);
        if (unit >= 0xd800 && unit <= 0xdbff) {
            if (index + 1 >= value.length || value.charCodeAt(++index) < 0xdc00 || value.charCodeAt(index) > 0xdfff) return true;
        } else if (unit >= 0xdc00 && unit <= 0xdfff) return true;
    }
    return false;
};

export const validSomedaySectionTitle = (value: unknown): value is string =>
    typeof value === 'string' && Boolean(value.trim()) && value.length <= 200
    && !value.includes('\0') && !hasUnpairedSurrogate(value);

