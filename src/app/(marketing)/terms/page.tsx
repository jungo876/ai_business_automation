import type { Metadata } from "next";
import { APP_NAME } from "@/lib/utils";

export const metadata: Metadata = { title: "Terms of service" };

/** TEMPLATE. Must be reviewed by a qualified lawyer before launch. */
export default function TermsPage() {
  return (
    <article className="container-page max-w-3xl py-16 text-slate-700">
      <h1 className="text-3xl font-bold text-slate-900">Terms of service</h1>
      <p className="mt-2 text-sm text-amber-700">Template — to be reviewed by legal counsel before publication.</p>
      <div className="mt-8 space-y-5 text-sm leading-7">
        <p>By using {APP_NAME} you agree to use it lawfully, to obtain any consent required to contact your leads (including under TRAI and WhatsApp Business policies), and not to upload content you do not have rights to.</p>
        <p>AI-generated answers are based on the documents you provide and may occasionally be incomplete or inaccurate. You are responsible for reviewing the information your assistant shares with customers.</p>
        <p>Subscriptions renew monthly. Plan limits (AI replies, leads, documents, team members) apply as listed on the pricing page.</p>
        <p>The service is provided &quot;as is&quot; with commercially reasonable efforts to maintain availability. Liability is limited to the fees paid in the preceding three months.</p>
      </div>
    </article>
  );
}
