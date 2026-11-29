"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, Input, Select } from "@/components/ui/form";
import { api, ApiError } from "@/lib/api-client";
import { fieldErrors, onboardingSchema } from "@/lib/validation";
import { hardNavigate } from "@/lib/navigation";

const INDUSTRIES = [
  "Clinic / Healthcare",
  "Education / Coaching",
  "Real estate",
  "Retail / E-commerce",
  "Travel & hospitality",
  "Home services",
  "Professional services",
  "Restaurant / Food",
  "Other",
];

export function OnboardingForm() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const payload = {
      businessName: String(fd.get("businessName") ?? ""),
      industry: String(fd.get("industry") ?? ""),
      phone: String(fd.get("phone") ?? ""),
      website: String(fd.get("website") ?? ""),
      city: String(fd.get("city") ?? ""),
    };
    const parsed = onboardingSchema.safeParse(payload);
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setErrors({});
    setLoading(true);
    try {
      await api("/onboarding", { body: payload });
      hardNavigate("/dashboard?welcome=1");
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors());
        setFormError(err.message);
      } else setFormError("Could not create your business. Please try again.");
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <FormError message={formError} />
      <Field label="Business name" htmlFor="businessName" error={errors.businessName} required>
        <Input id="businessName" name="businessName" autoFocus placeholder="e.g. Sunrise Dental Clinic" invalid={!!errors.businessName} />
      </Field>
      <Field label="Industry" htmlFor="industry">
        <Select id="industry" name="industry" defaultValue="">
          <option value="">Select…</option>
          {INDUSTRIES.map((i) => (
            <option key={i} value={i}>{i}</option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Business phone" htmlFor="phone" error={errors.phone}>
          <Input id="phone" name="phone" type="tel" placeholder="98765 43210" invalid={!!errors.phone} />
        </Field>
        <Field label="City" htmlFor="city">
          <Input id="city" name="city" placeholder="Pune" />
        </Field>
      </div>
      <Field label="Website" htmlFor="website" hint="Optional. Where you'll add the chat widget.">
        <Input id="website" name="website" placeholder="https://example.in" />
      </Field>
      <Button type="submit" loading={loading} className="w-full" size="lg">
        Create my workspace
      </Button>
    </form>
  );
}
