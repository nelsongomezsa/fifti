import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, createUser, rlsConfigured } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;

describe.skipIf(!rlsConfigured)("el plan continúa de un mes al siguiente", () => {
  let ana: U, eva: U, space: string, member: string, fund: string, other: string;

  beforeAll(async () => {
    ana = await createUser("Ana"); eva = await createUser("Eva");
    space = (await ana.client.from("spaces").select("id").eq("kind", "personal").single()).data!.id;
    member = (await ana.client.from("space_members").select("id").eq("space_id", space).single()).data!.id;
    [fund, other] = (await ana.client.from("funds").select("id").eq("space_id", space).order("position")).data!.map((f) => f.id as string) as [string, string];
  });
  afterAll(async () => { for (const u of [ana, eva]) await admin().auth.admin.deleteUser(u.id); });

  const ok = <T extends { data: unknown; error: { message: string } | null }>(r: T) => { expect(r.error?.message).toBeUndefined(); return r.data; };
  const save = (month: string, value = 5000) => ana.client.rpc("save_plan", {
    p: { space_id: space, month, notes: null, incomes: [{ member_id: member, expected_cents: 200000 }], allocations: [{ fund_id: fund, mode: "percent", value, planned_cents: value * 20 }] },
  });
  const read = async (month: string) => {
    const { data } = await admin().from("monthly_plans").select("id, status, copied_from, plan_incomes(expected_cents), plan_allocations(fund_id, mode, value, planned_cents, carry_cents)").eq("space_id", space).eq("month", month);
    return data!;
  };
  const go = (month: string, incomes: unknown[] = []) => ana.client.rpc("continue_plan", { p_space: space, p_month: month, p_incomes: incomes });

  it("sin plan anterior no crea nada", async () => {
    expect(ok(await go("2026-05-01"))).toBeNull();
    expect(await read("2026-05-01")).toHaveLength(0);
  });

  it("diciembre copia el plan de noviembre una sola vez, aunque se pida a la vez", async () => {
    ok(await save("2026-11-01"));
    const results = await Promise.all([go("2026-12-01"), go("2026-12-01"), admin().rpc("continue_plan", { p_space: space, p_month: "2026-12-01" })]);
    results.forEach(ok);
    expect(results.filter((r) => r.data)).toHaveLength(1);
    expect(ok(await go("2026-12-01"))).toBeNull();
    const rows = await read("2026-12-01");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ copied_from: "2026-11-01", plan_incomes: [{ expected_cents: 200000 }], plan_allocations: [{ fund_id: fund, mode: "percent", value: 5000, planned_cents: 100000, carry_cents: 0 }] });
  });

  it("los cobros del mes sustituyen al ingreso previsto, y lo ya guardado no se pisa", async () => {
    ok(await go("2027-01-01", [{ member_id: member, expected_cents: 195000 }]));
    expect((await read("2027-01-01"))[0]!.plan_incomes).toEqual([{ expected_cents: 195000 }]);
    ok(await save("2027-02-01", 3000));
    expect(ok(await go("2027-02-01"))).toBeNull();
    expect((await read("2027-02-01"))[0]).toMatchObject({ copied_from: null, plan_allocations: [{ value: 3000 }] });
  });

  it("un mes cerrado no cambia", async () => {
    ok(await admin().from("monthly_plans").insert({ space_id: space, month: "2027-03-01", status: "closed" }));
    expect(ok(await go("2027-03-01"))).toBeNull();
    expect((await read("2027-03-01"))[0]).toMatchObject({ status: "closed", plan_incomes: [], plan_allocations: [] });
    expect((await ana.client.rpc("reset_plan", { p_space: space, p_month: "2027-03-01" })).error).not.toBeNull();
  });

  it("el sobrante que pasa al mes siguiente se respeta al copiar, al editar y al empezar de cero", async () => {
    ok(await save("2027-05-01"));
    ok(await ana.client.rpc("close_plan", { p_space: space, p_month: "2027-05-01", p_decisions: [{ fund_id: fund, action: "rollover", leftover_cents: 1500 }, { fund_id: other, action: "rollover", leftover_cents: 700 }] }));
    ok(await go("2027-06-01"));
    const carried = async () => (await read("2027-06-01"))[0]!.plan_allocations.sort((a, b) => b.carry_cents - a.carry_cents);
    expect(await carried()).toMatchObject([{ fund_id: fund, value: 5000, carry_cents: 1500 }, { fund_id: other, value: 0, carry_cents: 700 }]);
    ok(await save("2027-06-01", 4000));
    expect(await carried()).toMatchObject([{ fund_id: fund, value: 4000, carry_cents: 1500 }, { fund_id: other, value: 0, carry_cents: 700 }]);
    ok(await ana.client.rpc("reset_plan", { p_space: space, p_month: "2027-06-01" }));
    expect(await carried()).toMatchObject([{ value: 0, planned_cents: 0, carry_cents: 1500 }, { value: 0, carry_cents: 700 }]);
    expect(ok(await go("2027-06-01"))).toBeNull(); // empezar de cero no se vuelve a copiar
  });

  it("nadie ajeno copia ni vacía el plan", async () => {
    expect((await eva.client.rpc("continue_plan", { p_space: space, p_month: "2027-08-01" })).error).not.toBeNull();
    expect((await eva.client.rpc("reset_plan", { p_space: space, p_month: "2027-06-01" })).error).not.toBeNull();
    expect(await read("2027-08-01")).toHaveLength(0);
  });
});
