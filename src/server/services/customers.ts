import type { z } from "zod";
import { withUserTx, type Db } from "../db/client";
import { badRequest, notFound } from "../http/errors";
import { audit } from "./audit";
import { decodeCursor, encodeCursor, type Actor } from "./context";
import { likePattern } from "./leads";
import type { Customer, Page } from "@/lib/types";
import type { customerSchema, customerUpdateSchema } from "@/lib/validation";

interface CustomerRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  address: string | null;
  gstin: string | null;
  notes: string | null;
  tags: string[];
  lifetime_value: string;
  lead_id: string | null;
  created_at: Date;
}

const mapCustomer = (r: CustomerRow): Customer => ({
  id: r.id,
  name: r.name,
  email: r.email,
  phone: r.phone,
  company: r.company,
  address: r.address,
  gstin: r.gstin,
  notes: r.notes,
  tags: r.tags ?? [],
  lifetimeValue: Number(r.lifetime_value),
  leadId: r.lead_id,
  createdAt: r.created_at.toISOString(),
});

const COLS = (db: Db) => db`id, name, email, phone, company, address, gstin, notes, tags, lifetime_value::text, lead_id, created_at`;

export async function listCustomers(
  actor: Actor,
  q: { q?: string; cursor?: string; limit: number },
): Promise<Page<Customer>> {
  const cursor = decodeCursor(q.cursor);
  if (q.cursor && !cursor) throw badRequest("Invalid cursor");
  const rows = await withUserTx(actor.user, (tx) => tx<CustomerRow[]>`
    select ${COLS(tx)} from app.customers
    where tenant_id = ${actor.tenantId} and deleted_at is null
      ${q.q ? tx`and (coalesce(name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(company, '')) ilike ${likePattern(q.q)}` : tx``}
      ${cursor ? tx`and (created_at, id) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)` : tx``}
    order by created_at desc, id desc
    limit ${q.limit + 1}`);
  const hasMore = rows.length > q.limit;
  const page = hasMore ? rows.slice(0, q.limit) : rows;
  const last = page[page.length - 1];
  return { items: page.map(mapCustomer), nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : null };
}

export async function getCustomer(actor: Actor, id: string): Promise<Customer> {
  const rows = await withUserTx(actor.user, (tx) => tx<CustomerRow[]>`
    select ${COLS(tx)} from app.customers where tenant_id = ${actor.tenantId} and id = ${id} and deleted_at is null`);
  if (!rows[0]) throw notFound("Customer");
  return mapCustomer(rows[0]);
}

export async function createCustomer(actor: Actor, input: z.infer<typeof customerSchema>): Promise<Customer> {
  return withUserTx(actor.user, async (tx) => {
    const [row] = await tx<CustomerRow[]>`
      insert into app.customers (tenant_id, name, email, phone, company, address, gstin, notes, tags, lifetime_value)
      values (${actor.tenantId}, ${input.name}, ${input.email}, ${input.phone}, ${input.company}, ${input.address},
              ${input.gstin}, ${input.notes}, ${input.tags}::text[], ${input.lifetimeValue})
      returning ${COLS(tx)}`;
    await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "customer.create", entityType: "customer", entityId: row.id, ipHash: actor.ipHash });
    return mapCustomer(row);
  });
}

export async function updateCustomer(actor: Actor, id: string, patch: z.infer<typeof customerUpdateSchema>): Promise<Customer> {
  return withUserTx(actor.user, async (tx) => {
    const cur = await tx<CustomerRow[]>`
      select ${COLS(tx)} from app.customers where tenant_id = ${actor.tenantId} and id = ${id} and deleted_at is null for update`;
    const c = cur[0];
    if (!c) throw notFound("Customer");
    const pick = <K extends keyof typeof patch>(k: K, fallback: unknown) => (patch[k] !== undefined ? patch[k] : fallback);
    const [row] = await tx<CustomerRow[]>`
      update app.customers set
        name = ${pick("name", c.name) as string},
        email = ${pick("email", c.email) as string | null},
        phone = ${pick("phone", c.phone) as string | null},
        company = ${pick("company", c.company) as string | null},
        address = ${pick("address", c.address) as string | null},
        gstin = ${pick("gstin", c.gstin) as string | null},
        notes = ${pick("notes", c.notes) as string | null},
        tags = ${pick("tags", c.tags) as string[]}::text[],
        lifetime_value = ${pick("lifetimeValue", c.lifetime_value) as number}
      where tenant_id = ${actor.tenantId} and id = ${id}
      returning ${COLS(tx)}`;
    await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "customer.update", entityType: "customer", entityId: id, ipHash: actor.ipHash, metadata: { fields: Object.keys(patch) } });
    return mapCustomer(row);
  });
}

export async function deleteCustomer(actor: Actor, id: string): Promise<void> {
  await withUserTx(actor.user, async (tx) => {
    const rows = await tx`update app.customers set deleted_at = now()
      where tenant_id = ${actor.tenantId} and id = ${id} and deleted_at is null returning id`;
    if (!rows.length) throw notFound("Customer");
    await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "customer.delete", entityType: "customer", entityId: id, ipHash: actor.ipHash });
  });
}
