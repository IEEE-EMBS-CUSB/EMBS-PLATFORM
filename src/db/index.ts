import { Pool } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-serverless";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as schema from "./schema";

export type AppDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

let cachedDb: AppDatabase | null = null;
let cachedPgClient: ReturnType<typeof postgres> | null = null;
let cachedNeonPool: Pool | null = null;

/**
 * Test-only hook allowing Vitest suites to inject an in-memory PGlite Drizzle
 * instance when local Docker Postgres is unavailable.
 */
export function setTestDatabaseOverride(override: AppDatabase | null): void {
  if (process.env.VITEST !== "true" && process.env.NODE_ENV !== "test") {
    throw new Error("setTestDatabaseOverride can only be called in test environments.");
  }
  cachedDb = override;
}

export function getDb(): AppDatabase {
  if (cachedDb) return cachedDb;

  // Opt-in local Docker-less PGlite mode (strictly dev-only, never active in production).
  if (
    process.env.LOCAL_PGLITE_DEV === "true" &&
    process.env.NODE_ENV !== "production"
  ) {
    const g = globalThis as unknown as {
      __embsPgliteDb?: AppDatabase;
    };
    if (!g.__embsPgliteDb) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { PGlite } = require("@electric-sql/pglite") as typeof import("@electric-sql/pglite");
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { drizzle: drizzlePglite } = require("drizzle-orm/pglite") as typeof import("drizzle-orm/pglite");
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const path = require("node:path") as typeof import("node:path");
      const dataDir = path.resolve(process.cwd(), ".pglite-dev");
      const pg = new PGlite(dataDir);
      g.__embsPgliteDb = drizzlePglite(pg, { schema }) as unknown as AppDatabase;
    }
    cachedDb = g.__embsPgliteDb;
    return cachedDb;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL environment variable is required to connect to the database."
    );
  }

  // Use Neon serverless WebSocket Pool for Neon URLs so interactive SQL transactions
  // (`db.transaction`) work atomically in serverless/edge runtimes as well as Node 22+,
  // and Postgres.js over TCP for local Docker / standard PostgreSQL.
  const isNeon = connectionString.includes("neon.tech");

  if (isNeon) {
    if (!cachedNeonPool) {
      cachedNeonPool = new Pool({ connectionString });
    }
    cachedDb = drizzleNeon({ client: cachedNeonPool, schema });
  } else {
    if (!cachedPgClient) {
      cachedPgClient = postgres(connectionString, { max: 10 });
    }
    cachedDb = drizzlePostgres(cachedPgClient, { schema });
  }

  return cachedDb;
}

/**
 * Executes `fn` inside a real PostgreSQL `BEGIN ... COMMIT` transaction
 * (rolling back all writes on any thrown error) across both Neon WebSocket Pool
 * and local Postgres.js clients.
 */
export async function withTransaction<T>(
  fn: (tx: AppDatabase) => Promise<T>
): Promise<T> {
  const instance = getDb();
  // Both NeonDatabase and PostgresJsDatabase implement identical `.transaction(tx => ...)`
  // whose `tx` exposes the full Drizzle PgDatabase query builder API.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (instance as any).transaction(async (tx: AppDatabase) => fn(tx));
}

/**
 * Default lazy database instance proxy.
 * Safe to import across Server Actions, API routes, and Server Components.
 */
export const db = new Proxy({} as AppDatabase, {
  get(_target, prop) {
    const instance = getDb();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (instance as any)[prop];
  },
});
