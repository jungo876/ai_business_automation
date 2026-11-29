"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, Input } from "@/components/ui/form";
import { api, ApiError } from "@/lib/api-client";
import { fieldErrors, resetPasswordSchema } from "@/lib/validation";
import { hardNavigate } from "@/lib/navigation";

export default function ResetPasswordPage() {
  const [error, setError] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const password = String(fd.get("password") ?? "");
    if (password !== String(fd.get("confirm") ?? "")) return setFieldErr("Passwords do not match");
    const parsed = resetPasswordSchema.safeParse({ password });
    if (!parsed.success) return setFieldErr(fieldErrors(parsed.error).password);
    setFieldErr(undefined);
    setLoading(true);
    try {
      await api("/auth/reset-password", { body: { password } });
      hardNavigate("/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update your password");
      setLoading(false);
    }
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Choose a new password</h1>
      <form onSubmit={onSubmit} noValidate className="mt-6 space-y-4">
        <FormError message={error} />
        <Field label="New password" htmlFor="password" error={fieldErr} hint="At least 10 characters with upper & lower case letters and a number.">
          <Input id="password" name="password" type="password" autoComplete="new-password" autoFocus invalid={!!fieldErr} />
        </Field>
        <Field label="Confirm password" htmlFor="confirm">
          <Input id="confirm" name="confirm" type="password" autoComplete="new-password" />
        </Field>
        <Button type="submit" loading={loading} className="w-full" size="lg">
          Update password
        </Button>
      </form>
    </>
  );
}
