/**
 * Minimal in-memory stand-in for the Prisma client, enough for unit tests of services that use
 * findUnique / findFirst / findMany / create / update / updateMany / upsert / count and
 * interactive $transaction. Supports equality, null, { not }, { gt, gte, lt, lte } filters.
 */
type Row = Record<string, unknown>;

function matchValue(v: unknown, cond: unknown): boolean {
  if (cond === null) return v === null || v === undefined;
  if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
  if (typeof cond === 'object' && cond !== null) {
    const c = cond as Record<string, unknown>;
    if ('not' in c) return !matchValue(v, c.not);
    const cmp = (a: unknown, b: unknown) => (a instanceof Date ? a.getTime() : Number(a)) - (b instanceof Date ? b.getTime() : Number(b));
    if (v === null || v === undefined) return false;
    if ('gt' in c && !(cmp(v, c.gt) > 0)) return false;
    if ('gte' in c && !(cmp(v, c.gte) >= 0)) return false;
    if ('lt' in c && !(cmp(v, c.lt) < 0)) return false;
    if ('lte' in c && !(cmp(v, c.lte) <= 0)) return false;
    if ('in' in c) return (c.in as unknown[]).includes(v);
    return true;
  }
  return v === cond;
}
const matches = (row: Row, where: Row = {}) => Object.entries(where).every(([k, c]) => matchValue(row[k], c));

/** Applies an update, including Prisma's { increment } / { decrement } number operations. */
function apply(row: Row, data: Row) {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === 'object' && !(v instanceof Date) && ('increment' in v || 'decrement' in v)) {
      const d = v as { increment?: number; decrement?: number };
      row[k] = Number(row[k] ?? 0) + (d.increment ?? 0) - (d.decrement ?? 0);
    } else row[k] = v;
  }
  return row;
}

let seq = 0;
export function table() {
  const rows: Row[] = [];
  const api = {
    rows,
    findUnique: async ({ where }: { where: Row }) => rows.find((r) => matches(r, where)) ?? null,
    findUniqueOrThrow: async ({ where }: { where: Row }) => {
      const r = rows.find((x) => matches(x, where));
      if (!r) throw new Error('not found');
      return r;
    },
    findFirst: async ({ where }: { where?: Row } = {}) => rows.find((r) => matches(r, where)) ?? null,
    findMany: async ({ where }: { where?: Row } = {}) => rows.filter((r) => matches(r, where)),
    count: async ({ where }: { where?: Row } = {}) => rows.filter((r) => matches(r, where)).length,
    create: async ({ data }: { data: Row }) => {
      const r = { id: `id-${++seq}`, createdAt: new Date(), ...data };
      rows.push(r);
      return r;
    },
    update: async ({ where, data }: { where: Row; data: Row }) => {
      const r = rows.find((x) => matches(x, where));
      if (!r) throw new Error('not found');
      return apply(r, data);
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => apply(r, data));
      return { count: hit.length };
    },
    delete: async ({ where }: { where: Row }) => {
      const i = rows.findIndex((x) => matches(x, where));
      if (i < 0) throw new Error('not found');
      return rows.splice(i, 1)[0];
    },
    deleteMany: async ({ where }: { where?: Row } = {}) => {
      let n = 0;
      for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) { rows.splice(i, 1); n++; }
      return { count: n };
    },
    upsert: async ({ where, update, create }: { where: Row; update: Row; create: Row }) => {
      const r = rows.find((x) => matches(x, where));
      if (r) return apply(r, update);
      return api.create({ data: create });
    },
  };
  return api;
}

export function fakePrisma<T extends string>(...names: T[]) {
  const db = Object.fromEntries(names.map((n) => [n, table()])) as Record<T, ReturnType<typeof table>>;
  return Object.assign(db, { $transaction: async <R>(fn: (tx: unknown) => Promise<R>) => fn(db) });
}
