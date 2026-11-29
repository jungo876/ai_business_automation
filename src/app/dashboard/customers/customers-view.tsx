"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, Search, Trash2, UserSquare2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { Field, FormError, Input, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api-client";
import { formatDate, formatINR } from "@/lib/utils";
import { customerSchema, fieldErrors } from "@/lib/validation";
import type { Customer, Page } from "@/lib/types";

function CustomerForm({ customer, onSaved, onCancel }: { customer?: Customer; onSaved: (c: Customer) => void; onCancel: () => void }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const payload = {
      name: String(fd.get("name") ?? ""),
      email: String(fd.get("email") ?? ""),
      phone: String(fd.get("phone") ?? ""),
      company: String(fd.get("company") ?? ""),
      address: String(fd.get("address") ?? ""),
      gstin: String(fd.get("gstin") ?? ""),
      notes: String(fd.get("notes") ?? ""),
      tags: [] as string[],
      lifetimeValue: Number(fd.get("lifetimeValue") || 0),
    };
    const parsed = customerSchema.safeParse(payload);
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setErrors({});
    setLoading(true);
    try {
      const saved = customer
        ? await api<Customer>(`/customers/${customer.id}`, { method: "PATCH", body: { ...payload, tags: customer.tags } })
        : await api<Customer>("/customers", { body: payload });
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors());
        setFormError(err.message);
      } else setFormError("Could not save");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <FormError message={formError} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="c-name" error={errors.name} required className="sm:col-span-2">
          <Input id="c-name" name="name" defaultValue={customer?.name} invalid={!!errors.name} />
        </Field>
        <Field label="Email" htmlFor="c-email" error={errors.email}>
          <Input id="c-email" name="email" type="email" defaultValue={customer?.email ?? ""} invalid={!!errors.email} />
        </Field>
        <Field label="Phone" htmlFor="c-phone" error={errors.phone}>
          <Input id="c-phone" name="phone" defaultValue={customer?.phone ?? ""} invalid={!!errors.phone} />
        </Field>
        <Field label="Company" htmlFor="c-company">
          <Input id="c-company" name="company" defaultValue={customer?.company ?? ""} />
        </Field>
        <Field label="GSTIN" htmlFor="c-gstin" error={errors.gstin}>
          <Input id="c-gstin" name="gstin" defaultValue={customer?.gstin ?? ""} placeholder="27AAAAA0000A1Z5" invalid={!!errors.gstin} />
        </Field>
        <Field label="Lifetime value (₹)" htmlFor="c-ltv" error={errors.lifetimeValue}>
          <Input id="c-ltv" name="lifetimeValue" type="number" min={0} defaultValue={customer?.lifetimeValue ?? 0} />
        </Field>
        <Field label="Address" htmlFor="c-address" className="sm:col-span-2">
          <Textarea id="c-address" name="address" rows={2} defaultValue={customer?.address ?? ""} />
        </Field>
        <Field label="Notes" htmlFor="c-notes" className="sm:col-span-2">
          <Textarea id="c-notes" name="notes" rows={3} defaultValue={customer?.notes ?? ""} />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="submit" loading={loading}>Save</Button>
      </div>
    </form>
  );
}

export function CustomersView({ initial, canDelete }: { initial: Page<Customer>; canDelete: boolean }) {
  const toast = useToast();
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<Customer | "new" | null>(null);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const page = await api<Page<Customer>>(`/customers?limit=25${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`);
        setItems(page.items);
        setCursor(page.nextCursor);
      } catch (err) {
        toast(err instanceof ApiError ? err.message : "Could not load customers", "error");
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [q, toast]);

  async function loadMore() {
    if (!cursor) return;
    const page = await api<Page<Customer>>(`/customers?limit=25&cursor=${encodeURIComponent(cursor)}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
    setItems((p) => [...p, ...page.items]);
    setCursor(page.nextCursor);
  }

  async function remove(c: Customer) {
    if (!window.confirm(`Delete customer ${c.name}?`)) return;
    try {
      await api(`/customers/${c.id}`, { method: "DELETE" });
      setItems((p) => p.filter((x) => x.id !== c.id));
      toast("Customer deleted");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not delete", "error");
    }
  }

  return (
    <>
      <Card>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search customers" className="pl-9" aria-label="Search customers" />
          </div>
          <Button onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" aria-hidden /> Add customer
          </Button>
        </div>
        {loading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : items.length === 0 ? (
          <EmptyState icon={<UserSquare2 className="h-6 w-6" />} title={q ? "No customers match" : "No customers yet"} description="Convert a won lead or add a customer manually." />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Customer</th>
                  <th className="hidden px-4 py-3 sm:table-cell">Company / GSTIN</th>
                  <th className="px-4 py-3">Lifetime value</th>
                  <th className="hidden px-4 py-3 md:table-cell">Since</th>
                  <th className="px-4 py-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <button className="font-medium text-slate-900 hover:underline" onClick={() => setEditing(c)}>{c.name}</button>
                      <p className="text-xs text-slate-500">{[c.phone, c.email].filter(Boolean).join(" · ")}</p>
                    </td>
                    <td className="hidden px-4 py-3 text-slate-600 sm:table-cell">
                      {c.company ?? "—"}
                      {c.gstin && <p className="font-mono text-xs text-slate-400">{c.gstin}</p>}
                    </td>
                    <td className="px-4 py-3">{formatINR(c.lifetimeValue)}</td>
                    <td className="hidden px-4 py-3 text-slate-500 md:table-cell">{formatDate(c.createdAt)}</td>
                    <td className="px-4 py-3 text-right">
                      {canDelete && (
                        <button onClick={() => remove(c)} className="rounded p-1 text-slate-400 hover:text-red-600" aria-label={`Delete ${c.name}`}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {cursor && (
              <div className="border-t border-slate-100 p-3 text-center">
                <Button variant="ghost" onClick={loadMore}>Load more</Button>
              </div>
            )}
          </div>
        )}
      </Card>
      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "Add customer" : "Edit customer"} size="lg">
        {editing !== null && (
          <CustomerForm
            customer={editing === "new" ? undefined : editing}
            onCancel={() => setEditing(null)}
            onSaved={(c) => {
              setItems((p) => (editing === "new" ? [c, ...p] : p.map((x) => (x.id === c.id ? c : x))));
              setEditing(null);
              toast("Customer saved");
            }}
          />
        )}
      </Dialog>
    </>
  );
}
