/**
 * Carga de la conciliación comercial desde Supabase → motor.ts.
 *
 * Lee las mismas tablas que ya sincroniza el dashboard (hubspot_deals por
 * cron de HubSpot, monday_cierres por cron de Monday) más las dos que se
 * cargan desde /ingesta con el paquete de conciliación (odoo_pedidos y
 * conciliacion_ajustes) y el corte vigente de conciliacion_parametros.
 *
 * Odoo no tiene conexión automática con el dashboard: su foto se actualiza
 * con el paquete exportado desde Odoo (scripts/exportar-paquete-odoo.js).
 * La página siempre muestra la fecha de esa foto.
 */
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { fechaCalendarioCDMX } from "@/lib/fecha";
import { conciliar, type Ajuste, type DealHubspot, type FilaMonday, type Parametros, type PedidoOdoo, type ResultadoConciliacion } from "./motor";

/** Pipeline comercial (Pixel Factory). Configurable por si cambia en HubSpot. */
export const PIPELINE_COMERCIAL = process.env.CONCILIACION_PIPELINE_ID ?? "18013273";

async function todas<T>(db: SupabaseClient, tabla: string, columnas: string, filtro?: (q: any) => any): Promise<T[]> {
  const filas: T[] = [];
  const paso = 1000;
  for (let desde = 0; ; desde += paso) {
    let q = db.from(tabla).select(columnas).range(desde, desde + paso - 1);
    if (filtro) q = filtro(q);
    const { data, error } = await q;
    if (error) throw new Error(`${tabla}: ${error.message}`);
    filas.push(...((data ?? []) as T[]));
    if (!data || data.length < paso) break;
  }
  return filas;
}

export interface Conciliacion {
  resultado: ResultadoConciliacion;
  fotoOdoo: string | null;
  pedidosOdoo: number;
  ajustes: Ajuste[];
  fuenteHubspot: "foto_anual" | "hubspot_deals";
  fotoHubspot: string | null;
}

/** null cuando todavía no se ha cargado un corte (migración 049 sin datos). */
export const cargarConciliacion = cache(async (): Promise<Conciliacion | null> => {
  const db = await createClient();

  const { data: param, error: errParam } = await db
    .from("conciliacion_parametros")
    .select("*")
    .order("corte", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (errParam || !param) return null;

  const p: Parametros = {
    corte: param.corte,
    meta_anual_con_iva: Number(param.meta_anual_con_iva),
    forecast_conservador_sin_iva: param.forecast_conservador_sin_iva == null ? null : Number(param.forecast_conservador_sin_iva),
    forecast_base_sin_iva: param.forecast_base_sin_iva == null ? null : Number(param.forecast_base_sin_iva),
    forecast_optimista_sin_iva: param.forecast_optimista_sin_iva == null ? null : Number(param.forecast_optimista_sin_iva),
    meses_conciliados: (param.meses_conciliados ?? []) as number[],
  };
  const anio = Number(p.corte.slice(0, 4));

  // HubSpot: foto anual completa (migración 050) si ya existe; si no, lo
  // que haya en hubspot_deals (solo cubre las ventanas de KPI sincronizadas).
  type FilaDeal = { hubspot_id: string; nombre: string | null; monto_sin_iva: number | null; fecha_cierre: string | null };
  const filtroDeals = (q: any) => q.eq("cerrado_ganado", true).eq("pipeline", PIPELINE_COMERCIAL)
    .gte("fecha_cierre", `${anio - 1}-12-31T00:00:00Z`).lte("fecha_cierre", `${anio + 1}-01-01T06:00:00Z`);
  let fuenteHubspot: "foto_anual" | "hubspot_deals" = "foto_anual";
  let fotoHubspot: string | null = null;
  const dealsFoto = await todas<FilaDeal & { actualizado_en: string }>(
    db, "conciliacion_hubspot", "hubspot_id, nombre, monto_sin_iva, fecha_cierre, actualizado_en", filtroDeals,
  ).catch(() => null);
  let dealsRaw: FilaDeal[];
  if (dealsFoto && dealsFoto.length > 0) {
    dealsRaw = dealsFoto;
    fotoHubspot = dealsFoto.reduce<string | null>((max, d) => (!max || d.actualizado_en > max ? d.actualizado_en : max), null);
  } else {
    fuenteHubspot = "hubspot_deals";
    dealsRaw = await todas<FilaDeal>(db, "hubspot_deals", "hubspot_id, nombre, monto_sin_iva, fecha_cierre", filtroDeals);
  }

  // El corte efectivo es la fecha (CDMX) de la última foto de HubSpot del mismo año:
  // así el tablero muestra una sola fecha y no puede decir "hasta el 20" con datos
  // actualizados el 19. Sin foto, o si es de otro año, se usa el corte de la tabla de parámetros.
  if (fotoHubspot) {
    const corteFoto = fechaCalendarioCDMX(fotoHubspot);
    if (corteFoto.slice(0, 4) === p.corte.slice(0, 4)) p.corte = corteFoto;
  }

  const [mondayRaw, odooRaw, ajustesRaw, historico] = await Promise.all([
    todas<{ hubspot_id: string | null; monto_atribuido: number | null; viaticos: number | null; fecha_cierre: string | null }>(
      db, "monday_cierres", "hubspot_id, monto_atribuido, viaticos, fecha_cierre",
    ),
    todas<PedidoOdoo & { corte: string }>(
      db, "odoo_pedidos", "pedido, estado, fecha_pedido, monto_sin_iva, viaticos_sin_iva, facturado_con_iva, hubspot_deal_id, corte",
    ),
    todas<Ajuste>(db, "conciliacion_ajustes", "hubspot_id, tipo, monto_sin_iva, estado, motivo, validado_por, fecha_validacion"),
    todas<{ mes: number; meta_con_iva: number | null }>(db, "ventas_historico_mensual", "mes, meta_con_iva", (q) => q.eq("anio", anio)),
  ]);

  const deals: DealHubspot[] = dealsRaw.map((d) => ({
    hubspot_id: d.hubspot_id,
    nombre: d.nombre,
    monto_sin_iva: d.monto_sin_iva == null ? null : Number(d.monto_sin_iva),
    fecha_cierre: d.fecha_cierre ? fechaCalendarioCDMX(d.fecha_cierre) : null,
  }));
  const monday: FilaMonday[] = mondayRaw.map((m) => ({
    hubspot_id: m.hubspot_id,
    monto_atribuido: m.monto_atribuido == null ? null : Number(m.monto_atribuido),
    viaticos: m.viaticos == null ? null : Number(m.viaticos),
    fecha_cierre: m.fecha_cierre,
  }));
  const odoo: PedidoOdoo[] = odooRaw.map((o) => ({
    ...o,
    monto_sin_iva: Number(o.monto_sin_iva),
    viaticos_sin_iva: Number(o.viaticos_sin_iva),
    facturado_con_iva: o.facturado_con_iva == null ? null : Number(o.facturado_con_iva),
  }));
  const ajustes = ajustesRaw.map((a) => ({ ...a, monto_sin_iva: a.monto_sin_iva == null ? null : Number(a.monto_sin_iva) }));
  const metas = Array.from({ length: 12 }, (_, i) => {
    const h = historico.find((x) => x.mes === i + 1);
    return h?.meta_con_iva == null ? null : Number(h.meta_con_iva);
  });

  const resultado = conciliar({ deals, monday, odoo, ajustes, metasMensualesConIva: metas, parametros: p });
  const fotoOdoo = odooRaw.reduce<string | null>((max, o) => (!max || o.corte > max ? o.corte : max), null);
  if (!odoo.length) resultado.avisos.push("No hay pedidos de Odoo cargados: los viáticos y las alertas de cancelación no se pueden calcular.");
  if (fuenteHubspot === "hubspot_deals") {
    resultado.avisos.push("Falta la foto anual de HubSpot (Ingesta de datos → Actualizar HubSpot para la conciliación): hubspot_deals solo cubre las ventanas de KPI sincronizadas y las cifras del año salen incompletas.");
  }

  return { resultado, fotoOdoo, pedidosOdoo: odoo.length, ajustes, fuenteHubspot, fotoHubspot };
});
