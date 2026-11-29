"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import { useToast } from "@/components/ui/toast";

export function RetryJobButton({ id }: { id: string }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const toast = useToast();
  return (
    <Button
      size="sm"
      variant="outline"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await api(`/admin/jobs/${id}/retry`, { body: {} });
          toast("Job re-queued");
          router.refresh();
        } catch {
          toast("Could not retry job", "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      Retry
    </Button>
  );
}
