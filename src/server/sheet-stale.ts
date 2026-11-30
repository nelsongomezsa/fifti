import "server-only";
import { cookies } from "next/headers";
import { SHEET_VERSION_COOKIE } from "@/lib/sheet-context";

/**
 * Lo que enseña la hoja de «Nuevo gasto» ha cambiado (reglas, categorías, cuentas, miembros o espacios):
 * se apunta una versión nueva y el botón «+» vuelve a leerlo antes de abrirla. Solo lleva una marca de tiempo.
 */
export async function markSheetStale(): Promise<void> {
  (await cookies()).set(SHEET_VERSION_COOKIE, Date.now().toString(36), { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365, secure: process.env.NODE_ENV === "production" });
}
