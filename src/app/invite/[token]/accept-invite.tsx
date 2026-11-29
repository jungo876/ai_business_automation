"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/form";
import { api, ApiError } from "@/lib/api-client";
import { hardNavigate } from "@/lib/navigation";

export function AcceptInvite({ token }: { token: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <FormError message={error} />
      <Button
        size="lg"
        className="w-full"
        loading={loading}
        onClick={async () => {
          setLoading(true);
          setError(null);
          try {
            await api("/invitations/accept", { body: { token } });
            hardNavigate("/dashboard");
          } catch (err) {
            setError(err instanceof ApiError ? err.message : "Could not accept the invitation");
            setLoading(false);
          }
        }}
      >
        Accept invitation
      </Button>
    </div>
  );
}
