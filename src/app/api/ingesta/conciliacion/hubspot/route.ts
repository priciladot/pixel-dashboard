import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sincronizarHubspotConciliacion } from "@/lib/conciliacion/hubspot";
import { fechaHoyCDMX } from "@/lib/fecha";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * POST /api/ingesta/conciliacion/hubspot   (solo admin)
 * body opcional: { anio?: number }  (por omisión, el año en curso)
 *
 * Reemplaza la foto anual de negocios de HubSpot que usa la conciliación.
 * Solo lee HubSpot. El cron diario hace lo mismo después de la
 * sincronización normal.
 */
export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user.id).single();
  if (perfil?.rol !== "admin") return NextResponse.json({ error: "Solo el administrador puede actualizar la conciliación" }, { status: 403 });

  const cuerpo = await req.json().catch(() => ({}));
  const anio = Number(cuerpo?.anio) || fechaHoyCDMX().anio;
  try {
    const r = await sincronizarHubspotConciliacion(createAdminClient(), anio);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Error al sincronizar" }, { status: 500 });
  }
}
