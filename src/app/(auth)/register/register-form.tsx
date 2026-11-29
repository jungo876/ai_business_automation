"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FormError, Input } from "@/components/ui/form";
import { api, ApiError } from "@/lib/api-client";
import { fieldErrors, registerSchema } from "@/lib/validation";
import { hardNavigate } from "@/lib/navigation";

export function RegisterForm() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const payload = {
      fullName: String(fd.get("fullName") ?? ""),
      email: String(fd.get("email") ?? ""),
      password: String(fd.get("password") ?? ""),
    };
    const parsed = registerSchema.safeParse(payload);
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setErrors({});
    setFormError(null);
    setLoading(true);
    try {
      const res = await api<{ needsEmailConfirmation: boolean }>("/auth/register", { body: payload });
      if (res.needsEmailConfirmation) {
        setConfirmEmail(parsed.data.email);
        setLoading(false);
      } else {
        hardNavigate("/onboarding");
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors());
        setFormError(err.message);
      } else setFormError("Could not create your account. Please try again.");
      setLoading(false);
    }
  }

  if (confirmEmail) {
    return (
      <div className="py-6 text-center" role="status">
        <MailCheck className="mx-auto h-12 w-12 text-brand-600" aria-hidden />
        <h2 className="mt-4 text-lg font-semibold text-slate-900">Check your inbox</h2>
        <p className="mt-2 text-sm text-slate-600">
          We sent a confirmation link to <strong>{confirmEmail}</strong>. Click it to activate your account.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <FormError message={formError} />
      <Field label="Your name" htmlFor="fullName" error={errors.fullName}>
        <Input id="fullName" name="fullName" autoComplete="name" autoFocus invalid={!!errors.fullName} />
      </Field>
      <Field label="Work email" htmlFor="email" error={errors.email}>
        <Input id="email" name="email" type="email" autoComplete="email" invalid={!!errors.email} />
      </Field>
      <Field label="Password" htmlFor="password" error={errors.password} hint="At least 10 characters with upper & lower case letters and a number.">
        <Input id="password" name="password" type="password" autoComplete="new-password" invalid={!!errors.password} />
      </Field>
      <Button type="submit" loading={loading} className="w-full" size="lg">
        Create account
      </Button>
      <p className="text-center text-xs text-slate-500">
        By signing up you agree to our{" "}
        <Link href="/terms" className="underline">Terms</Link> and <Link href="/privacy" className="underline">Privacy policy</Link>.
      </p>
      <p className="text-center text-sm text-slate-600">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-brand-700 hover:underline">Sign in</Link>
      </p>
    </form>
  );
}
