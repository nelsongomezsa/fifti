import { expect, test, type Page } from "@playwright/test";
import { admin, e2eConfigured, login, newUser, openSheet, personalOf, removeUsers, seedExpense, seedPlan, typeAmount, type TestUser } from "./helpers";

test.skip(!e2eConfigured, "Faltan las claves de pruebas");
test.use({ serviceWorkers: "block" });

const day = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

let ana: TestUser, home: Awaited<ReturnType<typeof personalOf>>;
test.beforeEach(async () => { ana = await newUser("Ana"); await seedPlan(ana); home = await personalOf(ana); });
test.afterEach(async () => { await removeUsers(ana); });

const ok = <T extends { data: unknown; error: { message: string } | null }>(r: T) => { expect(r.error?.message).toBeUndefined(); return r.data; };

/** Grupo «PRUEBA» de Ana, con Leo como persona sin cuenta si se pide. */
async function group(withLeo = true) {
  const id = ok(await ana.client.rpc("create_space", { p_name: "PRUEBA", p_kind: "group" })) as string;
  const me = (await ana.client.from("space_members").select("id").eq("space_id", id).single()).data!.id as string;
  const leo = withLeo ? (ok(await ana.client.rpc("add_virtual_member", { p_space: id, p_name: "Leo" })) as string) : "";
  return { id, me, leo };
}
const account = async (name: string, kind = "daily") => ok(await ana.client.rpc("save_account", { p: { space_id: home.spaceId, name, kind, opening_cents: 50000, opening_date: day(-40) } })) as string;

async function open(page: Page, path: string, space?: string) {
  await login(page, ana, space);
  if (path !== "/inicio") await page.goto(path);
  await page.waitForLoadState("networkidle");
}

test("1 · en un grupo sin plan, «Empezar» abre «Cambiar reparto»", async ({ page }) => {
  const g = await group();
  for (const path of ["/inicio", "/plan"]) {
    await open(page, path, g.id);
    await page.getByRole("link", { name: "Empezar" }).or(page.getByRole("button", { name: "Empezar" })).click();
    await expect(page.getByRole("dialog", { name: "Cambiar reparto" })).toBeVisible();
  }
});

test("2 · al añadir a alguien los porcentajes se reparten y suman 100; si no suman, se avisa", async ({ page }) => {
  const g = await group(false);
  await open(page, `/espacio/${g.id}`, g.id);
  const inputs = page.locator('input[name^="bp_"]');
  await expect(inputs).toHaveCount(1);
  await page.getByRole("textbox", { name: "Nombre" }).fill("Leo");
  await page.getByRole("button", { name: "Añadir", exact: true }).click();
  await expect(inputs).toHaveCount(2);
  await expect(inputs.nth(0)).toHaveValue("50,00");
  await expect(inputs.nth(1)).toHaveValue("50,00");
  await inputs.nth(0).fill("80");
  await expect(page.getByRole("alert").filter({ hasText: "Suman 130 %" })).toBeVisible();
});

/** Textos visibles con un importe que el modo discreto no tapa. */
const uncovered = (page: Page) => page.evaluate(() => {
  const amount = /(?<![\d.,])\d{1,3}(?:\.\d{3})*,\d{2}(?!\d|\s?%)/;
  const out: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement!;
    if (!amount.test(node.textContent ?? "") || el.closest(".money, .recharts-wrapper, output, option, script, style, .sr-only")) continue;
    if (!el.checkVisibility()) continue;
    out.push((el.closest("p, li, div, button, a") ?? el).textContent!.replace(/\s+/g, " ").slice(0, 90));
  }
  return [...new Set(out)];
});

test("3 · el modo discreto tapa los importes de todas las pantallas y avisos", async ({ page }) => {
  test.setTimeout(150_000);
  const g = await group();
  await admin().from("profiles").update({ discreet_mode: true }).eq("id", ana.id);
  await admin().from("spaces").update({ daily_budget_cents: 5000 }).eq("id", g.id);
  const acc = await account("Nómina de Ana", "payroll");
  const savings = await account("Ahorro de Ana", "savings");
  await seedExpense(ana, home.spaceId, home.memberId, "Café", 250);
  ok(await ana.client.rpc("save_expense", { p: { client_id: crypto.randomUUID(), space_id: g.id, description: "Cena", spent_at: day(), amount_cents: 3000, currency: "EUR", fx_rate: 1, amount_base_cents: 3000, paid_from: "member", split_mode: "equal", is_private: false, tags: [], payers: [{ member_id: g.me, amount_cents: 3000 }], splits: [{ member_id: g.me, share_bp: 5000, amount_cents: 1500 }, { member_id: g.leo, share_bp: 5000, amount_cents: 1500 }] } }));
  ok(await ana.client.rpc("save_income", { p: { space_id: home.spaceId, member_id: home.memberId, amount_cents: 123450, source: "Nómina", received_at: day(), account_id: acc } }));
  ok(await ana.client.rpc("create_transfer", { p_from: acc, p_to: savings, p_amount: 4000, p_date: day(), p_note: null, p_source: "manual" }));
  ok(await ana.client.rpc("record_settlement", { p_space: g.id, p_from: g.leo, p_to: g.me, p_amount: 300, p_method: "cash", p_note: null, p_date: null }));
  ok(await ana.client.rpc("save_recurring", { p: { space_id: home.spaceId, description: "Alquiler", amount_cents: 65000, frequency: "monthly", day: 28, next_run: day(3), paid_from: "member" } }));
  const expense = (await ana.client.from("expenses").select("id").eq("space_id", home.spaceId).eq("description", "Café").single()).data!.id;

  const leaks: string[] = [];
  const check = async (label: string) => { for (const t of await uncovered(page)) leaks.push(`${label}: ${t}`); };
  await open(page, "/inicio");
  for (const path of ["/inicio", "/plan", "/plan?vista=fijos", "/plan?vista=ahorro", "/movimientos", `/movimientos/${expense}`, "/cuentas", `/cuentas/${acc}`, "/calendario", "/calendario?vista=proximos", "/inicio/ingresos", "/inicio/ahorro", "/inicio/prevision", `/inicio/fondo/${home.funds[0]!.id}`, "/prestamos", "/ingreso", "/traspaso", "/tendencias", "/resumen-mensual", "/tu-ano", "/ajustes"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await check(path);
  }
  await page.context().addCookies([{ name: "fifti_bubble", value: g.id, url: page.url() }]);
  for (const path of ["/inicio", "/plan", "/movimientos", "/balance", "/compra", `/espacio/${g.id}`]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await check(`grupo ${path}`);
  }
  // El aviso de «Guardado» tras apuntar un gasto en el grupo
  await page.goto("/inicio");
  await page.waitForLoadState("networkidle");
  await openSheet(page);
  await typeAmount(page, "12");
  await page.getByLabel("Concepto").fill("Taxi");
  await check("hoja");
  await page.getByRole("button", { name: /^Guardar en/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "tu parte" })).toBeVisible();
  await check("aviso");
  expect(leaks).toEqual([]);
});

test("4 y 5 · las partes de grupo cuentan como salidas, van en su día y salen en Inicio", async ({ page }) => {
  const g = await group();
  await seedExpense(ana, g.id, g.me, "Cena", 2411);
  await open(page, "/movimientos");
  await expect(page.getByLabel("Resumen del mes")).toContainText("−24,11");
  const today = page.getByRole("region", { name: "Hoy" });
  await expect(today).toContainText("Tu parte de PRUEBA");
  await expect(page.getByRole("main")).not.toContainText(day());
  await page.goto("/inicio");
  await expect(page.getByText("Aún no hay movimientos")).toHaveCount(0);
  await expect(page.getByRole("main")).toContainText("Tu parte de PRUEBA");
});

test("5 · un ingreso y un traspaso también salen en «Últimos movimientos»", async ({ page }) => {
  const a = await account("Nómina de Ana", "payroll"), b = await account("Ahorro de Ana", "savings");
  ok(await ana.client.rpc("save_income", { p: { space_id: home.spaceId, member_id: home.memberId, amount_cents: 100000, source: "Cafetería", received_at: day() } }));
  ok(await ana.client.rpc("create_transfer", { p_from: a, p_to: b, p_amount: 4000, p_date: day(), p_note: null, p_source: "manual" }));
  await open(page, "/inicio");
  await expect(page.getByRole("main")).toContainText("Cafetería");
  await expect(page.getByRole("main")).toContainText("Nómina de Ana → Ahorro de Ana");
});

test("6 · «Nueva cuenta» se abre vacía después de guardar y de cerrar", async ({ page }) => {
  await open(page, "/cuentas");
  const button = page.getByRole("button", { name: "Nueva cuenta" });
  const dialog = page.getByRole("dialog", { name: "Nueva cuenta" });
  const fill = async (name: string) => {
    await dialog.getByRole("textbox", { name: "Nombre" }).fill(name);
    await dialog.getByLabel("Saldo inicial").fill("100");
    await dialog.getByLabel("Moneda de la cuenta").selectOption("AUD");
    await dialog.getByRole("button", { name: "#FF9F43" }).click();
  };
  const empty = async () => {
    await expect(dialog.getByRole("textbox", { name: "Nombre" })).toHaveValue("");
    await expect(dialog.getByLabel("Saldo inicial")).toHaveValue("");
    await expect(dialog.getByLabel("Moneda de la cuenta")).toHaveValue("EUR");
    await expect(dialog.getByRole("button", { name: "#FF9F43" })).toHaveAttribute("aria-pressed", "false");
  };
  await button.click();
  await fill("PRUEBA A");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog).toBeHidden();
  await button.click();
  await empty();
  await fill("A medias");
  await dialog.getByRole("button", { name: "Cerrar" }).click();
  await button.click();
  await empty();
  expect((await admin().from("accounts").select("name, currency, opening_cents").eq("owner_user_id", ana.id)).data).toEqual([{ name: "PRUEBA A", currency: "AUD", opening_cents: 10000 }]);
});

test("7 · una regla recién creada se aplica sin recargar", async ({ page }) => {
  await open(page, "/reglas");
  await page.waitForTimeout(1500); // el contexto de la hoja ya está guardado, todavía sin la regla
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Crear regla" }) });
  await form.getByRole("textbox", { name: "Texto" }).fill("uberprueba");
  await form.getByRole("combobox", { name: "Categoría" }).selectOption({ label: "Transporte" });
  await form.getByRole("button", { name: "Crear regla" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "uberprueba" })).toBeVisible();
  await openSheet(page);
  const sheet = page.getByRole("dialog", { name: "Nuevo gasto" });
  await sheet.getByLabel("Concepto").fill("uberprueba");
  await expect(sheet.getByRole("group", { name: "Categoría" }).getByRole("button", { name: /^Transporte/ })).toContainText("Sugerida", { timeout: 3000 });
});

test("8 · los pagos registrados se leen: método traducido, fecha y signo «−»", async ({ page }) => {
  const g = await group();
  await seedExpense(ana, g.id, g.me, "Cena", 100);
  ok(await ana.client.rpc("record_settlement", { p_space: g.id, p_from: g.me, p_to: g.leo, p_amount: 1217, p_method: "cash", p_note: null, p_date: null }));
  ok(await ana.client.rpc("record_settlement", { p_space: g.id, p_from: g.me, p_to: g.leo, p_amount: 1, p_method: "transfer", p_note: null, p_date: null }));
  await open(page, "/balance", g.id);
  const main = page.getByRole("main");
  await expect(main).toContainText("Efectivo");
  await expect(main).toContainText("Transferencia");
  await expect(main).not.toContainText(/cash|transfer\b/);
  await expect(main).not.toContainText(day());
  await expect(main).toContainText("−12,18"); // lo que debe Leo
  await expect(main).not.toContainText(/-\d/);
});

test("10 · «Avisarme antes» se puede cambiar en cada gasto fijo", async ({ page }) => {
  await open(page, "/fijos/nuevo");
  await page.getByRole("textbox", { name: /Importe/ }).first().fill("12");
  await page.getByRole("textbox", { name: /Concepto/ }).fill("Seguro de Ana");
  const toggle = page.getByRole("switch", { name: "Avisarme antes" });
  await expect(toggle).toBeChecked();
  await page.getByRole("combobox", { name: "Días de antelación" }).selectOption("7");
  await page.getByRole("button", { name: /^Guardar/ }).click();
  await expect(page).toHaveURL(/\/plan\?vista=fijos/);
  const stored = async () => (await admin().from("recurring_expenses").select("id, remind_days").eq("space_id", home.spaceId)).data![0]!;
  await expect.poll(async () => (await stored()).remind_days).toBe(7);
  await page.goto(`/fijos/nuevo?id=${(await stored()).id}`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("combobox", { name: "Días de antelación" })).toHaveValue("7");
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect.poll(async () => (await stored()).remind_days).toBe(0);
});

test("11 · «Terminar compra» dice la categoría con la que de verdad se guarda", async ({ page }) => {
  const g = await group();
  // Sin la categoría «Súper»: se guarda en la siguiente que haya
  await admin().from("categories").delete().eq("space_id", g.id).eq("system_key", "cat.groceries");
  await open(page, "/compra", g.id);
  await page.getByRole("textbox", { name: "Artículo" }).fill("Leche");
  await page.getByRole("button", { name: "Añadir", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Leche" })).toBeEnabled();
  await page.getByRole("button", { name: "Terminar compra" }).click();
  const dialog = page.getByRole("dialog", { name: "Terminar compra" });
  const text = (await dialog.locator("p").first().textContent())!;
  await dialog.getByRole("textbox", { name: "Total de la compra" }).fill("10");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Compra guardada" })).toBeVisible();
  const saved = (await admin().from("expenses").select("categories(name)").eq("space_id", g.id).single()).data!;
  const category = (saved.categories as unknown as { name: string } | null)?.name;
  expect(category).toBeTruthy();
  expect(text).toContain(`en ${category}`);
});

test("12 y 13 · editar dice «Guardar cambios» y un gasto nuevo empieza en el espacio que se ve", async ({ page }) => {
  const g = await group();
  await seedExpense(ana, g.id, g.me, "Cena", 3000);
  const id = (await ana.client.from("expenses").select("id").eq("space_id", g.id).single()).data!.id;
  await open(page, "/inicio", g.id);
  await page.evaluate((personal) => localStorage.setItem("fifti:lastSpace", personal), home.spaceId);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await openSheet(page);
  await expect(page.getByRole("dialog", { name: "Nuevo gasto" }).getByRole("button", { name: "PRUEBA", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.goto(`/movimientos/${id}`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Editar gasto" }).getByRole("button", { name: "Guardar cambios" })).toBeVisible();
});

test("14 · en inglés, el título de la pestaña y las etiquetas van en inglés", async ({ page }) => {
  await login(page, ana);
  await page.context().addCookies([{ name: "fifti_locale", value: "en", url: page.url() }]);
  for (const [path, title] of [["/inicio", "Home"], ["/movimientos", "Transactions"], ["/plan", "Plan"], ["/cuentas", "My accounts"]] as const) {
    await page.goto(path);
    await expect(page).toHaveTitle(`${title} · Fifti`);
  }
  await expect(page.getByRole("button", { name: "Discreet mode" })).toBeVisible();
});
