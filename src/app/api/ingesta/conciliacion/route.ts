import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * POST /api/ingesta/conciliacion   (multipart/form-data, solo admin)
 *   archivo: .json con el «paquete de conciliación»:
 *   {
 *     "tipo": "paquete_conciliacion",
 *     "corte": "YYYY-MM-DD",
 *     "odoo": [{ pedido, estado, fecha_pedido, monto_sin_iva, viaticos_sin_iva,
 *                facturado_con_iva, hubspot_deal_id, cliente }],   // opcional
 *     "ajustes": [{ hubspot_id, tipo, monto_sin_iva, estado, motivo,
 *                   validado_por, fecha_validacion }],             // opcional
 *     "parametros": { meta_anual_con_iva, forecast_*_sin_iva,
 *                     meses_conciliados, notas }                     // opcional
 *   }
 *
 * `odoo` sustituye la foto completa de pedidos (es una foto, no un
 * acumulado). `ajustes` se insertan o actualizan por (hubspot_id, tipo).
 * Nada de esto modifica HubSpot, Monday ni Odoo.
 */

const ESTADOS_ODOO = new Set(["draft", "sent", "sale", "done", "cancel"]);
const TIPOS_AJUSTE = new Set(["monto_validado", "exclusion", "viaticos_adicionales", "revision"]);
const ESTADOS_AJUSTE = new Set(["validado", "pendiente", "descartado"]);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const n = (v: unknown) => (v == null || v === "" ? null : Number(v));

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user.id).single();
  if (perfil?.rol !== "admin") return NextResponse.json({ error: "Solo el administrador puede cargar la conciliación" }, { status: 403 });

  const form = await req.formData();
  const archivo = form.get("archivo") as File | null;
  if (!archivo) return NextResponse.json({ error: "Falta el archivo" }, { status: 400 });

  let paquete: any;
  try {
    paquete = JSON.parse(await archivo.text());
  } catch {
    return NextResponse.json({ error: "El archivo no es un JSON válido" }, { status: 400 });
  }
  if (paquete?.tipo !== "paquete_conciliacion" || !FECHA.test(String(paquete.corte ?? ""))) {
    return NextResponse.json({ error: "El archivo no es un paquete de conciliación (falta tipo o corte)" }, { status: 400 });
  }
  const corte: string = paquete.corte;
  const errores: string[] = [];

  // ---------- Validación ----------
  const odoo = Array.isArray(paquete.odoo) ? paquete.odoo : null;
  const filasOdoo = (odoo ?? []).map((o: any, i: number) => {
    if (!o?.pedido || !ESTADOS_ODOO.has(o.estado)) errores.push(`odoo[${i}]: pedido o estado inválido`);
    if (o?.fecha_pedido && !FECHA.test(o.fecha_pedido)) errores.push(`odoo[${i}]: fecha_pedido debe ser YYYY-MM-DD`);
    return {
      pedido: String(o.pedido),
      estado: String(o.estado),
      fecha_pedido: o.fecha_pedido ?? null,
      monto_sin_iva: n(o.monto_sin_iva) ?? 0,
      viaticos_sin_iva: n(o.viaticos_sin_iva) ?? 0,
      facturado_con_iva: n(o.facturado_con_iva),
      hubspot_deal_id: o.hubspot_deal_id ? String(o.hubspot_deal_id).trim() : null,
      cliente: o.cliente ?? null,
      corte,
    };
  });
  const pedidosUnicos = new Set(filasOdoo.map((o: { pedido: string }) => o.pedido));
  if (pedidosUnicos.size !== filasOdoo.length) errores.push("odoo: hay pedidos repetidos en el paquete");

  const ajustes = Array.isArray(paquete.ajustes) ? paquete.ajustes : [];
  const filasAjustes = ajustes.map((a: any, i: number) => {
    if (!a?.hubspot_id || !TIPOS_AJUSTE.has(a.tipo) || !ESTADOS_AJUSTE.has(a.estado) || !a.motivo) {
      errores.push(`ajustes[${i}]: hubspot_id, tipo, estado y motivo son obligatorios`);
    }
    if (a?.tipo === "monto_validado" && n(a.monto_sin_iva) == null) errores.push(`ajustes[${i}]: monto_validado requiere monto_sin_iva`);
    return {
      hubspot_id: String(a.hubspot_id),
      tipo: a.tipo,
      monto_sin_iva: n(a.monto_sin_iva),
      estado: a.estado,
      motivo: String(a.motivo),
      validado_por: a.validado_por ?? null,
      fecha_validacion: a.fecha_validacion ?? null,
    };
  });

  const par = paquete.parametros;
  if (par && !(Number(par.meta_anual_con_iva) > 0)) errores.push("parametros: meta_anual_con_iva es obligatoria");

  if (errores.length) return NextResponse.json({ error: "El paquete tiene errores; no se cargó nada.", detalle: errores.slice(0, 30) }, { status: 400 });

  // ---------- Carga ----------
  const db = createAdminClient();
  const resumen: Record<string, unknown> = { corte };

  if (odoo) {
    const { error: errDel } = await db.from("odoo_pedidos").delete().neq("pedido", "");
    if (errDel) return NextResponse.json({ error: `odoo_pedidos: ${errDel.message}` }, { status: 500 });
    for (let i = 0; i < filasOdoo.length; i += 500) {
      const { error } = await db.from("odoo_pedidos").insert(filasOdoo.slice(i, i + 500));
      if (error) return NextResponse.json({ error: `odoo_pedidos: ${error.message}`, cargados: i }, { status: 500 });
    }
    resumen.pedidosOdoo = filasOdoo.length;
    resumen.pedidosConNegocioHubspot = filasOdoo.filter((o: { hubspot_deal_id: string | null }) => o.hubspot_deal_id).length;
  }

  if (filasAjustes.length) {
    const { error } = await db.from("conciliacion_ajustes").upsert(filasAjustes, { onConflict: "hubspot_id,tipo" });
    if (error) return NextResponse.json({ error: `conciliacion_ajustes: ${error.message}` }, { status: 500 });
    resumen.ajustes = filasAjustes.length;
  }

  if (par) {
    const { error } = await db.from("conciliacion_parametros").upsert({
      corte,
      meta_anual_con_iva: Number(par.meta_anual_con_iva),
      forecast_conservador_sin_iva: n(par.forecast_conservador_sin_iva),
      forecast_base_sin_iva: n(par.forecast_base_sin_iva),
      forecast_optimista_sin_iva: n(par.forecast_optimista_sin_iva),
      meses_conciliados: Array.isArray(par.meses_conciliados) ? par.meses_conciliados.map(Number) : [],
      notas: par.notas ?? null,
    }, { onConflict: "corte" });
    if (error) return NextResponse.json({ error: `conciliacion_parametros: ${error.message}` }, { status: 500 });
    resumen.parametros = "actualizados";
  }

  return NextResponse.json({ ok: true, ...resumen });
}
