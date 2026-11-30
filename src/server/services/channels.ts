import type { z } from "zod";
import { withUserTx } from "../db/client";
import { conflict, notFound } from "../http/errors";
import { audit } from "./audit";
import { assertCanManage, type Actor } from "./context";
import type { channelAccountSchema } from "@/lib/validation";

/** WhatsApp numbers connected to a business (Meta phone_number_id -> tenant). */
export interface ChannelAccount {
  id: string;
  phoneNumberId: string;
  displayPhone: string | null;
  botEnabled: boolean;
  isActive: boolean;
  createdAt: string;
}

export async function listWhatsAppAccounts(actor: Actor): Promise<ChannelAccount[]> {
  const rows = await withUserTx(actor.user, (tx) => tx<
    { id: string; external_id: string; display_phone: string | null; bot_enabled: boolean; is_active: boolean; created_at: Date }[]
  >`select id, external_id, display_phone, bot_enabled, is_active, created_at from app.channel_accounts
    where tenant_id = ${actor.tenantId} and channel = 'whatsapp' order by created_at`);
  return rows.map((r) => ({
    id: r.id,
    phoneNumberId: r.external_id,
    displayPhone: r.display_phone,
    botEnabled: r.bot_enabled,
    isActive: r.is_active,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function connectWhatsApp(actor: Actor, input: z.infer<typeof channelAccountSchema>): Promise<void> {
  assertCanManage(actor);
  if (!actor.limits.whatsapp_enabled) {
    throw conflict("WhatsApp is available on the Growth plan and above");
  }
  try {
    await withUserTx(actor.user, async (tx) => {
      const [row] = await tx<{ id: string }[]>`
        insert into app.channel_accounts (tenant_id, channel, external_id, display_phone, bot_enabled)
        values (${actor.tenantId}, 'whatsapp', ${input.phoneNumberId}, ${input.displayPhone}, ${input.botEnabled})
        returning id`;
      await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "channel.connect", entityType: "channel_account", entityId: row.id, ipHash: actor.ipHash });
    });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw conflict("This WhatsApp number is already connected to a business");
    throw err;
  }
}

export async function updateWhatsApp(actor: Actor, id: string, patch: { botEnabled?: boolean; isActive?: boolean }): Promise<void> {
  assertCanManage(actor);
  await withUserTx(actor.user, async (tx) => {
    const rows = await tx`update app.channel_accounts set
        bot_enabled = coalesce(${patch.botEnabled ?? null}, bot_enabled),
        is_active = coalesce(${patch.isActive ?? null}, is_active)
      where tenant_id = ${actor.tenantId} and id = ${id} returning id`;
    if (!rows.length) throw notFound("WhatsApp number");
  });
}

export async function disconnectWhatsApp(actor: Actor, id: string): Promise<void> {
  assertCanManage(actor);
  await withUserTx(actor.user, async (tx) => {
    const rows = await tx`delete from app.channel_accounts where tenant_id = ${actor.tenantId} and id = ${id} returning id`;
    if (!rows.length) throw notFound("WhatsApp number");
    await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "channel.disconnect", entityType: "channel_account", entityId: id, ipHash: actor.ipHash });
  });
}
