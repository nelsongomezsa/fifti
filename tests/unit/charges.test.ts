import { describe, expect, it } from "vitest";
import { upcomingCharges } from "@/lib/calendar";
import { monthCharges, monthTotals, nextAfterPast, pastThisMonth, type ChargeRowData, type ChargeRule } from "@/lib/charges";
import { monthOutlook } from "@/lib/money";

const TODAY = "2026-12-15";
const row = (over: Partial<ChargeRowData>): ChargeRowData => ({
  id: "c1", recurring_id: null, due_on: "2026-12-10", description: "Viernes noche", amount_cents: 2000, category_id: null, payer_member_id: null, skipped: false, expense_id: null, ...over,
});
const rule: ChargeRule = { id: "r1", description: "Alquiler", amountCents: 50000, frequency: "monthly", day: 20, nextRun: "2026-12-20", categoryId: null };

describe("totales del mes", () => {
  it("total = pagado + pendiente; lo saltado no cuenta y lo pagado suma lo que de verdad se apuntó", () => {
    const charges = monthCharges([
      row({ id: "a", expense_id: "e1", amount_cents: 1000, expenses: { amount_base_cents: 1250, spent_at: "2026-12-11" } }),
      row({ id: "b", amount_cents: 700 }),
      row({ id: "c", skipped: true, amount_cents: 9999 }),
    ], [rule], new Set(), "2026-12-01", TODAY);
    expect(monthTotals(charges)).toEqual({ total: 51950, paid: 1250, pending: 50700 });
  });

  it("un mes sin cargos da cero", () => expect(monthTotals([])).toEqual({ total: 0, paid: 0, pending: 0 }));
});

describe("cargos de un mes", () => {
  it("marca como vencido lo pendiente de días pasados y no repite una fecha ya guardada", () => {
    const charges = monthCharges([row({ id: "p" }), row({ id: "r", recurring_id: "r1", due_on: "2026-12-20", description: "Alquiler", expense_id: "e", amount_cents: 50000 })], [rule], new Set(), "2026-12-01", TODAY);
    expect(charges.map((c) => [c.id, c.status, c.overdue])).toEqual([["p", "pending", true], ["r", "paid", false]]);
  });

  it("una fecha saltada de un gasto fijo sale como saltada; las de otros meses no salen", () => {
    const charges = monthCharges([row({ due_on: "2026-11-30" })], [rule], new Set(["r1|2026-12-20"]), "2026-12-01", TODAY);
    expect(charges).toMatchObject([{ recurringId: "r1", date: "2026-12-20", status: "skipped", overdue: false }]);
  });
});

describe("días de este mes que ya pasaron", () => {
  it("mensual, dos veces al mes, semanal, cada dos semanas y anual", () => {
    expect(pastThisMonth("monthly", 3, TODAY)).toEqual(["2026-12-03"]);
    expect(pastThisMonth("monthly", 15, TODAY)).toEqual([]);
    expect(pastThisMonth("semimonthly", 1, TODAY, 20)).toEqual(["2026-12-01"]);
    // 2026-12-15 es martes
    expect(pastThisMonth("weekly", 1, TODAY)).toEqual(["2026-12-07", "2026-12-14"]);
    expect(pastThisMonth("biweekly", 1, TODAY)).toEqual(["2026-12-07"]);
    expect(pastThisMonth("yearly", 3, TODAY, undefined, 12)).toEqual(["2026-12-03"]);
    expect(pastThisMonth("yearly", 3, TODAY, undefined, 11)).toEqual([]);
  });

  it("si cuentan y es trimestral, el siguiente es tres meses después", () => {
    expect(nextAfterPast("quarterly", "2026-12-03", "2027-01-03")).toBe("2027-03-03");
    expect(nextAfterPast("monthly", "2026-12-03", "2027-01-03")).toBe("2027-01-03");
  });
});

describe("previsión y próximos pagos", () => {
  it("lo pendiente resta sin contar dos veces lo que el plan ya reservaba", () => {
    const funds = [{ kind: "fixed", planned: 60000, spent: 0, pending: 50000 }, { kind: "variable", planned: 10000, spent: 8000, pending: 5000 }, { kind: "savings", planned: 20000, spent: 0, pending: 1000 }];
    const o = monthOutlook(200000, 8000, funds, { fixed: 300, other: 700 });
    expect(o.spent).toBe(8000);
    expect(o.pendingFixed).toBe(60300);
    expect(o.pendingVariable).toBe(6700);
    expect(o.projectedLeftover).toBe(200000 - 8000 - 60300 - 6700);
  });

  it("los cargos guardados pendientes salen en próximos pagos y sus fechas no se repiten", () => {
    const list = upcomingCharges([{ ...rule, spaceId: "s" }], [], TODAY, 30, new Set(["r1|2026-12-20"]), [{ date: "2026-12-18", label: "Entradas", cents: 100, spaceId: "s", kind: "previsto", id: "p" }]);
    expect(list.map((c) => `${c.date} ${c.label}`)).toEqual(["2026-12-18 Entradas"]);
  });
});
