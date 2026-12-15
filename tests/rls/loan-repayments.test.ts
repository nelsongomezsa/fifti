import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, createUser, rlsConfigured } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;
const today = () => new Date().toISOString().slice(0, 10);

describe.skipIf(!rlsConfigured)("RLS: devoluciones de préstamos y saldo de las cuentas", () => {
  let ana: U, eva: U;
  let personal: string;
  const toDelete: string[] = [];
  const ok = <T>(r: { data: T; error: { message: string } | null }) => { expect(r.error?.message).toBeUndefined(); return r.data; };
  const account = async (u: U, space: string, name: string) =>
    ok(await u.client.rpc("save_account", { p: { space_id: space, name, kind: "daily", opening_cents: 100000, opening_date: today() } })) as string;
  const loan = async (direction: "lent" | "borrowed") =>
    ok(await ana.client.from("loans").insert({ direction, person_name: "Leo", amount_cents: 50000 }).select("id").single())!.id as string;
  const repay = (loanId: string, cents: number, accountId: string | null = null) =>
    ana.client.from("loan_repayments").insert({ loan_id: loanId, amount_cents: cents, account_id: accountId }).select("id").single();
  const balance = async (id: string) => Number((ok(await ana.client.rpc("account_balances")) as { account_id: string; balance_cents: number }[]).find((b) => b.account_id === id)!.balance_cents);

  beforeAll(async () => {
    ana = await createUser("Ana"); eva = await createUser("Eva"); toDelete.push(ana.id, eva.id);
    personal = (await ana.client.from("spaces").select("id").eq("kind", "personal")).data![0]!.id;
  });
  afterAll(async () => { for (const id of toDelete) await admin().auth.admin.deleteUser(id); });

  it("devolver lo que debes baja la cuenta, que te devuelvan la sube, y nada es gasto ni ingreso", async () => {
    const acc = await account(ana, personal, "Nómina");
    const owed = await loan("borrowed"), lent = await loan("lent");
    const first = ok(await repay(owed, 20000, acc))!.id as string;
    expect(await balance(acc)).toBe(80000);
    ok(await repay(lent, 5000, acc));
    expect(await balance(acc)).toBe(85000);
    ok(await ana.client.rpc("delete_item", { p_kind: "repayment", p_id: first }));
    expect(await balance(acc)).toBe(105000);
    expect((await admin().from("expenses").select("id").eq("space_id", personal)).data).toEqual([]);
    expect((await admin().from("incomes").select("id").eq("space_id", personal)).data).toEqual([]);
  });

  it("sin cuenta el saldo no cambia, y no se puede devolver más de lo que falta", async () => {
    const acc = await account(ana, personal, "Diaria");
    const id = await loan("borrowed");
    ok(await repay(id, 49999));
    expect(await balance(acc)).toBe(100000);
    expect((await repay(id, 2)).error?.message).toContain("supera");
  });

  it("no se puede usar la cuenta de otra persona", async () => {
    const theirSpace = (await eva.client.from("spaces").select("id").eq("kind", "personal")).data![0]!.id as string;
    const theirs = await account(eva, theirSpace, "Cuenta de Eva");
    const id = await loan("borrowed");
    expect((await repay(id, 100, theirs)).error).not.toBeNull();
    expect((await admin().from("loan_repayments").select("id").eq("loan_id", id)).data).toEqual([]);
  });

  it("al borrar la cuenta, la devolución sigue; con devoluciones no cambia de moneda", async () => {
    const acc = await account(ana, personal, "Vieja");
    const rep = ok(await repay(await loan("borrowed"), 100, acc))!.id as string;
    expect((await admin().from("accounts").update({ currency: "USD" }).eq("id", acc)).error?.message).toContain("moneda");
    ok(await ana.client.rpc("delete_account", { p_id: acc }));
    expect((await admin().from("loan_repayments").select("account_id, account_cents, amount_cents").eq("id", rep).single()).data).toEqual({ account_id: null, account_cents: null, amount_cents: 100 });
  });
});
