import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, createUser, rlsConfigured } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;
const today = () => new Date().toISOString().slice(0, 10);

describe.skipIf(!rlsConfigured)("RLS: los gastos fijos que se apuntan solos bajan el saldo de su cuenta", () => {
  let ana: U;
  let personal: string;
  const ok = <T>(r: { data: T; error: { message: string } | null }) => { expect(r.error?.message).toBeUndefined(); return r.data; };
  const account = async (name: string) =>
    ok(await ana.client.rpc("save_account", { p: { space_id: personal, name, kind: "daily", opening_cents: 100000, opening_date: today() } })) as string;
  // Como la app: primero la regla y después su cuenta
  const fixed = async (description: string, accountId?: string) => {
    const id = ok(await ana.client.rpc("save_recurring", { p: { space_id: personal, description, amount_cents: 1200, frequency: "weekly", day: 1, next_run: today(), paid_from: "member" } })) as string;
    if (accountId) ok(await ana.client.rpc("set_movement_account", { p_kind: "recurring", p_id: id, p_account: accountId }));
  };
  const expensesOf = async (description: string) => (await admin().from("expenses").select("account_id, amount_base_cents").eq("space_id", personal).eq("description", description)).data!;
  const balance = async (id: string) => Number((ok(await ana.client.rpc("account_balances")) as { account_id: string; balance_cents: number }[]).find((b) => b.account_id === id)!.balance_cents);
  const run = async () => ok(await admin().rpc("process_recurring"));

  beforeAll(async () => {
    ana = await createUser("Ana");
    personal = (await ana.client.from("spaces").select("id").eq("kind", "personal")).data![0]!.id;
  });
  afterAll(async () => { await admin().auth.admin.deleteUser(ana.id); });

  it("sin cuenta en la regla, el gasto sigue sin cuenta", async () => {
    await fixed("Gimnasio");
    await run();
    expect(await expensesOf("Gimnasio")).toEqual([{ account_id: null, amount_base_cents: 1200 }]);
  });

  it("con cuenta, baja el saldo de la suya (no el de la predeterminada) y una sola vez", async () => {
    const main = await account("Nómina"); // la primera queda como predeterminada
    const acc = await account("Recibos");
    await fixed("Luz", acc);
    await run();
    await run();
    expect(await expensesOf("Luz")).toEqual([{ account_id: acc, amount_base_cents: 1200 }]);
    expect(await balance(acc)).toBe(98800);
    expect(await balance(main)).toBe(100000);
  });

  it("con la cuenta archivada, se apunta igual pero sin cuenta", async () => {
    const acc = await account("Antigua");
    await fixed("Agua", acc);
    ok(await admin().from("accounts").update({ archived_at: new Date().toISOString() }).eq("id", acc));
    await run();
    expect(await expensesOf("Agua")).toEqual([{ account_id: null, amount_base_cents: 1200 }]);
  });
});
