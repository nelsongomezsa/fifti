/** Categoría con la que se apunta «Terminar compra»: «Súper» y, si el espacio no la tiene, la más parecida. */
export function shoppingCategory<T extends { system_key: string | null }>(categories: readonly T[]): T | null {
  for (const key of ["cat.groceries", "cat.purchase", "cat.food"]) {
    const found = categories.find((c) => c.system_key === key);
    if (found) return found;
  }
  return null;
}
