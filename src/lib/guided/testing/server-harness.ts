/**
 * Test support for issue #141: drives the real server functions of
 * `plans.functions.ts` in-process. Synthetic data only.
 *
 * - The TanStack Start compiler moves every handler of `plans.functions.ts`
 *   into a provider module (`plans.functions.ts?tss-serverfn-split`) and
 *   leaves an RPC stub in the module itself. `serverFunctions()` loads that
 *   provider module, so the real handler bodies run.
 * - `reactStartMock` replaces `@tanstack/react-start`: `createServerFn()`
 *   returns a builder whose `.handler(...)` runs the input validator and then
 *   the real handler with the current fake context, as the framework would on
 *   the server. `serverRpcMock` replaces its `server-rpc` entry.
 * - `FakeDb` is an in-memory stand-in for the two Supabase tables the plan
 *   functions use, supporting exactly the query shapes they call. Values are
 *   copied through JSON on every write and read, as a jsonb column would.
 *
 * Use from a test file:
 *   vi.mock("@tanstack/react-start", async () => (await import("./testing/server-harness")).reactStartMock);
 *   vi.mock("@tanstack/react-start/server-rpc", async () => (await import("./testing/server-harness")).serverRpcMock);
 *   vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
 *   const fns = await serverFunctions();
 */

import type * as PlanFunctions from "../../plans.functions";

type Row = Record<string, unknown>;
const viaJson = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

class FakeQuery implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
  private op: "select" | "insert" | "update" | "delete" = "select";
  private payload: Row | null = null;
  private readonly filters: ((r: Row) => boolean)[] = [];

  constructor(
    private readonly db: FakeDb,
    private readonly table: string,
  ) {}

  select(_columns?: string): this {
    return this;
  }
  insert(row: Row): this {
    this.op = "insert";
    this.payload = row;
    return this;
  }
  update(patch: Row): this {
    this.op = "update";
    this.payload = patch;
    return this;
  }
  delete(): this {
    this.op = "delete";
    return this;
  }
  eq(column: string, value: unknown): this {
    this.filters.push((r) => r[column] === value);
    return this;
  }
  in(column: string, values: unknown[]): this {
    this.filters.push((r) => values.includes(r[column]));
    return this;
  }
  order(_column: string, _opts?: unknown): this {
    return this;
  }

  private run(): Row[] {
    const rows = this.db.rows(this.table);
    const match = (r: Row) => this.filters.every((f) => f(r));
    const now = new Date().toISOString();
    switch (this.op) {
      case "select":
        return rows.filter(match).map(viaJson);
      case "insert": {
        const row: Row = {
          id: `${this.table}_${++this.db.seq}`,
          created_at: now,
          updated_at: now,
          is_complete: false,
          ...viaJson(this.payload ?? {}),
        };
        rows.push(row);
        return [viaJson(row)];
      }
      case "update": {
        const hit = rows.filter(match);
        for (const r of hit) Object.assign(r, viaJson(this.payload ?? {}), { updated_at: now });
        return hit.map(viaJson);
      }
      case "delete": {
        const kept = rows.filter((r) => !match(r));
        const removed = rows.length - kept.length;
        rows.splice(0, rows.length, ...kept);
        return Array.from({ length: removed }, () => ({}));
      }
    }
  }

  maybeSingle() {
    const data = this.run();
    return Promise.resolve({ data: data[0] ?? null, error: null });
  }
  single() {
    const data = this.run();
    return Promise.resolve(
      data.length === 1
        ? { data: data[0], error: null }
        : { data: null, error: { message: `expected one row, found ${data.length}` } },
    );
  }
  then<A = { data: unknown; error: null }, B = never>(
    onFulfilled?: ((v: { data: unknown; error: null }) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve({ data: this.run() as unknown, error: null }).then(
      onFulfilled,
      onRejected,
    );
  }
}

export class FakeDb {
  seq = 0;
  private readonly tables: Record<string, Row[]> = { plans: [], plan_scenarios: [] };

  rows(table: string): Row[] {
    const t = this.tables[table];
    if (!t) throw new Error(`FakeDb has no table ${table}`);
    return t;
  }
  client() {
    return { from: (table: string) => new FakeQuery(this, table) };
  }
  /** Put a row straight into storage, as another writer would. */
  put(table: string, row: Row): Row {
    const full: Row = {
      id: `${table}_${++this.seq}`,
      created_at: "",
      updated_at: "",
      ...viaJson(row),
    };
    this.rows(table).push(full);
    return full;
  }
  /** A stored row, read back as stored. */
  get(table: string, id: string): Row | undefined {
    const r = this.rows(table).find((x) => x["id"] === id);
    return r ? viaJson(r) : undefined;
  }
}

let current: { supabase: unknown; userId: string } | null = null;

/** Use this database, as this user, for every server function call that follows. */
export function useDb(db: FakeDb, userId = "user_synthetic"): void {
  current = { supabase: db.client(), userId };
}

type Handler = (args: { data: unknown; context: unknown }) => unknown;

function createServerFn(_opts?: unknown) {
  let validate: (input: unknown) => unknown = (x) => x;
  const builder = {
    middleware(_m: unknown) {
      return builder;
    },
    inputValidator(v: (input: unknown) => unknown) {
      validate = v;
      return builder;
    },
    // In the provider module the compiler calls handler(rpcStub, realHandler).
    handler(...fns: Handler[]) {
      const real = fns[fns.length - 1]!;
      const execute = async (args: { data: unknown }) => {
        if (!current) throw new Error("useDb() was not called");
        return real({ data: validate(args.data), context: current });
      };
      return Object.assign(execute, { __executeServer: execute });
    },
  };
  return builder;
}

export const reactStartMock = { createServerFn };
export const serverRpcMock = {
  createServerRpc: (_meta: unknown, fn: (opts: unknown) => unknown) => fn,
};

type Fns = typeof PlanFunctions;
type ServerFnName = {
  [K in keyof Fns]: Fns[K] extends (...args: never[]) => Promise<unknown> ? K : never;
}[keyof Fns];

/** The server functions of `plans.functions.ts`, with their real handler bodies. */
export async function serverFunctions(): Promise<Pick<Fns, ServerFnName>> {
  const provider = "../../plans.functions.ts?tss-serverfn-split";
  const mod = (await import(/* @vite-ignore */ provider)) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, fn] of Object.entries(mod)) {
    const m = /^(.*)_createServerFn_handler$/.exec(key);
    if (m?.[1] && typeof fn === "function") out[m[1]] = fn;
  }
  return out as Pick<Fns, ServerFnName>;
}
