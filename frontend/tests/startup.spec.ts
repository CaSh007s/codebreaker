import { expect, test } from "@playwright/test";

test("cold startup keeps the loader through backend wake-up and session lookup", async ({ page }) => {
  let attempts = 0;
  const backend = Promise.withResolvers<void>();
  const session = Promise.withResolvers<void>();
  const wakeupUrl = new URL("/wakeup", test.info().project.use.baseURL).href;
  await page.route(wakeupUrl, async route => {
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

test("the sidebar uses the app's wake-up endpoint and recovers when it responds", async ({ page }) => {
  let checks = 0;
  let ready = false;
  const wakeupUrl = new URL("/wakeup", test.info().project.use.baseURL).href;
  await page.route(wakeupUrl, route => ++checks === 1 || ready
    ? route.fulfill({ json: { status: "ok" } })
    : route.fulfill({ status: 503 }));
  await page.route("**/health", route => route.fulfill({ status: 503 }));
  await page.route("**/auth/me", route => route.fulfill({ status: 401 }));
  await page.addInitScript(() => sessionStorage.setItem("codebreaker_entry_access", "guest"));

  await page.goto("/play");
  await expect(page.getByTitle("Service offline")).toContainText("Offline");
  ready = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByTitle("Service online")).toContainText("Operational");
});

test("a failed wake-up exposes Play offline below the logs on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  let recovered = false;
  await page.route("**/wakeup", route => recovered
    ? route.fulfill({ json: { status: "ok" } })
    : route.fulfill({ status: 503 }));
  await page.route("**/auth/me", route => route.fulfill({ status: 401 }));

  await page.goto("/");
  const button = page.getByRole("button", { name: "Play offline" });
  const log = page.getByText(/INITIATING TACTICAL HANDSHAKE/);
  await expect(button).toBeInViewport({ ratio: 1 });
  await expect(log).toBeInViewport({ ratio: 1 });
  const buttonBox = (await button.boundingBox())!;
  const logBox = (await log.boundingBox())!;
  expect(logBox.y + logBox.height).toBeLessThan(buttonBox.y);
  expect(buttonBox.x + buttonBox.width / 2).toBeCloseTo(160, 0);

  await button.click();
  const levels = page.getByRole("button", { name: /STANDARD_LEVELS/ });
  await expect(levels).toBeVisible();
  await expect(page.getByRole("button", { name: /BACK_TO_ROOT/ })).toHaveCount(0);
  await expect(page.getByLabel("Quick navigation")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByLabel("Primary navigation")).toHaveCount(0);
  await levels.click();
  await page.getByRole("button", { name: "DEPLOY_MODULE" }).click();
  const surrender = page.getByRole("button", { name: /SURRENDER/ });
  await expect(surrender).toBeEnabled();
  recovered = true;
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/wakeup") && response.ok()),
    page.evaluate(() => window.dispatchEvent(new Event("online"))),
  ]);
  const reconnect = page.getByRole("button", { name: "Return online" });
  await expect(reconnect).toHaveCount(0);
  await surrender.click();
  await reconnect.click();
  await expect(page.getByRole("button", { name: "ENTER_AS_GUEST" })).toBeVisible();
});

test("the selector rechecks recovery and restores a signed-in session", async ({ page }) => {
  let ready = false;
  await page.route("**/wakeup", route => route.fulfill({
    status: ready ? 200 : 503, json: { status: ready ? "ok" : "unavailable" },
  }));
  await page.route("**/auth/me", route => route.fulfill({
    json: { user: { id: "saved", username: "SAVED_OPERATIVE", discriminator: "1234" } },
  }));
  await page.goto("/");
  await page.getByRole("button", { name: "Play offline" }).click();
  const levels = page.getByRole("button", { name: /STANDARD_LEVELS/ });
  await expect(levels).toBeVisible();
  await page.reload();
  await expect(levels).toBeVisible();

  const reconnect = page.getByRole("button", { name: "Return online" });
  ready = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(reconnect).toBeVisible();
  ready = false;
  await reconnect.click();
  await expect(reconnect).toBeHidden();
  await expect(levels).toBeVisible();

  ready = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await reconnect.click();
  await expect(page).toHaveURL(/\/play$/);
  await expect(page.getByRole("button", { name: /MULTIPLAYER/ }).last()).toBeVisible();
});
