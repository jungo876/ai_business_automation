import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

const PASSWORD = "TestPassw0rd!";

async function signUp(page: Page, name: string, business: string) {
  const email = `e2e-${randomUUID().slice(0, 8)}@test.local`;
  await page.goto("/register");
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding");
  await page.getByLabel("Business name").fill(business);
  await page.getByLabel("City").fill("Pune");
  await page.getByRole("button", { name: "Create my workspace" }).click();
  await page.waitForURL("**/dashboard?welcome=1");
  return email;
}

test.describe.configure({ mode: "serial" });

// Each test acts as a distinct client IP so per-IP sign-up limits (5/hour) don't
// interfere between tests. Local dev trusts X-Forwarded-For (TRUST_PROXY_HEADERS=true).
test.beforeEach(async ({ context }) => {
  const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  await context.setExtraHTTPHeaders({ "x-forwarded-for": ip });
});

test("marketing site: landing, pricing and contact form", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/AI business automation/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Answer every customer");
  await expect(page.getByText("Most popular")).toBeVisible();

  await page.goto("/pricing");
  await expect(page.getByText("₹4,999")).toBeVisible();

  await page.goto("/contact");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Enter a valid email address")).toBeVisible(); // client-side validation
  await page.getByLabel("Your name").fill("E2E Prospect");
  await page.getByLabel("Work email").fill("prospect@test.local");
  await page.getByLabel("How can we help?").fill("We run 3 clinics and want a WhatsApp follow-up bot.");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("we've got your message")).toBeVisible();
});

test("protected pages redirect to login", async ({ page }) => {
  await page.goto("/dashboard/leads");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fleads/);
  await page.getByLabel("Email").fill("nobody@test.local");
  await page.getByLabel("Password").fill("WrongPassw0rd");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Invalid email or password")).toBeVisible();
});

test("business owner journey: sign up → lead → pipeline → knowledge base → AI answer → widget lead", async ({ page, context }) => {
  test.setTimeout(240_000);
  await signUp(page, "Neha Patil", "E2E Dental Studio");
  await expect(page.getByText("Get set up in 3 steps")).toBeVisible();

  // Add a lead
  await page.goto("/dashboard/leads");
  await page.getByRole("button", { name: "Add lead" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Rahul Verma");
  await dialog.getByLabel("Phone").fill("98765 22222");
  await dialog.getByLabel("Deal value (₹)").fill("15000");
  await dialog.getByRole("button", { name: "Add lead" }).click();
  await expect(page.getByText("Lead added")).toBeVisible();
  await expect(page.getByRole("link", { name: "Rahul Verma" }).first()).toBeVisible();

  // Lead detail: note + status change
  await page.getByRole("link", { name: "Rahul Verma" }).first().click();
  await page.getByLabel("Note", { exact: true }).fill("Called, interested in whitening");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Called, interested in whitening")).toBeVisible();
  await page.getByLabel("Change status").selectOption("qualified");
  await expect(page.getByText("Status changed to Qualified")).toBeVisible();

  // Pipeline shows it in the Qualified column
  await page.goto("/dashboard/pipeline");
  await expect(page.getByRole("region", { name: "Qualified" }).getByText("Rahul Verma")).toBeVisible();

  // Upload a knowledge document and wait for the worker to process it
  await page.goto("/dashboard/knowledge");
  await page.locator('input[type="file"]').setInputFiles({
    name: "clinic-faq.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "E2E Dental Studio FAQ.\n\nTeeth cleaning costs Rs 1500 per session.\n\nWe are open Monday to Saturday from 10am to 8pm. Closed on Sundays.\n\nFree parking is available in the basement.",
    ),
  });
  await expect(page.getByText("clinic-faq.txt uploaded")).toBeVisible();
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 120_000 });

  // Ask the assistant (real configured model; extractive fallback if unavailable)
  await page.goto("/dashboard/assistant");
  await page.getByLabel("Message").fill("How much is teeth cleaning?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(/1,?500/).first()).toBeVisible({ timeout: 120_000 });
  await expect(page.getByRole("button", { name: /\[1\] clinic-faq\.txt/ })).toBeVisible();

  // Grab the widget key from settings and use the public widget as a visitor
  await page.goto("/dashboard/settings?tab=widget");
  const embed = await page.getByLabel("Embed code", { exact: true }).innerText();
  const key = /data-key="(wk_[a-f0-9]{64})"/.exec(embed)?.[1];
  expect(key).toBeTruthy();

  const visitor = await context.browser()!.newContext();
  const w = await visitor.newPage();
  await w.goto(`/widget/${key}`);
  await expect(w.getByText("usually replies instantly")).toBeVisible();
  await w.getByRole("button", { name: "Contact me" }).click();
  await w.getByLabel("Your name").fill("Widget Visitor");
  await w.getByLabel("Phone").fill("9876533333");
  await w.getByRole("button", { name: "Send my details" }).click();
  await expect(w.getByText("team will contact you soon")).toBeVisible();
  await visitor.close();

  // The widget lead appears in the owner's dashboard
  await page.goto("/dashboard/leads");
  await expect(page.getByRole("link", { name: "Widget Visitor" }).first()).toBeVisible();
});

test("automation: create a workflow from a template", async ({ page }) => {
  await signUp(page, "Arjun Rao", "E2E Travel Co");
  await page.goto("/dashboard/automations");
  await page.getByRole("button", { name: "New workflow" }).click();
  await page.getByRole("button", { name: /Instant welcome email/ }).click();
  await page.getByRole("button", { name: "Save workflow" }).click();
  await expect(page.getByText("Workflow saved")).toBeVisible();
  await expect(page.getByText("Instant welcome email").first()).toBeVisible();
  await expect(page.getByText("Active").first()).toBeVisible();
});

test("member cannot access the platform admin panel", async ({ page }) => {
  await signUp(page, "Isha Nair", "E2E Bakery");
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/dashboard\?denied=1/);
  await expect(page.getByText("You don't have permission")).toBeVisible();
});
