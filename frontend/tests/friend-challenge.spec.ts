import { expect, test, type BrowserContext } from "@playwright/test";

const backend = process.env.TEST_API_URL || "http://localhost:18000";

async function signIn(context: BrowserContext, name: string) {
  const response = await context.request.post(`${backend}/auth/register`, {
    data: { username: name, password: "browser-test-password" },
  });
  expect(response.ok()).toBeTruthy();
}

test("account host and shared-link invitee enter the lobby and explicitly ready up", async ({ page, browser }) => {
  const stamp = Date.now();
  await signIn(page.context(), `Host${stamp}`);
  await page.goto("/multiplayer");
  await page.getByRole("button", { name: "OVERDRIVE", exact: true }).click();
  await page.getByRole("button", { name: /MASTER/ }).click();
  await page.getByRole("button", { name: "CREATE_ROOM" }).click();
  await expect(page).toHaveURL(/mode=overdrive&level=6&repeats=true/);
  await expect(page.getByText("Uplink_Lobby")).toBeVisible();
  await expect(page.getByPlaceholder("GHOST_STALKER...")).toHaveCount(0);
  const link = new URL(page.url()).pathname;
  const invitee = await browser.newContext();
  try {
    await signIn(invitee, `Friend${stamp}`);
    const friend = await invitee.newPage();
    await friend.goto(link);
    await expect(friend.getByText("Uplink_Lobby")).toBeVisible();
    await expect(page.getByText(`Friend${stamp}`, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "READY_TO_DEPLOY" }).click();
    await expect(friend.getByRole("button", { name: "READY_TO_DEPLOY" })).toBeVisible();
    await friend.getByRole("button", { name: "READY_TO_DEPLOY" }).click();
    await expect(page.getByText("LOCAL_OPERATIVE").first()).toBeVisible();
  } finally {
    await invitee.close();
  }
});

test("shared links show editable setup for returning guests and empty setup for visitors", async ({ page, browser }) => {
  await signIn(page.context(), `Host${Date.now()}`);
  await page.goto("/multiplayer");
  await page.getByRole("button", { name: "CREATE_ROOM" }).click();
  await expect(page.getByText("Uplink_Lobby")).toBeVisible();
  const link = new URL(page.url()).pathname;
  const guest = await browser.newContext();
  try {
    const visitor = await guest.newPage();
    await visitor.goto(link);
    await expect(visitor.getByPlaceholder("GHOST_STALKER...")).toHaveValue("");
    await visitor.goto("/");
    await visitor.getByRole("button", { name: "ENTER_AS_GUEST" }).click();
    await visitor.waitForURL("**/play");
    const name = await visitor.evaluate(() => localStorage.getItem("codebreaker_operative"));
    expect(name).toBeTruthy();
    await visitor.goto(link);
    await expect(visitor.getByPlaceholder("GHOST_STALKER...")).toHaveValue(name!);
    await visitor.getByPlaceholder("GHOST_STALKER...").fill("EditedGuest");
    await visitor.getByRole("button", { name: "INITIALIZE_LINK" }).click();
    await expect(page.getByText("EditedGuest")).toBeVisible();
  } finally {
    await guest.close();
  }
});
