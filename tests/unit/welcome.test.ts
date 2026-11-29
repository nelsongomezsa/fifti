import { describe, expect, it } from "vitest";
import { monthlyEquivalent, suggestedSplit } from "@/lib/welcome";

const funds = [
  { id: "fijos", suggested: 50, fixed: true }, { id: "dia", suggested: 20, fixed: false },
  { id: "ocio", suggested: 10, fixed: false }, { id: "ahorro", suggested: 20, fixed: false }, { id: "otro", suggested: null, fixed: false },
];

describe("bienvenida rellena con lo ya apuntado", () => {
  it("pasa cada gasto fijo a su equivalente al mes", () => {
    expect(monthlyEquivalent([{ amountCents: 65000, frequency: "monthly" }, { amountCents: 1200, frequency: "yearly" }, { amountCents: 1000, frequency: "biweekly" }])).toBe(65000 + 100 + 2167);
  });
  it("sin gastos fijos, o si caben, se queda la propuesta de partida", () => {
    expect(suggestedSplit(funds, 0, 200000)).toEqual({ fijos: "50", dia: "20", ocio: "10", ahorro: "20", otro: "" });
    expect(suggestedSplit(funds, 90000, 200000).fijos).toBe("50");
  });
  it("si los fijos piden más, «Fijos» los cubre y el resto se ajusta sin pasar de 100", () => {
    const s = suggestedSplit(funds, 130000, 200000);
    expect(s).toEqual({ fijos: "65", dia: "14", ocio: "7", ahorro: "14", otro: "" });
    expect(suggestedSplit(funds, 500000, 200000)).toMatchObject({ fijos: "100", dia: "0" });
  });
});
