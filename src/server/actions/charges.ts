"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getTx } from "@/i18n/tx";
import { MAX_AMOUNT_CENTS, parseToCents } from "@/lib/money";
import { RULES } from "@/lib/security/rate-limit";
import { allow } from "@/lib/security/user-limit";
import { createClient } from "@/lib/supabase/server";
import { warmMovement } from "@/server/currency-warm";
import { receiptsOf, removeUnusedReceipts } from "@/server/receipts";
import { rpcMessage } from "@/server/rpc-error";
import type { FormState } from "./auth";

export type ChargeResult = { ok: boolean; error?: string };

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Un cargo guardado (`id`) o una fecha de un gasto fijo que aún no tiene fila. */
const target = { id: z.uuid().optional(), recurringId: z.uuid().optional(), date: day.optional() };
const hasTarget = (v: { id?: string; recurringId?: string; date?: string }) => !!v.id || (!!v.recurringId && !!v.date);

const paySchema = z.object({ ...target, amountCents: z.number().int().min(1).max(MAX_AMOUNT_CENTS), paidOn: day }).strict().refine(hasTarget);
const skipSchema = z.object({ ...target, skip: z.boolean() }).strict().refine(hasTarget);
const idSchema = z.object({ id: z.uuid() }).strict();

async function session() {
  const x = await getTx();
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { x, error: x("Sesión caducada.") } as const;
  if (!(await allow(RULES.planWrites, data.user.id))) return { x, error: x("Demasiados intentos. Espera un rato.") } as const;
  return { x, supabase, user: data.user } as const;
}

/** «Pagado»: apunta el gasto real con el importe y la fecha elegidos. Repetirlo no lo duplica. */
export async function payCharge(input: unknown): Promise<ChargeResult> {
  const p = paySchema.safeParse(input);
  if (!p.success) return { ok: false, error: (await getTx())("Datos no válidos") };
  const s = await session();
  if ("error" in s) return { ok: false, error: s.error };
  const v = p.data;
  const { data: row } = v.id
    ? await s.supabase.from("planned_charges").select("space_id, account_id").eq("id", v.id).maybeSingle()
    : await s.supabase.from("recurring_expenses").select("space_id, account_id").eq("id", v.recurringId!).maybeSingle();
  if (row) await warmMovement(s.supabase, { spaceId: row.space_id, userId: s.user.id, day: v.paidOn, accountId: row.account_id });
  const { error } = await s.supabase.rpc("pay_charge", {
    p_charge: v.id ?? null, p_recurring: v.recurringId ?? null, p_date: v.date ?? null, p_amount: v.amountCents, p_paid_on: v.paidOn,
  });
  if (error) return { ok: false, error: s.x(rpcMessage(error)) };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** «Pendiente»: borra el gasto que se apuntó al marcarlo (y su foto, si tenía). */
export async function unpayCharge(input: unknown): Promise<ChargeResult> {
  const p = idSchema.safeParse(input);
  if (!p.success) return { ok: false, error: (await getTx())("Datos no válidos") };
  const s = await session();
  if ("error" in s) return { ok: false, error: s.error };
  const { data: row } = await s.supabase.from("planned_charges").select("expense_id").eq("id", p.data.id).maybeSingle();
  const receipts = row?.expense_id ? await receiptsOf(row.expense_id) : null;
  const { error } = await s.supabase.rpc("unpay_charge", { p_charge: p.data.id });
  if (error) return { ok: false, error: s.x(rpcMessage(error)) };
  if (receipts) await removeUnusedReceipts(receipts);
  revalidatePath("/", "layout");
  return { ok: true };
}

/** «Saltado» (o volver a activarlo): solo ese cargo. */
export async function skipCharge(input: unknown): Promise<ChargeResult> {
  const p = skipSchema.safeParse(input);
  if (!p.success) return { ok: false, error: (await getTx())("Datos no válidos") };
  const s = await session();
  if ("error" in s) return { ok: false, error: s.error };
  const v = p.data;
  const { error } = await s.supabase.rpc("set_charge_skip", { p_charge: v.id ?? null, p_recurring: v.recurringId ?? null, p_date: v.date ?? null, p_skip: v.skip });
  if (error) return { ok: false, error: s.x(rpcMessage(error)) };
  revalidatePath("/", "layout");
  return { ok: true };
}

const plannedSchema = z
  .object({
    spaceId: z.uuid(), id: z.uuid().optional(), description: z.string().trim().min(1).max(120),
    amountCents: z.number().int().min(1).max(MAX_AMOUNT_CENTS), dueOn: day, categoryId: z.uuid().nullable(), accountId: z.uuid().nullable(),
  })
  .strict();

/** Gasto previsto puntual: nuevo o editado. No apunta ningún gasto. */
export async function savePlanned(_prev: FormState, fd: FormData): Promise<FormState> {
  const field = (k: string) => { const v = fd.get(k); return typeof v === "string" ? v : ""; };
  const p = plannedSchema.safeParse({
    spaceId: field("spaceId"), id: field("id") || undefined, description: field("description"), amountCents: parseToCents(field("amount")) ?? 0,
    dueOn: field("dueOn"), categoryId: field("categoryId") || null, accountId: field("accountId") || null,
  });
  const x = await getTx();
  if (!p.success) return { error: x("Datos no válidos") };
  const s = await session();
  if ("error" in s) return { error: s.error };
  const v = p.data;
  const { error } = await s.supabase.rpc("save_planned", {
    p: { id: v.id ?? null, space_id: v.spaceId, description: v.description, amount_cents: v.amountCents, due_on: v.dueOn, category_id: v.categoryId, account_id: v.accountId },
  });
  if (error) return { error: x(rpcMessage(error)) };
  revalidatePath("/", "layout");
  return { ok: true, message: x("Gasto previsto guardado.") };
}
