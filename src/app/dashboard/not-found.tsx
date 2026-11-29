import Link from "next/link";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { buttonClass } from "@/components/ui/button";

export default function DashboardNotFound() {
  return (
    <Card>
      <EmptyState
        title="Not found"
        description="This item doesn't exist or you don't have access to it."
        action={<Link href="/dashboard" className={buttonClass("outline")}>Back to dashboard</Link>}
      />
    </Card>
  );
}
