/** Project snapshots contain only JSON data; use the same ordering semantics as stored snapshots. */
export const sameProjectValue = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
