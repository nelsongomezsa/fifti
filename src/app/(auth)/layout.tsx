import Link from "next/link";
import { Logo } from "@/components/brand/Logo";
import { getTx } from "@/i18n/tx";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const x = await getTx();
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-8 px-4 pb-10 pt-[calc(2.5rem+env(safe-area-inset-top))]">
      <Link href="/" aria-label={x("Fifti, inicio")}>
        <Logo height={34} />
      </Link>
      {children}
    </main>
  );
}
