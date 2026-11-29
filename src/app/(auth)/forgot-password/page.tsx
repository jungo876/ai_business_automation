"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Field, FormError, Input } from "@/components/ui/form";
import { Notice } from "@/components/ui/feedback";
import { api, ApiError } from "@/lib/api-client";
import { forgotPasswordSchema, fieldErrors } from "@/lib/validation";

export default function ForgotPasswordPage() {
  const [error, setError] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "");
    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) return setFieldErr(fieldErrors(parsed.error).email);
    setFieldErr(undefined);
    setLoading(true);
    try {
      await api("/auth/forgot-password", { body: { email } });
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Reset your password</h1>
      <p className="mt-1 text-sm text-slate-500">We&apos;ll email you a secure link to set a new password.</p>
      <div className="mt-6 space-y-4">
        {sent ? (
          <Notice tone="green">If an account exists for that email, a reset link is on its way. It expires in 1 hour.</Notice>
        ) : (
          <form onSubmit={onSubmit} noValidate className="space-y-4">
            <FormError message={error} />
            <Field label="Email" htmlFor="email" error={fieldErr}>
              <Input id="email" name="email" type="email" autoComplete="email" autoFocus invalid={!!fieldErr} />
            </Field>
            <Button type="submit" loading={loading} className="w-full" size="lg">
              Send reset link
            </Button>
          </form>
        )}
        <p className="text-center text-sm">
          <Link href="/login" className="font-medium text-brand-700 hover:underline">Back to sign in</Link>
        </p>
      </div>
    </>
  );
}
