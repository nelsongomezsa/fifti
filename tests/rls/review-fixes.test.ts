import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, createUser, rlsConfigured } from "./helpers";

type U = Awaited<ReturnType<typeof createUser>>;

describe.skipIf(!rlsConfigured)("porcentajes por defecto y aviso de cada gasto fijo", () => {
  let ana: U, eva: U;
  beforeAll(async () => { ana = await createUser("Ana"); eva = await createUser("Eva"); });
  afterAll(async () => { for (const u of [ana, eva]) await admin().auth.admin.deleteUser(u.id); });

  const ok = <T extends { data: unknown; error: { message: string } | null }>(r: T) => { expect(r.error?.message).toBeUndefined(); return r.data; };

  it("añadir o quitar a alguien reparte a partes iguales, aunque antes se hubiera ajustado a mano", async () => {
    const space = ok(await ana.client.rpc("create_space", { p_name: "PRUEBA", p_kind: "group" })) as string;
    const shares = async () => (await admin().from("space_members").select("default_share_bp").eq("space_id", space).order("joined_at")).data!.map((m) => m.default_share_bp);
    const leo = ok(await ana.client.rpc("add_virtual_member", { p_space: space, p_name: "Leo" })) as string;
    expect(await shares()).toEqual([5000, 5000]);
    const members = (await admin().from("space_members").select("id").eq("space_id", space).order("joined_at")).data!;
    ok(await ana.client.rpc("set_default_shares", { p_space: space, p_shares: [{ member_id: members[0]!.id, bp: 8000 }, { member_id: leo, bp: 2000 }] }));
    ok(await ana.client.rpc("add_virtual_member", { p_space: space, p_name: "Marta" }));
    expect(await shares()).toEqual([3334, 3333, 3333]);
    // escribirlo a mano, saltándose la suma, ya no se puede
    expect((await ana.client.from("space_members").update({ default_share_bp: 10000 }).eq("id", leo)).error).not.toBeNull();
    ok(await admin().from("space_members").delete().eq("id", leo));
    expect(await shares()).toEqual([5000, 5000]);
    // y borrar el espacio entero sigue funcionando
    ok(await admin().from("spaces").delete().eq("id", space));
  });

  it("el aviso de un gasto fijo solo lo cambia quien está en el espacio, con antelaciones válidas", async () => {
    const space = (await ana.client.from("spaces").select("id").eq("kind", "personal").single()).data!.id as string;
    const id = ok(await ana.client.rpc("save_recurring", { p: { space_id: space, description: "Seguro", amount_cents: 500, frequency: "monthly", day: 1, next_run: "2027-01-01", paid_from: "member" } })) as string;
    const days = async () => (await admin().from("recurring_expenses").select("remind_days").eq("id", id).single()).data!.remind_days;
    expect(await days()).toBeNull();
    ok(await ana.client.rpc("set_recurring_reminder", { p_id: id, p_days: 7 }));
    expect(await days()).toBe(7);
    expect((await ana.client.rpc("set_recurring_reminder", { p_id: id, p_days: 5 })).error).not.toBeNull();
    expect((await eva.client.rpc("set_recurring_reminder", { p_id: id, p_days: 0 })).error).not.toBeNull();
    expect(await days()).toBe(7);
  });
});
