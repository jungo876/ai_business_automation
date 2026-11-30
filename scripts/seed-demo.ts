/**
 * Seed a realistic DEMO workspace for sales demos and local development.
 *
 *   npm run seed:demo
 *
 * Creates (idempotently):
 *   - admin@demo.local   platform admin
 *   - owner@demo.local   owner of "Demo Dental Clinic"
 *   - staff@demo.local   member of "Demo Dental Clinic"
 *   password for all: DemoPassw0rd!
 * plus ~45 sample leads over the last 30 days, customers, workflows and a knowledge
 * document. All data is fictional and clearly labelled as demo data.
 *
 * Refuses to run when APP_ENV=production.
 */
import { supabaseAdmin } from "@/server/auth/admin";
import { closeDb, withServiceTx, withUserTx, jsonb } from "@/server/db/client";
import { env } from "@/server/config/env";

const PASSWORD = "DemoPassw0rd!";
const USERS = [
  { email: "admin@demo.local", name: "Platform Admin" },
  { email: "owner@demo.local", name: "Dr. Anjali Mehta" },
  { email: "staff@demo.local", name: "Rohan (Front Desk)" },
];

const FIRST = ["Aarav", "Vivaan", "Aditya", "Diya", "Ananya", "Ishaan", "Kavya", "Arjun", "Meera", "Rohit", "Sneha", "Kabir", "Priya", "Neha", "Rahul", "Pooja", "Siddharth", "Tanvi", "Varun", "Zara"];
const LAST = ["Sharma", "Patel", "Iyer", "Reddy", "Gupta", "Nair", "Singh", "Joshi", "Kulkarni", "Desai", "Menon", "Bose"];
const NEEDS = [
  "Need a teeth cleaning appointment this week",
  "What is the cost of a root canal?",
  "Looking for braces for my 12 year old",
  "Do you offer teeth whitening? Price?",
  "Tooth pain since 2 days, need urgent appointment",
  "Do you accept insurance (Star Health)?",
  "Want to book a dental check-up for family of 4",
  "Interested in dental implants consultation",
];
const STATUSES = ["new", "new", "contacted", "contacted", "qualified", "proposal", "won", "won", "lost"] as const;
const SOURCES = ["website_form", "chatbot", "chatbot", "manual", "whatsapp", "website_form"] as const;

const FAQ = `Demo Dental Clinic — Frequently asked questions (DEMO DATA)

Timings: Monday to Saturday 9:00 am to 8:00 pm. Sunday 10:00 am to 2:00 pm (emergencies only).
Address: 3rd floor, Sample Arcade, MG Road, Pune 411001. Free parking in the basement.

Prices (indicative):
- Consultation: Rs 500 (adjusted against treatment)
- Scaling & polishing (teeth cleaning): Rs 1,500
- Tooth-coloured filling: Rs 1,200 to Rs 2,500 per tooth
- Root canal treatment: from Rs 6,500 (molar), crown extra
- Teeth whitening (in-clinic): Rs 9,000
- Braces: metal from Rs 35,000; ceramic from Rs 55,000; clear aligners from Rs 90,000
- Dental implant: from Rs 30,000 per implant

Payments: UPI, cards, cash. No-cost EMI available on treatments above Rs 20,000.
Insurance: We provide documents for reimbursement; we do not offer cashless insurance.
Emergency: Call +91 90000 00000. Same-day appointments for pain and swelling.
Cancellation: Please inform at least 4 hours before your appointment.`;

function pick<T>(arr: readonly T[], i: number): T {
  return arr[i % arr.length];
}

async function ensureUser(email: string, name: string): Promise<string> {
  const admin = supabaseAdmin();
  const existing = await withServiceTx((tx) => tx<{ id: string }[]>`select id from auth.users where email = ${email}`);
  if (existing[0]) return existing[0].id;
  const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: name } });
  if (error || !data.user) throw error ?? new Error(`could not create ${email}`);
  return data.user.id;
}

async function main() {
  if (env().APP_ENV === "production") throw new Error("Refusing to seed demo data in production");


  const ids: string[] = [];
  for (const u of USERS) ids.push(await ensureUser(u.email, u.name));

  const [aId, oId, sId] = ids;

  await withServiceTx((tx) => tx`insert into app.platform_admins (user_id) values (${aId}) on conflict do nothing`);

  const owner = { userId: oId, email: "owner@demo.local" };
  let [tenant] = await withServiceTx((tx) => tx<{ id: string }[]>`select id from app.tenants where slug = 'demo-dental-clinic'`);
  if (!tenant) {
    const settings = {
      industry: "Clinic / Healthcare",
      phone: "+919000000000",
      email: "hello@demo-dental.example",
      website: "https://demo-dental.example",
      city: "Pune",
      notifyEmails: ["owner@demo.local"],
      allowedOrigins: [],
    };
    [tenant] = await withUserTx(owner, (tx) => tx<{ id: string }[]>`
      select app.create_tenant('Demo Dental Clinic', 'demo-dental-clinic', ${jsonb(settings)}) as id`);
  }
  const tenantId = tenant.id;
  await withServiceTx(async (tx) => {
    await tx`insert into app.tenant_members (tenant_id, user_id, role) values (${tenantId}, ${sId}, 'member') on conflict do nothing`;
    await tx`update app.tenants set plan_id = 'growth', status = 'active' where id = ${tenantId}`;
    await tx`update app.ai_settings set assistant_name = 'Asha', welcome_message = 'Namaste! I''m Asha from Demo Dental Clinic. Ask me about timings, prices or appointments.',
             system_instructions = 'Be warm and reassuring. For pain or swelling, always share the emergency number. Suggest booking a consultation when relevant.'
             where tenant_id = ${tenantId}`;
  });

  const [{ n }] = await withServiceTx((tx) => tx<{ n: number }[]>`select count(*)::int as n from app.leads where tenant_id = ${tenantId}`);
  if (n < 10) {
    await withServiceTx(async (tx) => {
      for (let i = 0; i < 45; i++) {
        const name = `${pick(FIRST, i * 7)} ${pick(LAST, i * 3)}`;
        const status = pick(STATUSES, i);
        const source = pick(SOURCES, i * 5);
        const daysAgo = (i * 17) % 30;
        const value = [1500, 6500, 9000, 35000, 30000, 2500][i % 6];
        const [lead] = await tx<{ id: string }[]>`
          insert into app.leads (tenant_id, name, email, phone, message, source, status, deal_value, tags, assigned_to,
                                 created_at, updated_at, last_activity_at)
          values (${tenantId}, ${name}, ${`${name.toLowerCase().replace(/\s+/g, ".")}@example.com`},
                  ${`+9198${String(10000000 + i * 7919).slice(0, 8)}`}, ${pick(NEEDS, i)}, ${source}, ${status}, ${value},
                  ${i % 4 === 0 ? ["priority"] : []}::text[], ${i % 3 === 0 ? sId : oId},
                  now() - make_interval(days => ${daysAgo}, hours => ${i % 12}),
                  now() - make_interval(days => ${Math.max(0, daysAgo - 1)}),
                  now() - make_interval(days => ${Math.max(0, daysAgo - 1)}))
          returning id`;
        await tx`insert into app.activities (tenant_id, lead_id, type, body, created_at)
                 values (${tenantId}, ${lead.id}, 'created', ${`Captured via ${source.replace("_", " ")}`}, now() - make_interval(days => ${daysAgo}))`;
        if (status !== "new") {
          await tx`insert into app.activities (tenant_id, lead_id, actor_user_id, type, body, created_at)
                   values (${tenantId}, ${lead.id}, ${oId}, 'call', 'Spoke to patient, shared prices and available slots.', now() - make_interval(days => ${Math.max(0, daysAgo - 1)}))`;
        }
        if (status === "won") {
          await tx`insert into app.customers (tenant_id, name, email, phone, lifetime_value, lead_id, created_at)
                   values (${tenantId}, ${name}, ${`${name.toLowerCase().replace(/\s+/g, ".")}@example.com`}, null, ${value}, ${lead.id},
                           now() - make_interval(days => ${Math.max(0, daysAgo - 2)}))`;
        }
      }
      await tx`
        insert into app.workflows (tenant_id, name, description, trigger, conditions, steps, is_active, created_by)
        values (${tenantId}, 'Instant welcome email', 'Thanks every new enquiry and notifies the team.', 'lead.created', '{}'::jsonb,
                ${jsonb([
                  { type: "send_email", to: "lead", subject: "Thanks for contacting {{business.name}}", body: "Hi {{lead.name}},\n\nThank you for reaching out. Our team will call you shortly.\n\nFor emergencies call {{business.phone}}.\n\n{{business.name}}" },
                  { type: "add_note", body: "Welcome email sent automatically" },
                ])}, true, ${oId}),
               (${tenantId}, '2-day follow-up', 'Reminder if not yet booked; stops when won/lost.', 'lead.created', '{"sources":["chatbot","website_form"]}'::jsonb,
                ${jsonb([
                  { type: "wait", minutes: 2880 },
                  { type: "send_email", to: "lead", subject: "Still looking for a dentist?", body: "Hi {{lead.name}}, we have slots available this week. Reply to book." },
                ])}, true, ${oId})`;
    });
  }

  // Knowledge document (stored in Supabase Storage, ingested by the worker).
  const [doc] = await withServiceTx((tx) => tx`select id from app.documents where tenant_id = ${tenantId} and deleted_at is null limit 1`);
  if (!doc) {
    const { uploadDocument } = await import("@/server/services/documents");
    const [limitsRow] = await withServiceTx((tx) => tx<{ limits: Record<string, unknown> }[]>`
      select p.limits from app.tenants t join app.plans p on p.id = t.plan_id where t.id = ${tenantId}`);
    await uploadDocument(
      { user: owner, tenantId, role: "owner", limits: limitsRow.limits },
      { name: "demo-clinic-faq.txt", data: Buffer.from(FAQ) },
      "Clinic FAQ & price list",
    );
  }

  // WhatsApp demo number + appointments + a sample inbox conversation (idempotent).
  await withServiceTx(async (tx) => {
    await tx`insert into app.channel_accounts (tenant_id, channel, external_id, display_phone, bot_enabled)
             values (${tenantId}, 'whatsapp', '100000000000001', '+919000000000', true)
             on conflict (channel, external_id) do nothing`;
    const [{ n: appts }] = await tx<{ n: number }[]>`select count(*)::int as n from app.appointments where tenant_id = ${tenantId}`;
    if (appts === 0) {
      const leads = await tx<{ id: string; name: string; phone: string | null; email: string | null }[]>`
        select id, name, phone, email from app.leads where tenant_id = ${tenantId} and status in ('qualified', 'proposal') limit 4`;
      const slots = [
        { days: 0, hour: 17, title: "Teeth cleaning" },
        { days: 1, hour: 11, title: "Root canal consultation" },
        { days: 1, hour: 16, title: "Braces consultation" },
        { days: 3, hour: 12, title: "Whitening session" },
      ];
      for (let i = 0; i < Math.min(leads.length, slots.length); i++) {
        const l = leads[i];
        const s = slots[i];
        await tx`insert into app.appointments (tenant_id, lead_id, title, customer_name, customer_phone, customer_email, starts_at, duration_minutes, created_by)
                 values (${tenantId}, ${l.id}, ${s.title}, ${l.name}, ${l.phone}, ${l.email},
                         date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'
                           + make_interval(days => ${s.days}, hours => ${s.hour}), 30, ${oId})`;
      }
    }
    const [{ n: convs }] = await tx<{ n: number }[]>`select count(*)::int as n from app.conversations where tenant_id = ${tenantId} and channel = 'whatsapp'`;
    if (convs === 0) {
      const [c] = await tx<{ id: string }[]>`
        insert into app.conversations (tenant_id, channel, visitor_id, title, contact_name, contact_phone, mode, needs_attention,
                                       unread_count, message_count, last_customer_message_at, last_message_at)
        values (${tenantId}, 'whatsapp', '919811112222', 'Do you do dental implants?', 'Sunita Verma', '+919811112222', 'bot', true,
                1, 2, now() - interval '20 minutes', now() - interval '19 minutes')
        returning id`;
      await tx`insert into app.messages (tenant_id, conversation_id, role, content, outcome, created_at)
               values (${tenantId}, ${c.id}, 'user', 'Hello, do you do dental implants? What is the EMI option?', 'human', now() - interval '20 minutes'),
                      (${tenantId}, ${c.id}, 'assistant', 'Yes, we offer dental implants from Rs 30,000 per implant, and no-cost EMI is available on treatments above Rs 20,000. Would you like to book a consultation?', 'ok', now() - interval '19 minutes')`;
    }
  });

  const [w] = await withServiceTx((tx) => tx<{ widget_key: string }[]>`select widget_key from app.tenants where id = ${tenantId}`);
  console.log(`
Demo data ready (all data is fictional).
  Platform admin : admin@demo.local / ${PASSWORD}
  Business owner : owner@demo.local / ${PASSWORD}
  Staff member   : staff@demo.local / ${PASSWORD}
  Widget preview : ${env().APP_URL}/widget/${w.widget_key}
Start the worker (npm run worker) so the knowledge document gets processed.
  WhatsApp demo  : npm run wa:simulate -- "Do you open on Sunday?"   (then open /dashboard/inbox)`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
