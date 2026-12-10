import net from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import * as schema from "@/db/schema";
import { setTestDatabaseOverride, type AppDatabase } from "@/db";

export interface EphemeralPostgresHandle {
  appliedMigrations: number;
  stop: () => Promise<void>;
}

export function isLocalPortOpen(
  port: number,
  host = "127.0.0.1",
  timeoutMs = 500
): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    const done = (ok: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/**
 * Spins up an in-memory real PostgreSQL instance (PGlite), applies every
 * Drizzle SQL migration (`0000` through `0021+`) in order, and injects it
 * into `@/db` via `setTestDatabaseOverride`. Zero Docker required, 100% isolated from Neon.
 */
export async function startMigratedPgliteDb(): Promise<EphemeralPostgresHandle> {
  const pg = new PGlite();
  await pg.waitReady;

  const migrations = readMigrationFiles({ migrationsFolder: "./drizzle" });
  let appliedMigrations = 0;

  for (const migration of migrations) {
    await pg.exec("BEGIN;");
    try {
      for (const stmt of migration.sql) {
        const trimmed = stmt.trim();
        if (!trimmed) continue;
        await pg.exec(trimmed);
      }
      await pg.exec("COMMIT;");
      appliedMigrations += 1;
    } catch (err) {
      await pg.exec("ROLLBACK;");
      throw new Error(
        `Migration ${migration.folderMillis} failed on PGlite: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  const pgliteDb = drizzle(pg, { schema }) as unknown as AppDatabase;
  setTestDatabaseOverride(pgliteDb);

  return {
    appliedMigrations,
    stop: async () => {
      setTestDatabaseOverride(null);
      await pg.close();
    },
  };
}
