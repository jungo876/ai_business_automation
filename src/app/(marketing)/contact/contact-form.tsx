"use client";

import { useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FormError, Input, Select, Textarea } from "@/components/ui/form";
import { api, ApiError } from "@/lib/api-client";
import { enquirySchema, fieldErrors } from "@/lib/validation";

export function ContactForm() {
  const params = useSearchParams();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const payload = {
      name: String(fd.get("name") ?? ""),
      email: String(fd.get("email") ?? ""),
      phone: String(fd.get("phone") ?? ""),
      company: String(fd.get("company") ?? ""),
      message: String(fd.get("message") ?? ""),
      planInterest: (fd.get("planInterest") as string) || undefined,
      website: String(fd.get("website") ?? ""),
    };
    const parsed = enquirySchema.safeParse(payload);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setFormError(null);
    setLoading(true);
    try {
      await api("/public/enquiries", { body: payload });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors());
        setFormError(err.message);
      } else setFormError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <div className="flex flex-col items-center py-10 text-center" role="status">
        <CheckCircle2 className="h-12 w-12 text-emerald-500" aria-hidden />
        <h2 className="mt-4 text-xl font-semibold text-slate-900">Thanks — we&apos;ve got your message</h2>
        <p className="mt-2 text-sm text-slate-600">Our team will get back to you within one business day.</p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <FormError message={formError} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Your name" htmlFor="name" error={errors.name} required>
          <Input id="name" name="name" autoComplete="name" invalid={!!errors.name} />
        </Field>
        <Field label="Work email" htmlFor="email" error={errors.email} required>
          <Input id="email" name="email" type="email" autoComplete="email" invalid={!!errors.email} />
        </Field>
        <Field label="Phone" htmlFor="phone" error={errors.phone}>
          <Input id="phone" name="phone" type="tel" autoComplete="tel" placeholder="98765 43210" invalid={!!errors.phone} />
        </Field>
        <Field label="Business name" htmlFor="company" error={errors.company}>
          <Input id="company" name="company" autoComplete="organization" />
        </Field>
      </div>
      <Field label="Plan you're interested in" htmlFor="planInterest">
        <Select id="planInterest" name="planInterest" defaultValue={params.get("plan") ?? ""}>
          <option value="">Not sure yet</option>
          <option value="starter">Starter</option>
          <option value="growth">Growth</option>
          <option value="pro">Pro</option>
          <option value="enterprise">Enterprise</option>
        </Select>
      </Field>
      <Field label="How can we help?" htmlFor="message" error={errors.message} required>
        <Textarea id="message" name="message" rows={5} invalid={!!errors.message} />
      </Field>
      {/* Honeypot: hidden from humans, bots fill it in */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor="website">Website</label>
        <input id="website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <Button type="submit" loading={loading} className="w-full" size="lg">
        Send message
      </Button>
      <p className="text-center text-xs text-slate-500">We&apos;ll only use your details to respond to this enquiry.</p>
    </form>
  );
}
