import { describe, expect, it } from "vitest";
import { halfOf, loanProgress } from "@/lib/loans";

describe("progreso de un préstamo", () => {
  it("lo devuelto y su porcentaje, sin llegar al 100 hasta que no falta nada", () => {
    expect(loanProgress(328600, 278600)).toEqual({ paidCents: 50000, percent: 15 });
    expect(loanProgress(10000, 1)).toEqual({ paidCents: 9999, percent: 99 });
    expect(loanProgress(10000, 0)).toEqual({ paidCents: 10000, percent: 100 });
    expect(loanProgress(10000, 10000)).toEqual({ paidCents: 0, percent: 0 });
  });

  it("la mitad de lo que falta son céntimos enteros y nunca cero", () => {
    expect(halfOf(278600)).toBe(139300);
    expect(halfOf(101)).toBe(51);
    expect(halfOf(1)).toBe(1);
  });
});
