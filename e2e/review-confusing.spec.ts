import { expect, test, type Page } from "@playwright/test";
import { admin, e2eConfigured, login, newUser, personalOf, removeUsers, seedExpense, seedPlan, type TestUser } from "./helpers";
import { rowAction } from "./swipe-helpers";

test.skip(!e2eConfigured, "Faltan las claves de pruebas");
test.use({ serviceWorkers: "block" });

const today = () => new Date().toISOString().slice(0, 10);

let ana: TestUser, home: Awaited<ReturnType<typeof personalOf>>;
test.beforeEach(async () => { ana = await newUser("Ana"); await seedPlan(ana); home = await personalOf(ana); });
test.afterEach(async () => { await removeUsers(ana); });

const ok = <T extends { data: unknown; error: { message: string } | null }>(r: T) => { expect(r.error?.message).toBeUndefined(); return r.data; };
async function open(page: Page, path: string, space?: string) {
  await login(page, ana, space);
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

test("15 · sin resultados se dice que es por la búsqueda o los filtros, y se pueden quitar", async ({ page }) => {
  await seedExpense(ana, home.spaceId, home.memberId, "Cena", 2000);
  await open(page, "/movimientos?q=nada-que-ver");
  await expect(page.getByText("Ningún movimiento con esta búsqueda o estos filtros")).toBeVisible();
  await expect(page.getByText("Apunta el primero")).toHaveCount(0);
  await page.getByRole("button", { name: "Quitar filtros" }).click();
  await expect(page.getByRole("link", { name: /Cena/ })).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveValue("");
  expect(new URL(page.url()).searchParams.get("q")).toBeNull();
});

test("17 · un gasto es un «pago»; «cobro» queda para los ingresos", async ({ page }) => {
  ok(await ana.client.rpc("save_recurring", { p: { space_id: home.spaceId, description: "Alquiler", amount_cents: 65000, frequency: "monthly", day: Number(today().slice(8)), next_run: today(), paid_from: "member" } }));
  await open(page, "/inicio");
  await expect(page.getByRole("heading", { name: "Próximos pagos" })).toBeVisible();
  await page.goto("/fijos/nuevo");
  await expect(page.getByRole("group", { name: "Día del pago" })).toBeVisible();
  for (const path of ["/inicio", "/fijos/nuevo", "/inicio/prevision"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("main")).not.toContainText(/cobro/i);
  }
});

test("18 · desde Ajustes se puede vaciar o borrar un espacio, también uno archivado", async ({ page }) => {
  const make = async (name: string) => ok(await ana.client.rpc("create_space", { p_name: name, p_kind: "group" })) as string;
  const live = await make("PRUEBA"), old = await make("Viaje Lisboa");
  ok(await admin().from("spaces").update({ archived_at: new Date().toISOString() }).eq("id", old));
  await open(page, "/ajustes");

  await page.getByRole("button", { name: /PRUEBA/ }).click();
  const sheet = page.getByRole("dialog", { name: "PRUEBA" });
  await expect(sheet.getByRole("link", { name: /Miembros, porcentajes y enlaces/ })).toBeVisible();
  await expect(sheet.getByText("Vaciar quita lo apuntado y el espacio sigue. Borrar lo elimina del todo.")).toBeVisible();
  const below = (await sheet.getByRole("button", { name: "Borrar este espacio" }).boundingBox())!.y;
  expect(below).toBeGreaterThan((await sheet.getByRole("button", { name: "Vaciar este espacio" }).boundingBox())!.y);
  await sheet.getByRole("button", { name: "Cerrar" }).click();

  await page.getByRole("button", { name: /Viaje Lisboa.*Archivado/ }).click();
  const archived = page.getByRole("dialog", { name: "Viaje Lisboa" });
  await expect(archived.getByRole("link", { name: /Ver el resumen/ })).toBeVisible();
  await archived.getByRole("button", { name: "Borrar este espacio" }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("textbox").fill("Viaje Lisboa");
  await confirm.getByRole("button", { name: "Borrar" }).click();
  await expect.poll(async () => (await admin().from("spaces").select("id").in("id", [live, old])).data?.map((s) => s.id), { timeout: 15_000 }).toEqual([live]);
});

test("19 · «Objetivo» no se corta y el ajuste de saldo no se repite", async ({ page }) => {
  const account = ok(await ana.client.rpc("save_account", { p: { space_id: home.spaceId, name: "Nómina de Ana", kind: "daily", opening_cents: 0, opening_date: today() } })) as string;
  ok(await ana.client.rpc("adjust_account_balance", { p_account: account, p_target: 5000, p_note: "Ajuste de saldo" }));
  await open(page, `/cuentas/${account}`);
  await expect(page.getByRole("main")).toContainText("Ajuste de saldo");
  await expect(page.getByRole("main")).not.toContainText("Ajuste de saldo · Ajuste de saldo");

  await page.goto("/plan?vista=ahorro");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Nueva meta" }).click();
  const target = page.getByRole("textbox", { name: "Objetivo" });
  expect(await target.evaluate((el: HTMLInputElement) => {
    const canvas = document.createElement("canvas").getContext("2d")!;
    const style = getComputedStyle(el);
    canvas.font = `${style.fontSize} ${style.fontFamily}`;
    return canvas.measureText(el.placeholder).width <= el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  })).toBe(true);
});

test("19 · al borrar, se quita el aviso de «Préstamo apuntado.»", async ({ page, isMobile }) => {
  await open(page, "/prestamos");
  const form = page.locator("#nuevo-prestamo");
  await form.getByRole("textbox", { name: "Persona" }).fill("Leo");
  await form.getByRole("textbox", { name: "Importe" }).fill("80");
  await form.getByRole("button", { name: "Guardar préstamo" }).click();
  await expect(page.getByText("Préstamo apuntado.")).toBeVisible();
  await rowAction(page, isMobile, /Le dejé a Leo/, "Borrar");
  await expect(page.getByText("Préstamo apuntado.")).toHaveCount(0);
});
