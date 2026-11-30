"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, FileText, SendHorizonal } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ChatReply, ChatSource } from "@/lib/types";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "agent";
  content: string;
  sources?: ChatSource[];
  outcome?: string;
  pending?: boolean;
  error?: boolean;
}

/** Render text with [n] citation markers styled; never interprets HTML. */
function CitedText({ text }: { text: string }) {
  const parts = text.split(/(\[\d{1,2}\])/g);
  return (
    <p className="whitespace-pre-wrap break-words">
      {parts.map((p, i) =>
        /^\[\d{1,2}\]$/.test(p) ? (
          <sup key={i} className="mx-0.5 rounded bg-black/5 px-1 text-[10px] font-semibold">{p.slice(1, -1)}</sup>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </p>
  );
}

function Sources({ sources }: { sources: ChatSource[] }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!sources.length) return null;
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex flex-wrap gap-1.5">
        {sources.map((s) => (
          <button
            key={s.chunkId}
            type="button"
            onClick={() => setOpen(open === s.index ? null : s.index)}
            className="inline-flex max-w-full items-center gap-1 rounded-md bg-white px-1.5 py-0.5 text-[11px] text-slate-600 ring-1 ring-slate-200 hover:ring-slate-300"
            aria-expanded={open === s.index}
          >
            <FileText className="h-3 w-3 shrink-0" aria-hidden />
            <span className="truncate">[{s.index}] {s.title}</span>
          </button>
        ))}
      </div>
      {open !== null && (
        <blockquote className="rounded-md border-l-2 border-slate-300 bg-white/70 px-2 py-1 text-xs text-slate-600">
          {sources.find((s) => s.index === open)?.snippet}
        </blockquote>
      )}
    </div>
  );
}

export function ChatWindow({
  send,
  welcome,
  color = "#4f46e5",
  initialMessages = [],
  footer,
  onReply,
  placeholder = "Type your question…",
  className,
  poll,
  pollMs = 4000,
  labels = {},
}: {
  send: (message: string) => Promise<ChatReply>;
  welcome?: string;
  color?: string;
  initialMessages?: ChatMessage[];
  footer?: ReactNode;
  onReply?: (reply: ChatReply) => void;
  placeholder?: string;
  className?: string;
  /** Poll the server for the full conversation (e.g. staff replies); server list wins. */
  poll?: () => Promise<ChatMessage[] | null>;
  pollMs?: number;
  labels?: { typing?: string; team?: string; sentToTeam?: string; send?: string; message?: string };
}) {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    if (!poll) return;
    const t = setInterval(async () => {
      if (busyRef.current) return;
      const server = await poll().catch(() => null);
      if (!server || busyRef.current) return;
      setMessages((local) => {
        const settled = local.filter((m) => !m.pending && !m.error);
        const same = settled.length === server.length && settled.at(-1)?.content === server.at(-1)?.content;
        return same ? local : server;
      });
    }, pollMs);
    return () => clearInterval(t);
  }, [poll, pollMs]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setBusy(true);
    const tempId = `tmp-${Date.now()}`;
    setMessages((m) => [...m, { id: `${tempId}-u`, role: "user", content: text }, { id: tempId, role: "assistant", content: "", pending: true }]);
    try {
      const reply = await send(text);
      if (reply.outcome === "human") {
        // A team member is handling this chat: no AI answer, the message is queued for them.
        setMessages((m) => m.filter((x) => x.id !== tempId));
        setNotice(labels.sentToTeam ?? "Sent. A team member will reply here shortly.");
      } else {
        setNotice(null);
        setMessages((m) =>
          m.map((x) => (x.id === tempId ? { id: reply.messageId, role: "assistant", content: reply.answer, sources: reply.sources, outcome: reply.outcome } : x)),
        );
      }
      onReply?.(reply);
    } catch (err) {
      setMessages((m) =>
        m.map((x) =>
          x.id === tempId ? { ...x, pending: false, error: true, content: (err as Error).message || "Sorry, something went wrong. Please try again." } : x,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn("flex h-full min-h-0 flex-col", className)}>
      <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
        {welcome && (
          <div className="max-w-[85%] rounded-2xl rounded-bl-sm bg-slate-100 px-3 py-2 text-sm text-slate-800">{welcome}</div>
        )}
        {messages.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm px-3 py-2 text-sm text-white" style={{ background: color }}>
              <p className="whitespace-pre-wrap break-words">{m.content}</p>
            </div>
          ) : (
            <div
              key={m.id}
              className={cn(
                "max-w-[90%] rounded-2xl rounded-bl-sm px-3 py-2 text-sm",
                m.error ? "bg-red-50 text-red-800" : m.role === "agent" ? "border border-emerald-200 bg-emerald-50 text-slate-800" : "bg-slate-100 text-slate-800",
              )}
            >
              {m.role === "agent" && <p className="mb-0.5 text-[11px] font-semibold text-emerald-700">{labels.team ?? "Team"}</p>}
              {m.pending ? (
                <span className="inline-flex gap-1 py-1" aria-label={labels.typing ?? "Assistant is typing"}>
                  <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.3s]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.15s]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400" />
                </span>
              ) : (
                <>
                  {m.error && <AlertTriangle className="mb-1 h-4 w-4" aria-hidden />}
                  <CitedText text={m.content} />
                  {m.sources && <Sources sources={m.sources} />}
                </>
              )}
            </div>
          ),
        )}
        {notice && <p className="text-center text-xs text-slate-500" role="status">{notice}</p>}
        <div ref={endRef} />
      </div>
      {footer}
      <form onSubmit={onSubmit} className="flex items-end gap-2 border-t border-slate-200 bg-white p-3">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void onSubmit(e);
            }
          }}
          rows={1}
          maxLength={2000}
          placeholder={placeholder}
          aria-label={labels.message ?? "Message"}
          className="max-h-32 min-h-10 flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="flex h-10 w-10 items-center justify-center rounded-xl text-white disabled:opacity-50"
          style={{ background: color }}
          aria-label={labels.send ?? "Send"}
        >
          <SendHorizonal className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
