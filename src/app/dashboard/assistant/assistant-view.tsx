"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { Globe, MessageSquarePlus, MonitorSmartphone } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge, EmptyState, Notice, Skeleton } from "@/components/ui/feedback";
import { Button } from "@/components/ui/button";
import { ChatWindow, type ChatMessage } from "@/components/chat/chat-window";
import { api } from "@/lib/api-client";
import { cn, timeAgo } from "@/lib/utils";
import type { ChatReply, ChatSource } from "@/lib/types";

interface Conv {
  id: string;
  channel: string;
  title: string;
  messageCount: number;
  leadId: string | null;
  lastMessageAt: string;
}

export function AssistantView({
  assistantName,
  readyDocuments,
  llmConfigured,
  conversations: initialConvs,
}: {
  assistantName: string;
  readyDocuments: number;
  llmConfigured: boolean;
  conversations: Conv[];
}) {
  const [convs, setConvs] = useState(initialConvs);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingConv, setLoadingConv] = useState(false);
  const [lastOutcome, setLastOutcome] = useState<string | null>(null);
  // Changes only when the user opens a conversation or starts a new one (remounts ChatWindow).
  const [sessionKey, setSessionKey] = useState(0);
  const active = convs.find((c) => c.id === activeId);
  const readOnly = active?.channel === "widget";

  const open = useCallback(async (id: string) => {
    setActiveId(id);
    setLoadingConv(true);
    try {
      const res = await api<{ items: Array<{ id: string; role: "user" | "assistant"; content: string; sources: ChatSource[]; outcome: string }> }>(`/conversations/${id}`);
      setMessages(res.items.map((m) => ({ id: m.id, role: m.role, content: m.content, sources: m.sources, outcome: m.outcome })));
      setSessionKey((k) => k + 1);
    } finally {
      setLoadingConv(false);
    }
  }, []);

  const send = useCallback(
    async (message: string): Promise<ChatReply> => {
      const reply = await api<ChatReply>("/chat", { body: { message, conversationId: activeId && !readOnly ? activeId : undefined } });
      if (!activeId || readOnly) {
        setActiveId(reply.conversationId);
        setConvs((c) => [
          { id: reply.conversationId, channel: "dashboard", title: message.slice(0, 120), messageCount: 2, leadId: null, lastMessageAt: new Date().toISOString() },
          ...c,
        ]);
      }
      setLastOutcome(reply.outcome);
      return reply;
    },
    [activeId, readOnly],
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <Card className="flex max-h-[70vh] flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold">Conversations</h2>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setActiveId(null);
              setMessages([]);
              setSessionKey((k) => k + 1);
            }}
          >
            <MessageSquarePlus className="h-4 w-4" aria-hidden /> New test
          </Button>
        </div>
        {convs.length === 0 ? (
          <EmptyState title="No conversations yet" description="Website chats and your test chats appear here." />
        ) : (
          <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto">
            {convs.map((c) => (
              <li key={c.id}>
                <button
                  onClick={() => open(c.id)}
                  className={cn("w-full px-4 py-3 text-left hover:bg-slate-50", c.id === activeId && "bg-brand-50")}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-slate-800">{c.title || "Untitled"}</span>
                    {c.channel === "widget" ? <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-label="Website" /> : <MonitorSmartphone className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-label="Dashboard" />}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                    <span>{c.messageCount} messages</span>·<span>{timeAgo(c.lastMessageAt)}</span>
                    {c.leadId && <Badge tone="green">Lead</Badge>}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="flex h-[70vh] flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">{assistantName}</h2>
            <p className="text-xs text-slate-500">
              {readOnly ? "Website conversation (read-only)" : "Test chat — counts towards your monthly AI replies"}
            </p>
          </div>
          {active?.leadId && (
            <Link href={`/dashboard/leads/${active.leadId}`} className="text-xs font-medium text-brand-700 hover:underline">
              View lead →
            </Link>
          )}
        </div>
        <div className="space-y-2 px-4 pt-3">
          {!llmConfigured && (
            <Notice tone="amber">
              No AI model is configured on the server, so the assistant can only show matching passages from your documents. Ask your administrator to set <code>LLM_PROVIDER</code>.
            </Notice>
          )}
          {readyDocuments === 0 && (
            <Notice tone="blue">
              Your knowledge base is empty. <Link href="/dashboard/knowledge" className="font-medium underline">Upload documents</Link> so the assistant can answer from them.
            </Notice>
          )}
          {lastOutcome === "degraded" && <Notice tone="amber">The AI provider is temporarily unavailable — this answer was assembled directly from your documents.</Notice>}
        </div>
        {loadingConv ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="ml-auto h-10 w-1/2" />
          </div>
        ) : (
          <ChatWindow
            key={sessionKey}
            send={send}
            initialMessages={messages}
            placeholder={readOnly ? "Start a new test chat…" : "Type your question…"}
            welcome={messages.length ? undefined : "Ask a question your customers often ask — e.g. “What are your timings?” or “Do you offer home delivery?”"}
            className="min-h-0 flex-1"
          />
        )}
      </Card>
    </div>
  );
}
