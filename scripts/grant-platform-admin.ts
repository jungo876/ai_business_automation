/**
 * Grant platform-administrator rights (the SaaS operator role).
 *
 *   npm run admin:grant -- someone@company.com      # one user
 *   npm run admin:grant                             # everyone in PLATFORM_ADMIN_EMAILS
 *
 * The user must have signed up first. Platform admins are never granted through the
 * web UI or API (there is intentionally no write path for app.platform_admins).
 */
import { closeDb, withServiceTx } from "@/server/db/client";
import { env } from "@/server/config/env";

async function main() {
  const emails = (process.argv.slice(2).length ? process.argv.slice(2) : env().PLATFORM_ADMIN_EMAILS).map((e) => e.toLowerCase());
  if (!emails.length) throw new Error("Pass an email or set PLATFORM_ADMIN_EMAILS");
  for (const email of emails) {
    const rows = await withServiceTx((tx) => tx<{ id: string }[]>`select id from auth.users where lower(email) = ${email}`);
    if (!rows[0]) {
      console.warn(`- ${email}: no such user (sign up first)`);
      continue;
    }
    await withServiceTx(async (tx) => {
      await tx`insert into app.platform_admins (user_id) values (${rows[0].id}) on conflict do nothing`;
      await tx`insert into app.audit_logs (actor_type, action, entity_type, entity_id) values ('system', 'platform_admin.grant', 'user', ${rows[0].id})`;
    });
    console.log(`✓ ${email} is now a platform admin`);
  }
}

main()
  .catch((err) => {
    console.error(err.message ?? err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
