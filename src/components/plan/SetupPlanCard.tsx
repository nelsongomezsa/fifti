import Link from "next/link";
import { getTx } from "@/i18n/tx";

/**
 * Tarjeta de primera vez: mientras no haya plan no se enseñan porcentajes ni avisos en rojo.
 * «Empezar» lleva a `href`, o es el control que se pase en `children` (en un grupo abre «Cambiar reparto»).
 */
export async function SetupPlanCard({ href = "/bienvenida", children }: { href?: string; children?: React.ReactNode }) {
  const x = await getTx();
  return (
    <section data-no-stale aria-labelledby="setup-plan"className="rounded-card border border-border bg-surface p-5">
      <h2 id="setup-plan" className="text-lg font-bold">{x("Configura tu plan")}</h2>
      <p className="mt-1 text-sm text-ink-2">{x("Dinos cuánto ingresas este mes y te sugerimos cómo repartirlo. Podrás cambiarlo cuando quieras.")}</p>
      {children ?? <Link href={href} className="mt-4 inline-flex min-h-12 items-center rounded-full bg-accent px-6 font-semibold text-on-accent">{x("Empezar")}</Link>}
    </section>
  );
}
