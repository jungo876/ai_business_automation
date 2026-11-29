import { requirePageContext } from "@/server/auth/page";
import { pipeline } from "@/server/services/leads";
import { PageHeader } from "@/components/ui/feedback";
import { PipelineBoard } from "./board";

export default async function PipelinePage() {
  const { actor } = await requirePageContext();
  const columns = await pipeline(actor, 50);
  return (
    <>
      <PageHeader title="Pipeline" description="Drag leads between stages, or use the menu on each card. Showing the 50 most active leads per stage." />
      <PipelineBoard initial={columns} />
    </>
  );
}
