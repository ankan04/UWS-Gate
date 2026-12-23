import { readdir, readFile } from "node:fs/promises";
import pg from "pg";
import { config } from "./config";

pg.types.setTypeParser(1082, (v) => v); // DATE stays "YYYY-MM-DD", no timezone shift
pg.types.setTypeParser(1700, Number); // NUMERIC

export const pool = new pg.Pool({ connectionString: config.databaseUrl });

/** Run `work` in one transaction: all of it is saved, or none of it. */
export async function transaction<T>(work: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  let broken: Error | undefined;
  try {
    await db.query("BEGIN");
    const result = await work(db);
    await db.query("COMMIT");
    return result;
  } catch (e) {
    await db.query("ROLLBACK").catch((x) => { broken = x; });
    throw e;
  } finally { db.release(broken); }
}

/** Runs each file in sql/ once, in order. */
export async function migrate() {
  const folder = new URL("../sql/", import.meta.url);
  const files = (await readdir(folder)).filter((f) => f.endsWith(".sql")).sort();
  await transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(872001)"); // two servers starting together
    await db.query("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
    const done = new Set((await db.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
    for (const f of files) {
      if (done.has(f)) continue;
      await db.query(await readFile(new URL(f, folder), "utf8"));
      await db.query("INSERT INTO schema_migrations (name) VALUES ($1)", [f]);
    }
  });
}
