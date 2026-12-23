import { readFile } from "node:fs/promises";
import pg from "pg";
import { config } from "./config";

pg.types.setTypeParser(1082, (v) => v); // DATE stays "YYYY-MM-DD", no timezone shift
pg.types.setTypeParser(1700, Number); // NUMERIC

export const pool = new pg.Pool({ connectionString: config.databaseUrl });

export async function migrate() {
  await pool.query(await readFile(new URL("../sql/001_init.sql", import.meta.url), "utf8"));
}
