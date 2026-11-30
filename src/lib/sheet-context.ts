/** La hoja de «Nuevo gasto» guarda las cuentas en memoria y en el dispositivo: al borrar o archivar una hay que releerlas. */
export const SHEET_CONTEXT_STALE = "fifti:sheet-context-stale";

export function sheetContextChanged() {
  window.dispatchEvent(new Event(SHEET_CONTEXT_STALE));
}

/** Versión de esos datos que fija el servidor al cambiarlos (ver `markSheetStale`). */
export const SHEET_VERSION_COOKIE = "fifti_sheet";
export const sheetVersion = () => (typeof document === "undefined" ? "" : document.cookie.match(new RegExp(`(?:^|; )${SHEET_VERSION_COOKIE}=([^;]*)`))?.[1] ?? "");
