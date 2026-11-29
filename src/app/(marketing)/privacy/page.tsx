import type { Metadata } from "next";
import { APP_NAME } from "@/lib/utils";

export const metadata: Metadata = { title: "Privacy policy" };

/**
 * TEMPLATE. This page is a starting point and must be reviewed by a qualified lawyer
 * (Digital Personal Data Protection Act, 2023 and applicable rules) before launch.
 */
export default function PrivacyPage() {
  return (
    <article className="container-page max-w-3xl py-16 text-slate-700">
      <h1 className="text-3xl font-bold text-slate-900">Privacy policy</h1>
      <p className="mt-2 text-sm text-amber-700">Template — to be reviewed by legal counsel before publication.</p>
      <div className="mt-8 space-y-5 text-sm leading-7">
        <p>{APP_NAME} (&quot;we&quot;) provides software that businesses (&quot;customers&quot;) use to chat with and follow up on their own enquiries. For data our customers collect from their visitors, the customer is the data fiduciary and we act as a data processor.</p>
        <h2 className="text-lg font-semibold text-slate-900">What we collect</h2>
        <p>Account details (name, email), business profile information, documents you upload, leads and conversations captured through your widget, and technical logs. IP addresses are stored only as salted hashes in audit logs.</p>
        <h2 className="text-lg font-semibold text-slate-900">How we use it</h2>
        <p>To provide the service, secure it, prevent abuse and support you. Uploaded documents and conversations are sent to the AI provider configured for the service solely to generate answers and are not used by us to train models.</p>
        <h2 className="text-lg font-semibold text-slate-900">Retention & deletion</h2>
        <p>Chat conversations are retained for a configurable period (default 180 days). You can delete documents and leads at any time; account deletion requests are processed within 30 days.</p>
        <h2 className="text-lg font-semibold text-slate-900">Your rights</h2>
        <p>You may request access, correction or erasure of your personal data and nominate a representative. Contact the grievance officer at the support email listed on our contact page.</p>
      </div>
    </article>
  );
}
