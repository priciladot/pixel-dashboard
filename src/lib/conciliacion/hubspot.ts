/**
 * Foto anual de negocios de HubSpot para la conciliación (migración 050).
 *
 * Trae TODOS los negocios con fecha de cierre en el año (cualquier etapa,
 * para que un Ganado que después pasó a Perdido deje de contar) y reemplaza
 * la foto de `conciliacion_hubspot`. Solo lectura de HubSpot; no toca
 * hubspot_deals, KPIs ni periodos.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { buscarDeals } from "@/lib/ingesta/hubspot";

export async function sincronizarHubspotConciliacion(db: SupabaseClient, anio: number) {
  // Rango con holgura: la fecha comercial se calcula después en hora de CDMX.
  const deals = await buscarDeals(`${anio - 1}-12-31`, `${anio + 1}-01-01`);
  const filas = deals.map((d) => ({
    hubspot_id: d.hubspot_id,
    nombre: d.nombre,
    monto_sin_iva: d.monto == null || d.monto === "" ? null : Number(d.monto),
    etapa: d.etapa,
    pipeline: d.pipeline,
    cerrado_ganado: d.cerrado_ganado,
    fecha_cierre: d.fecha_cierre,
    anio,
    actualizado_en: new Date().toISOString(),
  }));

  const { error: errDel } = await db.from("conciliacion_hubspot").delete().eq("anio", anio);
  if (errDel) throw new Error(`conciliacion_hubspot: ${errDel.message}`);
  for (let i = 0; i < filas.length; i += 500) {
    const { error } = await db.from("conciliacion_hubspot").upsert(filas.slice(i, i + 500), { onConflict: "hubspot_id" });
    if (error) throw new Error(`conciliacion_hubspot: ${error.message}`);
  }
  return {
    anio,
    negocios: filas.length,
    ganados: filas.filter((f) => f.cerrado_ganado).length,
  };
}
