import { expect, test } from "@playwright/test";

test("landing page is usable on a phone (no horizontal overflow, CTA visible)", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Start free trial" }).first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("login page fits the viewport", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeInViewport();
});
