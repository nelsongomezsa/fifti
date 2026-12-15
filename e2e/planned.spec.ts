import { expect, test } from "@playwright/test";
import { e2eConfigured, login, newUser, personalOf, removeUsers, type TestUser } from "./helpers";
import { swipe } from "./swipe-helpers";

test.skip(!e2eConfigured, "faltan las claves de pruebas (.env.test.local)");

let ana: TestUser;
test.beforeEach(async () => { ana = await newUser("Ana"); });
test.afterEach(async () => { await removeUsers(ana); });

const today = () => new Date().toISOString().slice(0, 10);
const expensesOf = async (description: string) => (await ana.client.from("expenses").select("amount_base_cents").eq("description", description)).data ?? [];

test("crear un previsto, marcarlo pagado, deshacer y saltar", async ({ page }) => {
  const p = await personalOf(ana);
  await login(page, ana, p.spaceId);

  await page.getByRole("button", { name: "Añadir gasto" }).click();
  await page.getByRole("dialog", { name: "¿Qué quieres apuntar?" }).getByRole("link", { name: /Gasto previsto/ }).click();
  await page.getByLabel(/Importe/).fill("45");
  await page.getByLabel("Concepto").fill("Viernes noche");
  await page.getByRole("button", { name: "Guardar gasto previsto" }).click();

  await expect(page).toHaveURL(/\/calendario/);
  const card = page.getByRole("article", { name: "Viernes noche" });
  await expect(card).toContainText("Pendiente");
  expect(await expensesOf("Viernes noche")).toEqual([]);

  // Pagado, con el importe cambiado
  await card.getByRole("button", { name: "Pagado", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Marcar como pagado" });
  await sheet.getByLabel(/Importe/).fill("47,50");
  await sheet.getByRole("button", { name: "Apuntar el pago" }).click();
  await expect(card).toContainText("Pagado");
  await expect.poll(async () => expensesOf("Viernes noche")).toEqual([{ amount_base_cents: 4750 }]);

  // Deshacer
  await card.getByRole("button", { name: "Volver a pendiente" }).click();
  await expect(card).toContainText("Pendiente");
  await expect.poll(async () => (await expensesOf("Viernes noche")).length).toBe(0);

  // Saltar
  await card.getByRole("button", { name: "Saltar", exact: true }).click();
  await expect(card).toContainText("Saltado");
  await expect.poll(async () => (await ana.client.from("planned_charges").select("skipped").eq("description", "Viernes noche")).data).toEqual([{ skipped: true }]);
});

test("un gasto fijo que espera: deslizar a la derecha lo marca pagado y a la izquierda lo salta", async ({ page, isMobile }) => {
  test.skip(!isMobile, "gesto de dedo");
  const p = await personalOf(ana);
  const day = new Date().getUTCDate();
  for (const description of ["Luz", "Agua"]) {
    const { error } = await ana.client.rpc("save_recurring", { p: { space_id: p.spaceId, description, amount_cents: 3000, frequency: "monthly", day, next_run: today(), paid_from: "member", auto_pay: false } });
    expect(error).toBeNull();
  }
  await login(page, ana, p.spaceId);
  await page.goto("/calendario");
  await page.waitForLoadState("networkidle");

  const luz = page.getByRole("article", { name: "Luz" });
  await swipe(page, luz, 260);
  await page.getByRole("dialog", { name: "Marcar como pagado" }).getByRole("button", { name: "Apuntar el pago" }).click();
  await expect(luz).toContainText("Pagado");
  await expect.poll(async () => expensesOf("Luz")).toEqual([{ amount_base_cents: 3000 }]);

  const agua = page.getByRole("article", { name: "Agua" });
  await swipe(page, agua, -260);
  await expect(agua).toContainText("Saltado");
});
