/**
 * Apply SQL migrations from supabase/migrations to DATABASE_URL.
 *
 *   npm run db:migrate              # apply pending migrations
 *   npm run db:migrate -- --status  # list applied / pending
 *
 * Use this for self-managed Postgres (with Supabase Auth schema present) or CI. For a
 * Supabase project you can equally use `supabase db push`. Migrations are applied in
 * filename order, each inside a transaction, and recorded in
 * supabase_migrations.schema_migrations (the same table the Supabase CLI uses, so
 * both tools agree on what has been applied).
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  const statusOnly = process.argv.includes("--status");
  const sql = postgres(url, { max: 1, onnotice: () => {}, ssl: process.env.DATABASE_SSL === "require" ? "require" : false });
  try {
    await sql`create schema if not exists supabase_migrations`;
    await sql`create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text)`;
    const applied = new Set((await sql<{ version: string }[]>`select version from supabase_migrations.schema_migrations`).map((r) => r.version));
    const dir = path.resolve("supabase/migrations");
    const files = (await readdir(dir)).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
    for (const file of files) {
      const version = file.split("_")[0];
      if (applied.has(version)) {
        if (statusOnly) console.log(`applied  ${file}`);
        continue;
      }
      if (statusOnly) {
        console.log(`PENDING  ${file}`);
        continue;
      }
      const body = await readFile(path.join(dir, file), "utf8");
      process.stdout.write(`applying ${file} ... `);
      await sql.begin(async (tx) => {
        await tx.unsafe(body);
        await tx`insert into supabase_migrations.schema_migrations (version, name) values (${version}, ${file.replace(/^\d+_|\.sql$/g, "")})`;
      });
      console.log("ok");
    }
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exitCode = 1;
});
