import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, createUser, rlsConfigured } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;
const DAY = 86400000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const today = () => iso(Date.now());

describe.skipIf(!rlsConfigured)("RLS: gastos previstos y estado de cada cargo", () => {
  let ana: U, eva: U;
  let personal: string;
  const toDelete: string[] = [];
  const ok = <T>(r: { data: T; error: { message: string } | null }) => { expect(r.error?.message).toBeUndefined(); return r.data; };
  const planned = async (description: string, extra: Record<string, unknown> = {}) =>
    ok(await ana.client.rpc("save_planned", { p: { space_id: personal, description, amount_cents: 4500, due_on: today(), ...extra } })) as string;
  const pay = (args: { charge?: string; recurring?: string; date?: string; amount?: number }) =>
    ana.client.rpc("pay_charge", { p_charge: args.charge ?? null, p_recurring: args.recurring ?? null, p_date: args.date ?? null, p_amount: args.amount ?? null, p_paid_on: today() });
  const expensesOf = async (description: string) => (await admin().from("expenses").select("id, amount_base_cents, spent_at, recurring_id").eq("space_id", personal).eq("description", description)).data!;
  const rowsOf = async (description: string) => (await admin().from("planned_charges").select("id, due_on, skipped, expense_id, amount_cents").eq("space_id", personal).eq("description", description).order("due_on")).data!;
  const fixed = async (description: string, extra: Record<string, unknown> = {}) =>
    ok(await ana.client.rpc("save_recurring", { p: { space_id: personal, description, amount_cents: 1200, frequency: "weekly", day: 1, next_run: today(), paid_from: "member", ...extra } })) as string;

  beforeAll(async () => {
    ana = await createUser("Ana"); eva = await createUser("Eva"); toDelete.push(ana.id, eva.id);
    personal = (await ana.client.from("spaces").select("id").eq("kind", "personal")).data![0]!.id;
  });
  afterAll(async () => { for (const id of toDelete) await admin().auth.admin.deleteUser(id); });

  it("un previsto no es un gasto hasta que se marca; marcarlo dos veces no lo duplica", async () => {
    const id = await planned("Viernes noche");
    expect(await expensesOf("Viernes noche")).toEqual([]);

    const [a, b] = await Promise.all([pay({ charge: id, amount: 5000 }), pay({ charge: id, amount: 5000 })]);
    const first = ok(a);
    expect(ok(b)).toBe(first);
    expect(ok(await pay({ charge: id }))).toBe(first);
    expect(await expensesOf("Viernes noche")).toEqual([{ id: first, amount_base_cents: 5000, spent_at: today(), recurring_id: null }]);
  });

  it("volver a «Pendiente» borra el gasto, y borrar el gasto devuelve el cargo a «Pendiente»", async () => {
    const id = await planned("Cena Leo");
    ok(await pay({ charge: id }));
    ok(await ana.client.rpc("unpay_charge", { p_charge: id }));
    expect(await expensesOf("Cena Leo")).toEqual([]);
    expect((await rowsOf("Cena Leo"))[0]!.expense_id).toBeNull();

    const expense = ok(await pay({ charge: id })) as string;
    ok(await ana.client.rpc("delete_expense", { p_id: expense }));
    expect((await rowsOf("Cena Leo"))[0]!.expense_id).toBeNull();
  });

  it("saltar y reactivar; lo pagado no se salta", async () => {
    const id = await planned("Entradas");
    ok(await ana.client.rpc("set_charge_skip", { p_charge: id, p_recurring: null, p_date: null, p_skip: true }));
    expect((await rowsOf("Entradas"))[0]!.skipped).toBe(true);
    ok(await ana.client.rpc("set_charge_skip", { p_charge: id, p_recurring: null, p_date: null, p_skip: false }));
    ok(await pay({ charge: id }));
    const r = await ana.client.rpc("set_charge_skip", { p_charge: id, p_recurring: null, p_date: null, p_skip: true });
    expect(r.error?.message).toMatch(/Pendiente/);
  });

  it("nadie ajeno ve ni toca los cargos, y la tabla no admite escrituras directas", async () => {
    const id = await planned("Regalo");
    expect((await eva.client.from("planned_charges").select("id").eq("id", id)).data).toEqual([]);
    expect((await eva.client.rpc("pay_charge", { p_charge: id, p_recurring: null, p_date: null, p_amount: null, p_paid_on: null })).error).not.toBeNull();
    expect((await eva.client.rpc("set_charge_skip", { p_charge: id, p_recurring: null, p_date: null, p_skip: true })).error).not.toBeNull();
    expect((await eva.client.rpc("delete_planned", { p_id: id })).error).not.toBeNull();
    expect((await eva.client.rpc("save_planned", { p: { space_id: personal, description: "Ajeno", amount_cents: 1, due_on: today() } })).error).not.toBeNull();
    expect((await ana.client.from("planned_charges").update({ amount_cents: 1 }).eq("id", id)).error).not.toBeNull();
    ok(await ana.client.rpc("delete_planned", { p_id: id }));
    expect(await rowsOf("Regalo")).toEqual([]);
  });

  it("la tarea diaria no apunta los que esperan a que los marques", async () => {
    const waits = await fixed("Luz", { auto_pay: false });
    await fixed("Agua"); // sin decir nada (versión anterior): se apunta solo
    ok(await admin().rpc("process_recurring"));
    ok(await admin().rpc("process_recurring"));

    expect(await expensesOf("Luz")).toEqual([]);
    expect(await rowsOf("Luz")).toMatchObject([{ due_on: today(), expense_id: null, skipped: false }]);
    expect(await expensesOf("Agua")).toHaveLength(1);
    expect((await rowsOf("Agua"))[0]!.expense_id).not.toBeNull();

    const paid = ok(await pay({ recurring: waits, date: today(), amount: 1350 }));
    expect(ok(await pay({ recurring: waits, date: today() }))).toBe(paid);
    expect(await expensesOf("Luz")).toEqual([{ id: paid, amount_base_cents: 1350, spent_at: today(), recurring_id: waits }]);
  });

  it("marcar por adelantado un cobro futuro no se vuelve a apuntar cuando llega su día", async () => {
    const tomorrow = iso(Date.now() + DAY);
    const rec = await fixed("Gimnasio", { next_run: tomorrow });
    ok(await pay({ recurring: rec, date: tomorrow }));
    // Llega el día: la tarea diaria lo encuentra ya apuntado
    await admin().from("recurring_expenses").update({ next_run: today() }).eq("id", rec);
    await admin().from("planned_charges").update({ due_on: today() }).eq("recurring_id", rec);
    ok(await admin().rpc("process_recurring"));
    expect(await expensesOf("Gimnasio")).toHaveLength(1);
  });

  it("no se puede marcar un día en el que no toca", async () => {
    const rec = await fixed("Seguro", { next_run: iso(Date.now() + 3 * DAY) });
    expect((await pay({ recurring: rec, date: iso(Date.now() + 4 * DAY) })).error?.message).toMatch(/no toca/);
    expect((await ana.client.rpc("set_charge_skip", { p_charge: null, p_recurring: rec, p_date: "2020-01-01", p_skip: true })).error).not.toBeNull();
  });

  it("los días ya pasados de un gasto fijo nuevo entran como pendientes o pagados", async (ctx) => {
    const first = `${today().slice(0, 7)}-01`;
    if (today() === first) return ctx.skip();
    const next = iso(Date.now() + 20 * DAY);
    await fixed("Alquiler", { frequency: "monthly", next_run: next, auto_pay: false, past: { status: "pending", dates: [first] } });
    expect(await rowsOf("Alquiler")).toMatchObject([{ due_on: first, expense_id: null }]);
    await fixed("Internet", { frequency: "monthly", next_run: next, auto_pay: false, past: { status: "paid", dates: [first] } });
    expect(await expensesOf("Internet")).toMatchObject([{ spent_at: first, amount_base_cents: 1200 }]);
    const bad = await ana.client.rpc("save_recurring", { p: { space_id: personal, description: "Mal", amount_cents: 1, frequency: "monthly", day: 1, next_run: next, paid_from: "member", past: { status: "pending", dates: ["2020-01-01"] } } });
    expect(bad.error).not.toBeNull();
  });

  it("vaciar el espacio se lleva los previstos", async () => {
    await planned("Viaje Lisboa");
    ok(await ana.client.rpc("clear_space", { p_space: personal, p_delete_accounts: false }));
    expect((await admin().from("planned_charges").select("id").eq("space_id", personal)).data).toEqual([]);
  });
});
