export const ORDER_STEP = 1024;

export const finiteOrder = (value: number | null | undefined): number | undefined => (
    typeof value === 'number' && Number.isFinite(value) ? value : undefined
);

export const sparseOrderForMove = (
    nextIds: string[],
    movedId: string,
    orderById: Map<string, number | undefined>,
): number | null => {
    const index = nextIds.indexOf(movedId);
    if (index === -1) return null;

    const previousId = nextIds[index - 1];
    const nextId = nextIds[index + 1];
    const previousOrder = previousId ? finiteOrder(orderById.get(previousId)) : undefined;
    const nextOrder = nextId ? finiteOrder(orderById.get(nextId)) : undefined;

    if (!previousId && !nextId) return finiteOrder(orderById.get(movedId)) ?? 0;
    if (!previousId) return nextOrder === undefined ? 0 : Math.floor(nextOrder) - ORDER_STEP;
    if (previousOrder === undefined) return null;
    if (!nextId) return Math.floor(previousOrder) + ORDER_STEP;
    if (nextOrder === undefined) return Math.floor(previousOrder) + ORDER_STEP;
    const midpoint = Math.floor((previousOrder + nextOrder) / 2);
    if (midpoint <= previousOrder || midpoint >= nextOrder) return null;
    return midpoint;
};
