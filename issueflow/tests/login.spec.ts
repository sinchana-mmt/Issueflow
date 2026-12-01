import { expect, test } from "@playwright/test";

const email = process.env.ADMIN_EMAIL || "";
const password = process.env.ADMIN_PASSWORD || "";

test("super admin can sign in and open the dashboard", async ({ page }) => {
  test.skip(!email || !password, "Set ADMIN_EMAIL and ADMIN_PASSWORD");
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expect(page.getByLabel("Customer company")).toBeVisible();
});
