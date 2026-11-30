import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import en from "../../messages/en-ui.json";
import { usersForExpense } from "@/lib/fixed-advance";
import { formatMoney } from "@/lib/money";
import { shoppingCategory } from "@/lib/shopping-category";

const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

describe("arreglos de la revisión", () => {
  it("los negativos llevan el signo «−» y el cero no lleva signo", () => {
    expect(formatMoney(-1217).replace(/\s/g, " ")).toBe("−12,17 €");
    expect(formatMoney(-5, "EUR", "en-GB")).toBe("−€0.05");
    expect(formatMoney(-0)).not.toContain("−");
  });

  it("el aviso propio de un gasto fijo manda sobre el de cada persona", () => {
    const prefs = [{ userId: "ana", advance: 1 }, { userId: "leo", advance: 3 }];
    expect(usersForExpense(null, prefs, ["ana", "leo"], 3)).toEqual(["leo"]);
    expect(usersForExpense(7, prefs, ["ana", "leo"], 7)).toEqual(["ana", "leo"]);
    expect(usersForExpense(7, prefs, ["ana", "leo"], 1)).toEqual([]);
    expect(usersForExpense(0, prefs, ["ana", "leo"], 1)).toEqual([]);
  });

  it("«Terminar compra» usa «Súper» y, si falta, la más parecida", () => {
    const cats = [{ system_key: "cat.food", name: "Comida" }, { system_key: "cat.groceries", name: "Súper" }];
    expect(shoppingCategory(cats)?.name).toBe("Súper");
    expect(shoppingCategory(cats.slice(0, 1))?.name).toBe("Comida");
    expect(shoppingCategory([{ system_key: null }])).toBeNull();
  });

  it("ningún título de pestaña queda fijo en un idioma, y todos tienen traducción", () => {
    const dict = en as Record<string, string>;
    const fixed: string[] = [], missing: string[] = [];
    for (const f of walk("src/app").filter((p) => p.endsWith(".tsx") && !p.endsWith(path.join("app", "layout.tsx")))) {
      const code = fs.readFileSync(f, "utf8");
      if (/export const metadata\b/.test(code)) fixed.push(f);
      for (const m of code.matchAll(/title: \(await getTx\(\)\)\("([^"]+)"\)/g)) if (!(m[1]! in dict)) missing.push(`${f}: ${m[1]}`);
    }
    expect(fixed).toEqual([]);
    expect(missing).toEqual([]);
  });

  it("ninguna etiqueta accesible queda fija en español", () => {
    const fixed = walk("src").filter((p) => p.endsWith(".tsx")).flatMap((f) =>
      [...fs.readFileSync(f, "utf8").matchAll(/aria-label=(?:"([^"]*)"|\{`([^`$]*)\$)/g)]
        .map((m) => m[1] ?? m[2] ?? "").filter((t) => /[a-záéíóúñ]{3}/i.test(t) && t !== "fifti").map((t) => `${f}: ${t}`));
    expect(fixed).toEqual([]);
  });
});
