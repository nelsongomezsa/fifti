import { expect, test } from "@playwright/test";
import { admin, e2eConfigured, login, newUser, personalOf, removeUsers, type TestUser } from "./helpers";

test.skip(!e2eConfigured, "Faltan las claves de pruebas");
test.use({ serviceWorkers: "block" });

// El plan se siembra en el mes pasado: el mes en curso es «el mes siguiente»
const at = (offset: number, day = 1) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, day)).toISOString().slice(0, 10);
};
const monthName = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("es-ES", { month: "long", timeZone: "UTC" });
const paydaysIn = (first: string, month: string) => {
  let n = 0;
  for (let t = Date.parse(`${first}T00:00:00Z`); t < Date.parse(`${month}T00:00:00Z`) + 32 * 86400000; t += 14 * 86400000) {
    if (new Date(t).toISOString().slice(0, 7) === month.slice(0, 7)) n++;
  }
  return n;
};

let ana: TestUser, home: Awaited<ReturnType<typeof personalOf>>;
test.beforeEach(async () => { ana = await newUser("Ana"); home = await personalOf(ana); });
test.afterEach(async () => { await removeUsers(ana); });

async function planLastMonth() {
  const fixed = home.funds.find((f) => f.kind === "fixed")!;
  const { error } = await ana.client.rpc("save_plan", {
    p: { space_id: home.spaceId, month: at(-1), notes: null, incomes: [{ member_id: home.memberId, expected_cents: 999900 }], allocations: [{ fund_id: fixed.id, mode: "percent", value: 5000, planned_cents: 499950 }] },
  });
  expect(error).toBeNull();
}
const plans = async (month: string) => (await admin().from("monthly_plans").select("copied_from, plan_incomes(expected_cents)").eq("space_id", home.spaceId).eq("month", month)).data!;

test("el mes siguiente trae el plan y los cobros de ese mes, sin «Configura tu plan», y se copia una sola vez", async ({ page }) => {
  await planLastMonth();
  // Cobra 1.000 € cada dos semanas desde el día 1: dos o tres cobros según el mes
  const first = at(0, 1);
  expect((await ana.client.rpc("save_income_rule", { p: { space_id: home.spaceId, member_id: home.memberId, source: "Cafetería", amount_cents: 100000, currency: "EUR", frequency: "biweekly", day: 1, next_run: first } })).error).toBeNull();
  const total = paydaysIn(first, at(0)) * 100000;

  await login(page, ana);
  for (const path of ["/inicio", "/plan", "/inicio", "/plan"]) {
    await page.goto(path);
    await expect(page.getByRole("note", { name: "Plan copiado" })).toContainText(`Plan de ${monthName(at(0))} copiado de ${monthName(at(-1))}`);
    await expect(page.getByText("Configura tu plan")).toHaveCount(0);
  }
  const saved = await plans(at(0));
  expect(saved).toHaveLength(1);
  expect(saved[0]).toEqual({ copied_from: at(-1), plan_incomes: [{ expected_cents: total }] });
  await expect(page.getByText(new RegExp(`Gastado 0,00\\s€ de ${(total / 200).toLocaleString("es-ES", { useGrouping: "always" }).replace(".", "\\.")},00`))).toBeVisible();

  // Un mes más adelante se ve el plan sin guardarlo todavía
  await page.goto(`/plan?mes=${at(1)}`);
  await expect(page.getByRole("note", { name: "Plan copiado" })).toBeVisible();
  await expect(page.getByText("Configura tu plan")).toHaveCount(0);
  expect(await plans(at(1))).toHaveLength(0);
});

test("«Empezar de cero» vacía el reparto copiado y no se vuelve a copiar", async ({ page }) => {
  await planLastMonth();
  await login(page, ana);
  await page.goto("/plan");
  await page.waitForLoadState("networkidle");
  await page.getByRole("note", { name: "Plan copiado" }).getByRole("button", { name: "Empezar de cero" }).click();
  await page.getByRole("button", { name: "Vaciar el reparto" }).click();
  await expect(page.getByText("Este mes no tiene reparto.", { exact: false })).toBeVisible({ timeout: 20_000 });
  await page.goto("/inicio");
  await expect(page.getByText("Gastado este mes").first()).toBeVisible();
  await expect(page.getByText("Configura tu plan")).toHaveCount(0);
  await expect(page.getByRole("note", { name: "Plan copiado" })).toHaveCount(0);
  expect(await plans(at(0))).toEqual([{ copied_from: null, plan_incomes: [] }]);
});

test("sin ningún plan anterior, la bienvenida llega rellena con los ingresos que se repiten y los gastos fijos", async ({ page }) => {
  expect((await ana.client.rpc("save_income_rule", { p: { space_id: home.spaceId, member_id: home.memberId, source: "Cafetería", amount_cents: 200000, currency: "EUR", frequency: "monthly", day: 1, next_run: at(0, 1) } })).error).toBeNull();
  expect((await ana.client.rpc("save_recurring", { p: { space_id: home.spaceId, description: "Alquiler", amount_cents: 130000, frequency: "monthly", day: 1, next_run: at(1), paid_from: "member" } })).error).toBeNull();
  await login(page, ana);
  await page.goto("/inicio");
  await page.getByRole("link", { name: "Empezar" }).click();
  await expect(page.getByRole("textbox", { name: "Tus ingresos" })).toHaveValue("2000,00");
  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect(page.getByRole("textbox", { name: "Fijos %" })).toHaveValue("65");
});
