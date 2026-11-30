# Sales playbook and demo script

**Sales deck (10 slides, presentable and downloadable as PPTX/PDF):**
https://claude.ai/artifact/UYFH2NM1SBgJuNig8Yz8fv. It is private until you share it from
its Share menu. Fill in the `[Your name] / [Phone]` placeholders and confirm prices before
presenting.

## Positioning
**For** clinics, coaching institutes, real-estate brokers, travel agencies, retailers and
home-services businesses in India that get enquiries by website, phone and WhatsApp...

**who** lose leads to slow replies and forgotten follow-ups...

**Sahayak AI** is an AI assistant plus lead manager that:
- answers customers 24×7 from the business's own documents;
- captures every enquiry as a lead;
- follows up automatically by email and WhatsApp.

**Unlike** generic chatbots, it answers only from your documents and shows its sources. It
hands off to your team when it doesn't know, and every enquiry lands in a simple pipeline.

## Value talking points
- **Speed to lead.** A welcome email or WhatsApp goes out in seconds, at night and on Sundays
  too.
- **No missed enquiries.** Chats become leads, with duplicate detection and spam filtering.
- **Trustworthy answers.** Answers are cited from your price list or FAQ; it doesn't guess
  prices.
- **Simple for staff.** A Kanban pipeline, notes and call logs, and a mobile-friendly
  dashboard.
- **Priced in rupees.** Plans start at ₹1,999/month with a 14-day free trial, and setup takes
  about 30 minutes.

> Don't promise specific conversion or ROI numbers until you have case studies from real
> customers. Never present demo data as real customer results.

## 15-minute demo script (uses `npm run seed:demo`)
1. **(2 min) Problem.** "How many enquiries do you get per day? How fast does someone reply
   after 7pm?"
2. **(3 min) Widget.** Open the widget preview link printed by the seed script. Ask:
   - "Teeth cleaning ka price kya hai? Sunday open hai?" It answers with citations.
   - "Do you do hair transplants?" It hands off and offers the contact form.
   Submit a phone number.
3. **(3 min) Dashboard** (sign in as `owner@demo.local`). The new lead appears in Leads. Open
   it: timeline, automated welcome email, note. Then drag it in the Pipeline.
4. **(2 min) Knowledge base.** Upload *their* price list live, and ask about it in the AI
   assistant.
5. **(2 min) Automations.** Create a workflow from a template, and explain that it stops when
   the lead is won.
6. **(1 min) Overview.** Lead sources, win rate, pipeline value.
7. **(2 min) Close.** Offer the 14-day trial and book the onboarding call (see
   CLIENT_ONBOARDING.md).

## Objection handling
| Objection | Response |
|---|---|
| "AI will give wrong answers." | It answers only from your documents, cites them, and hands off when unsure. You can review every conversation. |
| "We already use WhatsApp Business app." | Keep it for conversations. We make sure no website enquiry is missed and the first follow-up is automatic. Cloud API templates are available on Growth. |
| "Too expensive." | Compare it with one missed patient or student per month. Starter is ₹1,999, about ₹67 a day. |
| "Data security?" | Database-level isolation per business, audit logs, encrypted connections, and you can delete your data at any time. |

## Pricing guidance
Start new customers on **Growth** if they want WhatsApp, otherwise **Starter**. Offer annual
prepay at about 2 months free once billing is integrated (see ROADMAP).
