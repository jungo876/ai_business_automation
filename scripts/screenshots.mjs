import { chromium } from "@playwright/test";
const out = process.argv[2];
const B = "http://localhost:3000";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, extraHTTPHeaders: { "x-forwarded-for": "10.77.1.2" } });
const p = await ctx.newPage();
await p.goto(B + "/"); await p.screenshot({ path: `${out}/01-landing.png` });
await p.screenshot({ path: `${out}/01b-landing-full.png`, fullPage: true });
await p.goto(B + "/login");
await p.getByLabel("Email").fill("owner@demo.local"); await p.getByLabel("Password").fill("DemoPassw0rd!");
await p.getByRole("button", { name: "Sign in" }).click(); await p.waitForURL("**/dashboard");
await p.waitForTimeout(1500); await p.screenshot({ path: `${out}/02-dashboard.png`, fullPage: true });
for (const [n, path] of [["03-leads","/dashboard/leads"],["04-pipeline","/dashboard/pipeline"],["05-knowledge","/dashboard/knowledge"],["06-automations","/dashboard/automations"],["07-settings","/dashboard/settings?tab=ai"],["08-admin","/admin"],["11-inbox","/dashboard/inbox"],["12-appointments","/dashboard/appointments"],["13-whatsapp-settings","/dashboard/settings?tab=whatsapp"]]) {
  await p.goto(B + path); await p.waitForTimeout(1200); await p.screenshot({ path: `${out}/${n}.png`, fullPage: true });
}
await p.goto(B + "/dashboard/leads"); await p.locator("tbody tr").first().click(); await p.waitForTimeout(1200);
await p.screenshot({ path: `${out}/09-lead-detail.png`, fullPage: true });
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
const mp = await m.newPage(); await mp.goto(B + "/"); await mp.screenshot({ path: `${out}/10-mobile-landing.png` });
await browser.close();
