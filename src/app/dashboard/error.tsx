"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/feedback";

export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <Card>
      <ErrorState
        message={
          <>
            We couldn&apos;t load this page. Please try again.
            {error.digest && <span className="mt-2 block font-mono text-xs text-slate-400">Reference: {error.digest}</span>}
          </>
        }
        action={<Button onClick={reset}>Try again</Button>}
      />
    </Card>
  );
}
