"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { AlertCircle, Bot, CheckCheck, Globe, Inbox as InboxIcon, MessageCircle, RotateCcw, SendHorizonal, UserRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge, EmptyState, Notice, Skeleton } from "@/components/ui/feedback";
import { Select } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api-client";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";
import type { ChatSource } from "@/lib/types";

interface Item {
  id: string;
  channel: "widget" | "whatsapp" | "dashboard";
  title: string;
  contactName: string | null;
  contactPhone: string | null;
  leadId: string | null;
  leadName: string | null;
  mode: "bot" | "human";
  status: "open" | "closed";
  needsAttention: boolean;
  unreadCount: number;
  assignedTo: string | null;
  assigneeName: string | null;
  lastMessage: string | null;
  lastMessageRole: string | null;
  lastMessageAt: string;
}

interface Msg {
  id: string;
  role: "user" | "assistant" | "agent";
  content: string;
  sources: ChatSource[];
  outcome: string;
  authorName: string | null;
  deliveryStatus: string | null;
  createdAt: string;
}

type Filter = "all" | "attention" | "unread" | "mine";

function displayName(i: Item) {
  return i.contactName || i.leadName || (i.channel === "whatsapp" ? i.contactPhone : "Website visitor") || "Visitor";
}

export function InboxView({
  initialItems,
  initialSelected,
  currentUserId,
  members,
}: {
  initialItems: Item[];
  initialSelected: string | null;
  currentUserId: string;
  members: Array<{ userId: string; name: string }>;
}) {
  const toast = useToast();
  const [items, setItems] = useState(initialItems);
  const [selected, setSelected] = useState<string | null>(initialSelected);
  const [filter, setFilter] = useState<Filter>("all");
  const [status, setStatus] = useState<"open" | "closed">("open");
  const [thread, setThread] = useState<{ id: string; messages: Msg[] } | null>(null);
  const [canSendFreeText, setCanSendFreeText] = useState(true);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const current = items.find((i) => i.id === selected) ?? null;

  const loadList = useCallback(async (f: Filter = filter, st: "open" | "closed" = status) => {
    const p = new URLSearchParams({ status: st });
    if (f !== "all") p.set("filter", f);
    try {
      const r = await api<{ items: Item[] }>(`/inbox?${p}`);
      setItems(r.items);
    } catch {
      /* keep last list */
    }
  }, [filter, status]);

  const loadThread = useCallback(async (id: string) => {
    try {
      const r = await api<{ messages: Msg[]; canSendFreeText: boolean }>(`/inbox/${id}`);
      setThread((prev) =>
        prev && prev.id === id && prev.messages.length === r.messages.length && prev.messages.at(-1)?.id === r.messages.at(-1)?.id
          ? prev
          : { id, messages: r.messages },
      );
      setCanSendFreeText(r.canSendFreeText);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setSelected(null);
    }
  }, []);

  const messages = thread && thread.id === selected ? thread.messages : null;

  // Live updates by polling (list every 5s, open thread every 3s). Data is fetched in
  // timer callbacks; the first thread fetch fires immediately via a 0ms timeout.
  useEffect(() => {
    const t = setInterval(() => void loadList(), 5000);
    return () => clearInterval(t);
  }, [loadList]);

  useEffect(() => {
    if (!selected) return;
    const first = setTimeout(() => loadThread(selected), 0);
    const t = setInterval(() => loadThread(selected), 3000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [selected, loadThread]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages?.length]);

  async function patch(body: Record<string, unknown>, okMsg: string) {
    if (!current) return;
    try {
      await api(`/inbox/${current.id}`, { method: "PATCH", body });
      toast(okMsg);
      await loadList();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Update failed", "error");
    }
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!current || !draft.trim()) return;
    setSending(true);
    try {
      const m = await api<Msg>(`/inbox/${current.id}/reply`, { body: { text: draft.trim() } });
      setThread((prev) => (prev && prev.id === current.id ? { id: prev.id, messages: [...prev.messages, m] } : prev));
      setDraft("");
      await loadList();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not send", "error");
    } finally {
      setSending(false);
    }
  }

  const FILTERS: Array<[Filter, string]> = [
    ["all", "All"],
    ["attention", "Needs reply"],
    ["unread", "Unread"],
    ["mine", "Assigned to me"],
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
      <Card className="flex max-h-[75vh] min-h-[60vh] flex-col overflow-hidden">
        <div className="space-y-2 border-b border-slate-100 p-3">
          <div className="flex flex-wrap gap-1">
            {FILTERS.map(([key, label]) => (
              <button
                key={key}
                onClick={() => {
                  setFilter(key);
                  void loadList(key, status);
                }}
                className={cn("rounded-full px-3 py-1 text-xs font-medium", filter === key ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}
              >
                {label}
              </button>
            ))}
          </div>
          <Select value={status} onChange={(e) => { const st = e.target.value as "open" | "closed"; setStatus(st); void loadList(filter, st); }} className="h-8 text-xs" aria-label="Status">
            <option value="open">Open conversations</option>
            <option value="closed">Closed conversations</option>
          </Select>
        </div>
        {items.length === 0 ? (
          <EmptyState
            icon={<InboxIcon className="h-6 w-6" />}
            title="Nothing here"
            description="Website chats and WhatsApp messages will appear here as they arrive."
          />
        ) : (
          <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto">
            {items.map((i) => (
              <li key={i.id}>
                <button onClick={() => setSelected(i.id)} className={cn("w-full px-4 py-3 text-left hover:bg-slate-50", i.id === selected && "bg-brand-50")}>
                  <div className="flex items-center gap-2">
                    {i.channel === "whatsapp" ? (
                      <MessageCircle className="h-4 w-4 shrink-0 text-emerald-600" aria-label="WhatsApp" />
                    ) : (
                      <Globe className="h-4 w-4 shrink-0 text-sky-600" aria-label="Website" />
                    )}
                    <span className={cn("flex-1 truncate text-sm", i.unreadCount ? "font-semibold text-slate-900" : "font-medium text-slate-700")}>{displayName(i)}</span>
                    <span className="shrink-0 text-xs text-slate-400">{timeAgo(i.lastMessageAt)}</span>
                  </div>
                  <p className="mt-1 truncate text-xs text-slate-500">
                    {i.lastMessageRole === "agent" ? "You: " : i.lastMessageRole === "assistant" ? "AI: " : ""}
                    {i.lastMessage ?? ""}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {i.needsAttention && <Badge tone="red">Needs reply</Badge>}
                    {i.unreadCount > 0 && <Badge tone="brand">{i.unreadCount} new</Badge>}
                    <Badge tone={i.mode === "bot" ? "gray" : "amber"}>{i.mode === "bot" ? "AI answering" : `Human${i.assigneeName ? `: ${i.assigneeName}` : ""}`}</Badge>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="flex h-[75vh] flex-col overflow-hidden">
        {!current ? (
          <EmptyState icon={<InboxIcon className="h-6 w-6" />} title="Select a conversation" />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-semibold text-slate-900">
                  {displayName(current)}
                  <Badge tone={current.channel === "whatsapp" ? "green" : "blue"}>{current.channel === "whatsapp" ? "WhatsApp" : "Website"}</Badge>
                </p>
                <p className="text-xs text-slate-500">
                  {current.contactPhone ?? ""}
                  {current.leadId && (
                    <>
                      {current.contactPhone ? " · " : ""}
                      <Link href={`/dashboard/leads/${current.leadId}`} className="font-medium text-brand-700 hover:underline">
                        View lead
                      </Link>
                    </>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {current.mode === "bot" ? (
                  <Button size="sm" variant="outline" onClick={() => patch({ mode: "human", assignedTo: currentUserId }, "You're now handling this conversation")}>
                    <UserRound className="h-4 w-4" aria-hidden /> Take over
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => patch({ mode: "bot" }, "The AI assistant will answer again")}>
                    <Bot className="h-4 w-4" aria-hidden /> Hand back to AI
                  </Button>
                )}
                <Select
                  value={current.assignedTo ?? ""}
                  onChange={(e) => patch({ assignedTo: e.target.value || null }, "Assignment updated")}
                  className="h-8 w-40 text-xs"
                  aria-label="Assign to"
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>{m.name}</option>
                  ))}
                </Select>
                {current.status === "open" ? (
                  <Button size="sm" variant="ghost" onClick={() => patch({ status: "closed" }, "Conversation closed")}>
                    <CheckCheck className="h-4 w-4" aria-hidden /> Close
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => patch({ status: "open" }, "Conversation reopened")}>
                    <RotateCcw className="h-4 w-4" aria-hidden /> Reopen
                  </Button>
                )}
                {current.needsAttention && (
                  <button onClick={() => patch({ needsAttention: false }, "Marked as handled")} className="rounded p-1 text-slate-400 hover:text-slate-600" aria-label="Clear needs-reply flag" title="Clear needs-reply flag">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/50 p-4">
              {messages === null ? (
                <>
                  <Skeleton className="h-10 w-2/3" />
                  <Skeleton className="ml-auto h-10 w-1/2" />
                </>
              ) : (
                messages.map((m) => (
                  <div key={m.id} className={cn("flex", m.role === "user" ? "justify-start" : "justify-end")}>
                    <div
                      className={cn(
                        "max-w-[75%] rounded-2xl px-3 py-2 text-sm",
                        m.role === "user" && "rounded-bl-sm border border-slate-200 bg-white text-slate-800",
                        m.role === "assistant" && "rounded-br-sm bg-slate-200 text-slate-800",
                        m.role === "agent" && "rounded-br-sm bg-brand-600 text-white",
                      )}
                    >
                      <p className="whitespace-pre-wrap break-words">{m.content}</p>
                      <p className={cn("mt-1 text-[11px]", m.role === "agent" ? "text-brand-100" : "text-slate-400")} title={formatDateTime(m.createdAt)}>
                        {m.role === "assistant" ? "AI assistant" : m.role === "agent" ? (m.authorName ?? "Team") : "Customer"} · {timeAgo(m.createdAt)}
                        {m.deliveryStatus && m.deliveryStatus !== "sent" && ` · ${m.deliveryStatus}`}
                      </p>
                    </div>
                  </div>
                ))
              )}
              <div ref={endRef} />
            </div>

            {current.channel === "whatsapp" && !canSendFreeText ? (
              <div className="border-t border-slate-200 p-3">
                <Notice tone="amber">
                  <span className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    WhatsApp allows free-text replies only within 24 hours of the customer&apos;s last message. Use an approved template from Automations, or wait for the customer to write again.
                  </span>
                </Notice>
              </div>
            ) : (
              <form onSubmit={send} className="flex items-end gap-2 border-t border-slate-200 bg-white p-3">
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void send(e);
                    }
                  }}
                  rows={2}
                  maxLength={4000}
                  placeholder={current.mode === "bot" ? "Reply as a team member (this pauses the AI for this conversation)…" : "Type your reply…"}
                  aria-label="Reply"
                  className="max-h-40 flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
                <Button type="submit" loading={sending} disabled={!draft.trim()} aria-label="Send reply">
                  <SendHorizonal className="h-4 w-4" aria-hidden />
                </Button>
              </form>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
