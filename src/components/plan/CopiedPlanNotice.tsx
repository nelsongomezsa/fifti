import { getTx } from "@/i18n/tx";

/** Aviso discreto del mes nuevo: de dónde viene el reparto y cómo cambiarlo. */
export async function CopiedPlanNotice({ month, from, children }: { month: string; from: string; children?: React.ReactNode }) {
  const x = await getTx();
  const name = (m: string) => new Date(`${m}T00:00:00Z`).toLocaleDateString(x.locale, { month: "long", timeZone: "UTC" });
  return (
    <div role="note" aria-label={x("Plan copiado")} className="flex flex-wrap items-center gap-x-3 px-1 text-sm text-ink-3">
      <span>{x("Plan de {mes} copiado de {origen}").replace("{mes}", name(month)).replace("{origen}", name(from))}</span>
      {children}
    </div>
  );
}
