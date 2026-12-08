import { expect, test } from "@playwright/test";

test("cold startup keeps the loader through backend wake-up and session lookup", async ({ page }) => {
  let attempts = 0;
  const backend = Promise.withResolvers<void>();
  const session = Promise.withResolvers<void>();
  await page.route("**/wakeup", async route => {
    if (++attempts === 1) return route.fulfill({ status: 503 });
    await backend.promise;
    await route.fulfill({ json: { status: "ok" } });
  });
  await page.route("**/auth/me", async route => {
    await session.promise;
    await route.fulfill({ status: 401 });
  });

  await page.goto("/");
  const loader = page.getByRole("status", { name: "Starting Codebreaker" });
  await expect(loader).toBeVisible();
  await expect.poll(() => attempts).toBeGreaterThan(1);
  await page.clock.install();
  await page.clock.fastForward(5000);
  await expect(loader).toBeVisible();

  const lookup = page.waitForRequest("**/auth/me");
  backend.resolve();
  await lookup;
  await page.clock.fastForward(5000);
  await expect(loader).toBeVisible();
  session.resolve();

  await expect(page.getByRole("button", { name: "ENTER_AS_GUEST" })).toBeVisible();
  await expect(loader).toBeHidden();
});

test("a failed wake-up exposes Continue offline below the logs on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route("**/wakeup", route => route.fulfill({ status: 503 }));
  await page.route("**/auth/me", route => route.fulfill({ status: 401 }));

  await page.goto("/");
  const button = page.getByRole("button", { name: "Continue offline" });
  const log = page.getByText(/INITIATING TACTICAL HANDSHAKE/);
  await expect(button).toBeInViewport({ ratio: 1 });
  await expect(log).toBeInViewport({ ratio: 1 });
  const buttonBox = (await button.boundingBox())!;
  const logBox = (await log.boundingBox())!;
  expect(logBox.y + logBox.height).toBeLessThan(buttonBox.y);
  expect(buttonBox.x + buttonBox.width / 2).toBeCloseTo(160, 0);

  await button.click();
  await expect(page.getByRole("button", { name: "ENTER_AS_GUEST" })).toBeVisible();
});
