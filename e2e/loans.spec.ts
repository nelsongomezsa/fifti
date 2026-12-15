import { expect, test, type Page } from "@playwright/test";
import { admin, e2eConfigured, login, newUser, personalOf, removeUsers, type TestUser } from "./helpers";
import { options, rowAction, swipe, swipeRow } from "./swipe-helpers";

test.skip(!e2eConfigured, "faltan las claves de pruebas");
test.use({ serviceWorkers: "block" });

const today = () => new Date().toISOString().slice(0, 10);
let ana: TestUser, spaceId: string, accountId: string;

test.beforeEach(async () => {
  ana = await newUser("Ana");
  spaceId = (await personalOf(ana)).spaceId;
  accountId = (await ana.client.rpc("save_account", { p: { space_id: spaceId, name: "Nómina", kind: "daily", opening_cents: 500000, opening_date: today() } })).data as string;
});
test.afterEach(async () => { await removeUsers(ana); });

async function open(page: Page, direction: "lent" | "borrowed") {
  const { error } = await admin().from("loans").insert({ user_id: ana.id, direction, person_name: "Leo", amount_cents: 328600, loan_date: today() });
  expect(error).toBeNull();
  await login(page, ana, spaceId);
  await page.goto("/prestamos");
  await page.waitForLoadState("networkidle");
}
const balance = async () => Number(((await ana.client.rpc("account_balances")).data as { account_id: string; balance_cents: number }[]).find((b) => b.account_id === accountId)!.balance_cents);
const paid = async () => ((await admin().from("loan_repayments").select("amount_cents").eq("user_id", ana.id)).data ?? []).map((r) => r.amount_cents);

test("devolver una parte desde el botón: baja lo que debes y la cuenta, y se puede borrar con «Deshacer»", async ({ page, isMobile }) => {
  await open(page, "borrowed");
  const card = page.getByRole("article", { name: "Me dejó Leo" });
  await expect(page.getByText(/Debes\s3\.?286,00/)).toBeVisible();

  await card.getByRole("button", { name: "Devolver una parte" }).click();
  const sheet = page.getByRole("dialog", { name: "Devolver una parte" });
  const amount = sheet.getByLabel(/¿Cuánto\?/);
  await expect(amount).toHaveValue("");
  await expect(amount).toHaveAttribute("inputmode", "decimal");
  await amount.fill("500");
  await sheet.getByLabel(/Cuenta de donde sale/).selectOption({ label: "Nómina" });
  await sheet.getByLabel("Nota (opcional)").fill("Viaje Lisboa");
  await sheet.getByRole("button", { name: "Guardar devolución" }).click();

  await expect(sheet).toHaveCount(0);
  await expect(card).toContainText(/Devuelto\s500,00\s€\sde\s3\.?286,00\s€ · Faltan\s2\.?786,00\s€/);
  await expect(page.getByText(/Debes\s2\.?786,00/)).toBeVisible();
  expect(await balance()).toBe(450000);
  expect((await admin().from("expenses").select("id").eq("space_id", spaceId)).data).toEqual([]);

  const repayment = /^(Borrar)?\d{1,2} \w{3}/;
  await rowAction(page, isMobile, repayment, "Borrar");
  await page.getByRole("status").filter({ hasText: "Devolución borrada" }).getByRole("button", { name: "Deshacer" }).click();
  await expect(card).toContainText("Viaje Lisboa");
  expect(await paid()).toEqual([50000]);
  await rowAction(page, isMobile, repayment, "Borrar");
  await expect.poll(paid, { timeout: 15_000 }).toEqual([]);
  await expect(page.getByText(/Debes\s3\.?286,00/)).toBeVisible();
  expect(await balance()).toBe(500000);
});

test("desde el menú «⋯», con el atajo «La mitad»", async ({ page }) => {
  await open(page, "borrowed");
  await options(page, "Me dejó Leo").first().click();
  await swipeRow(page, "Me dejó Leo").getByRole("listitem").getByRole("button", { name: "Devolver una parte" }).click();
  const sheet = page.getByRole("dialog", { name: "Devolver una parte" });
  await sheet.getByRole("button", { name: "La mitad" }).click();
  await expect(sheet.getByLabel(/¿Cuánto\?/)).toHaveValue("1643,00");
  await sheet.getByRole("button", { name: "Guardar devolución" }).click();
  await expect(page.getByText(/Debes\s1\.?643,00/)).toBeVisible();
  expect(await balance()).toBe(500000); // sin cuenta, el saldo no se toca
});

test("deslizando a la derecha, en un préstamo que hiciste tú: «Todo lo que falta» sube la cuenta", async ({ page, isMobile }) => {
  test.skip(!isMobile, "gesto de dedo");
  await open(page, "lent");
  await swipe(page, page.getByRole("article", { name: "Le dejé a Leo" }), 260);
  const sheet = page.getByRole("dialog", { name: "Me han devuelto una parte" });
  await sheet.getByRole("button", { name: "Todo lo que falta" }).click();
  await sheet.getByLabel(/Cuenta donde entra/).selectOption({ label: "Nómina" });
  await sheet.getByRole("button", { name: "Guardar devolución" }).click();
  await expect(page.getByText("Devueltos (1)")).toBeVisible();
  await expect(page.getByText(/Te deben\s0,00/)).toBeVisible();
  expect(await balance()).toBe(828600);
});
