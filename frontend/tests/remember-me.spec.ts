import { expect, test } from "@playwright/test";

for (const remember of [true, false]) {
  test(`local account survives a fresh window only when remember me is selected (${remember})`, async ({ context, page }) => {
    await context.route("**/wakeup", route => route.fulfill({ json: { status: "ok" } }));
    await context.route("**/auth/me", route => route.fulfill({ status: 401 }));
    await page.goto("/");
    await page.getByRole("button", { name: "SIGN_UP" }).click();
    await expect(page.getByLabel("Account callsign or handle")).toBeEmpty();
    await page.getByLabel("Account callsign or handle").fill("PILOT");
    await page.getByLabel("Account password").fill("test-password-123");
    const checkbox = page.getByLabel("Remember me on this device");
    await expect(checkbox).toBeChecked();
    await checkbox.setChecked(remember);
    await page.getByRole("button", { name: "CREATE_ACCOUNT" }).click();
    await expect(page).toHaveURL(/\/play$/);
    await page.goto("/");
    await expect(page).toHaveURL(/\/play$/);
    await page.close();

    const reopened = await context.newPage();
    await reopened.goto("/");
    if (remember) {
      await expect(reopened).toHaveURL(/\/play$/);
    } else {
      await expect(reopened.getByRole("button", { name: "LOGIN", exact: true })).toBeVisible();
    }
  });
}
