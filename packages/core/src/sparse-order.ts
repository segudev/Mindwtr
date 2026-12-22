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

type MovePlan = { orderedIds: readonly string[]; movedIds: readonly string[] };
type ReadOrder = (id: string) => number | undefined;

function blockOrders({ orderedIds, movedIds }: MovePlan, read: ReadOrder): number[] | null {
    const at = orderedIds.indexOf(movedIds[0]);
    const previousId = orderedIds[at - 1];
    const nextId = orderedIds[at + movedIds.length];
    const previous = previousId ? finiteOrder(read(previousId)) : undefined;
    const next = nextId ? finiteOrder(read(nextId)) : undefined;
    if (!previousId) return movedIds.map((_, i) => next === undefined ? i * ORDER_STEP : Math.floor(next) - (movedIds.length - i) * ORDER_STEP);
    if (previous === undefined) return null;
    const step = next === undefined ? ORDER_STEP : Math.floor((next - previous) / (movedIds.length + 1));
    return step < 1 ? null : movedIds.map((_, i) => Math.floor(previous) + (i + 1) * step);
}

export function ordersForMove(plan: MovePlan, read: ReadOrder): Map<string, number> {
    const block = blockOrders(plan, read);
    const placed = block
        ? plan.movedIds.map((id, i) => [id, block[i]] as const)
        : plan.orderedIds.map((id, i) => [id, i * ORDER_STEP] as const);
    return new Map(placed.filter(([id, order]) => read(id) !== order));
}
