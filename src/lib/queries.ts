import { createClient } from "./supabase/server";
import { etapaInfo, nombreEtapa, ETAPAS_PIPELINE } from "./pipeline-etapas";
import { dinero, pct } from "./format";
import { hoyCDMX, fechaHoyCDMX, inicioDiaCDMX, fechaCalendarioCDMX } from "./fecha";
import { cargarConciliacion } from "./conciliacion/datos";
import type {
  Accion, Benchmark, ContextoMercado, Evaluacion, FilaBrecha,
  KpiVendedor, Perfil, Periodo, ResumenArea, Semaforo, Ventana,
} from "./types";

/**
 * Capa de lectura. Todas las consultas usan el cliente con la sesión del
 * usuario, así que el RLS recorta las filas: si un vendedor pide el KPI de
 * otro, Postgres devuelve cero filas. La UI nunca es la que decide.
 */

export async function periodos(): Promise<Periodo[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("periodos")
    .select("*")
    .order("anio", { ascending: false })
    .order("mes", { ascending: false });
  return (data as Periodo[]) ?? [];
}

/**
 * El periodo cuyo rango calendario contiene HOY -- no "el primero de la
 * lista". periodos() ordena por anio/mes DESCENDENTE (para que el
 * selector muestre lo más reciente arriba), así que lista[0] es el mes
 * MÁS FUTURO configurado, no el actual: si ya existen periodos
 * pre-creados hasta diciembre, cualquier pantalla que caía a lista[0] sin
 * ?periodo en la URL terminaba viendo/sincronizando diciembre por
 * default en pleno septiembre.
 */
export function periodoActivoDe(lista: Periodo[]): Periodo | undefined {
  const hoy = hoyCDMX();
  return lista.find((p) => hoy >= p.cal_inicio && hoy <= p.cal_fin)
    ?? lista.find((p) => hoy >= p.kpi_inicio && hoy <= p.kpi_fin);
}

export async function periodoVigente(): Promise<Periodo | null> {
  const lista = await periodos();
  return periodoActivoDe(lista) ?? lista[0] ?? null;
}

export async function vendedores(): Promise<Perfil[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("profiles")
    .select("*")
    .eq("activo", true)
    .order("nombre_corto");
  return (data as Perfil[]) ?? [];
}

export async function perfilPorId(id: string): Promise<Perfil | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("profiles").select("*").eq("id", id).maybeSingle();
  return (data as Perfil) ?? null;
}

export async function kpisDelPeriodo(
  periodoId: string,
  ventana: Ventana = "kpi_4_semanas",
): Promise<KpiVendedor[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("v_kpi_vendedor")
    .select("*")
    .eq("periodo_id", periodoId)
    .eq("ventana", ventana)
    .order("venta_total_iva", { ascending: false });
  return (data as KpiVendedor[]) ?? [];
}

export async function kpiDe(
  vendedorId: string,
  periodoId: string,
  ventana: Ventana = "kpi_4_semanas",
): Promise<KpiVendedor | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("v_kpi_vendedor")
    .select("*")
    .eq("vendedor_id", vendedorId)
    .eq("periodo_id", periodoId)
    .eq("ventana", ventana)
    .maybeSingle();
  return (data as KpiVendedor) ?? null;
}

/** Histórico completo de un vendedor, del mes más reciente al más antiguo. */
export async function historicoDe(
  vendedorId: string,
  ventana: Ventana = "kpi_4_semanas",
): Promise<KpiVendedor[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("v_kpi_vendedor")
    .select("*")
    .eq("vendedor_id", vendedorId)
    .eq("ventana", ventana)
    .order("anio", { ascending: false })
    .order("mes", { ascending: false });
  return (data as KpiVendedor[]) ?? [];
}

export async function resumenArea(periodoId: string): Promise<ResumenArea | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("v_resumen_area")
    .select("*")
    .eq("periodo_id", periodoId)
    .maybeSingle();
  return (data as ResumenArea) ?? null;
}

export async function benchmarks(): Promise<Record<string, Benchmark>> {
  const supabase = await createClient();
  const { data } = await supabase.from("benchmarks").select("*");
  const mapa: Record<string, Benchmark> = {};
  ((data as Benchmark[]) ?? []).forEach((b) => { mapa[b.indicador] = b; });
  return mapa;
}

export interface EvaluacionCompleta {
  evaluacion: Evaluacion;
  brecha: FilaBrecha[];
  acciones: Accion[];
}

export async function evaluacionDe(
  vendedorId: string,
  periodoId: string,
): Promise<EvaluacionCompleta | null> {
  const supabase = await createClient();
  const { data: ev } = await supabase
    .from("evaluaciones")
    .select("*")
    .eq("vendedor_id", vendedorId)
    .eq("periodo_id", periodoId)
    .maybeSingle();
  if (!ev) return null;

  const [{ data: brecha }, { data: acciones }] = await Promise.all([
    supabase.from("evaluacion_brecha").select("*").eq("evaluacion_id", ev.id).order("orden"),
    supabase.from("acciones").select("*").eq("evaluacion_id", ev.id).order("orden"),
  ]);

  return {
    evaluacion: ev as Evaluacion,
    brecha: (brecha as FilaBrecha[]) ?? [],
    acciones: (acciones as Accion[]) ?? [],
  };
}

export async function contextoMercado(periodoId: string): Promise<ContextoMercado[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("contexto_mercado")
    .select("*")
    .or(`periodo_id.eq.${periodoId},periodo_id.is.null`)
    .order("id");
  return (data as ContextoMercado[]) ?? [];
}

export interface DealPorRevisar {
  hubspot_id: string;
  nombre: string | null;
  owner_nombre_raw: string | null;
  vendedor_id: string | null;
  vendedor: string;
  monto_sin_iva: number | null;
  monto_con_iva: number | null;
  etapa: string | null;
  fecha_cierre: string | null;
  periodo_id: string | null;
  flags: string[];
  es_division: boolean;
  /** Empresa/correo/producto/canal -- capturados en Monday, casi siempre vacíos si el negocio marcado sigue abierto (Monday solo registra tratos GANADOS). */
  empresa: string | null;
  correo_cliente: string | null;
  productos: string | null;
  canal: string | null;
}

/**
 * Acumulativo a propósito -- NO se filtra por periodo_id: un negocio con
 * datos incompletos capturado en un mes anterior sigue pendiente de
 * corregir hoy, sin importar en qué mes se creó.
 */
export async function dealsPorRevisar(vendedorId?: string): Promise<DealPorRevisar[]> {
  const supabase = await createClient();
  // El servidor devuelve máximo 1,000 filas por consulta: se pagina para no
  // cortar la lista en silencio (hay más de 1,000 negocios marcados).
  const filasCrudas: unknown[] = [];
  for (let desde = 0; desde < 10000; desde += 1000) {
    let q = supabase.from("v_deals_por_revisar").select("*").order("hubspot_id", { ascending: true }).range(desde, desde + 999);
    if (vendedorId) q = q.eq("vendedor_id", vendedorId);
    const { data: pagina } = await q;
    filasCrudas.push(...((pagina as unknown[]) ?? []));
    if (!pagina || pagina.length < 1000) break;
  }
  const data = filasCrudas;
  // La marca "duplicado" solo significaba "este negocio salió en dos de las
  // consultas a HubSpot" (hubspot_id es llave primaria: no puede haber dos
  // filas iguales), no un duplicado real. Se ignora aquí aunque quede
  // guardada en negocios viejos que la sincronización aún no refresca.
  const filas = ((data as Array<Omit<DealPorRevisar, "empresa" | "correo_cliente" | "productos" | "canal">>) ?? [])
    .map((f) => {
      const conDueno = Boolean((f as { owner_hubspot_id?: string | null }).owner_hubspot_id);
      // "owner_vacio" guardado en un negocio que SÍ tiene dueño en HubSpot era
      // una marca equivocada (dueño inactivo): no es un error de captura.
      return { ...f, flags: (f.flags ?? []).filter((m) => m !== "duplicado" && m !== "owner_inactivo" && !(m === "owner_vacio" && conDueno)) };
    })
    .filter((f) => f.flags.length > 0);
  if (filas.length === 0) return [];

  type FilaMonday = { hubspot_id: string; empresa: string | null; correo_cliente: string | null; productos: string | null; como_llego: string | null };
  const idsFilas = filas.map((f) => f.hubspot_id);
  const [mondayRows, mapaCorreoContacto] = await Promise.all([
    // Lotes chicos: con más de mil ids el .in(...) no cabe en la URL de la consulta.
    porLotes(idsFilas, 150, async (lote) => {
      const { data: r } = await supabase.from("monday_cierres").select("hubspot_id, empresa, correo_cliente, productos, como_llego").in("hubspot_id", lote);
      return (r as FilaMonday[]) ?? [];
    }),
    correoDeContactoPorDeal(supabase, idsFilas),
  ]);
  const mapaMonday = new Map(mondayRows.map((m) => [m.hubspot_id, m]));

  return filas.map((f) => {
    const monday = mapaMonday.get(f.hubspot_id);
    return {
      ...f,
      empresa: monday?.empresa ?? null,
      correo_cliente: mapaCorreoContacto.get(f.hubspot_id) ?? monday?.correo_cliente ?? null,
      productos: monday?.productos ?? null,
      canal: monday?.como_llego ?? null,
    };
  });
}

export interface FilaIngesta {
  id: number;
  tipo: string;
  periodo_id: string | null;
  archivo_nombre: string | null;
  estatus: string;
  filas_leidas: number;
  filas_ok: number;
  filas_sanitizadas: number;
  filas_rechazadas: number;
  iniciado_en: string;
  terminado_en: string | null;
  error: string | null;
}

export async function ultimasIngestas(limite = 15): Promise<FilaIngesta[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("ingestas")
    .select("*")
    .order("iniciado_en", { ascending: false })
    .limit(limite);
  return (data as FilaIngesta[]) ?? [];
}

/* ------------------------------------------------------------------ */
/* Analítica extendida: tareas, embudo, motivos de pérdida, estancados */
/* ------------------------------------------------------------------ */

export interface TareaAbierta {
  hubspot_id: string;
  asunto: string | null;
  fecha: string | null;
  vendedor_id: string | null;
  atrasada: boolean;
}

/** Tareas de HubSpot sin terminar (NOT_STARTED y cualquier estado que no sea COMPLETED). */
/**
 * Conteo exacto de tareas abiertas de HubSpot (total y vencidas). Antes se
 * traía la lista con .limit(1000) y se contaba en memoria, así que el panel
 * nunca mostraba más de 1,000 aunque hubiera 2,964 (conteo real al 4-oct-2026).
 */
export async function conteoTareasAbiertas(vendedorId?: string): Promise<{ total: number; atrasadas: number }> {
  const supabase = await createClient();
  const base = () => {
    let q = supabase
      .from("hubspot_engagements")
      .select("hubspot_id", { count: "exact", head: true })
      .eq("tipo", "task")
      .or("estado.neq.COMPLETED,estado.is.null");
    if (vendedorId) q = q.eq("vendedor_id", vendedorId);
    return q;
  };
  const [totalRes, atrasadasRes] = await Promise.all([
    base(),
    base().lt("fecha", new Date().toISOString()),
  ]);
  return { total: totalRes.count ?? 0, atrasadas: atrasadasRes.count ?? 0 };
}

export interface FilaEtapaActual {
  hubspot_id: string;
  etapa_actual: string;
  fecha_ultimo_cambio: string;
  periodo_id: string | null;
  vendedor_id: string | null;
  nombre: string | null;
  monto_con_iva: number | null;
  cerrado_ganado: boolean | null;
}

/** Etapa vigente de cada deal del periodo (v_deal_etapa_actual, migración 010) — base del embudo y de negocios estancados. */
export async function etapaActualDeals(periodoId: string, vendedorId?: string): Promise<FilaEtapaActual[]> {
  const supabase = await createClient();
  let q = supabase.from("v_deal_etapa_actual").select("*").eq("periodo_id", periodoId);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.limit(2000);
  return (data as FilaEtapaActual[]) ?? [];
}

/**
 * Email del PRIMER contacto asociado a cada negocio
 * (hubspot_deals.contacto_ids), resuelto contra hubspot_contacts --
 * HubSpot no expone el correo como propiedad del Deal, solo como
 * asociación a Contacto (ingestado aparte, ver escribirContactos() en
 * cargar.ts). Devuelve un mapa hubspot_id -> email; los negocios sin
 * ningún contacto asociado, o cuyo contacto no tiene email capturado,
 * simplemente no aparecen en el mapa.
 */
async function correoDeContactoPorDeal(
  supabase: Awaited<ReturnType<typeof createClient>>,
  hubspotIds: string[],
): Promise<Map<string, string | null>> {
  if (hubspotIds.length === 0) return new Map();

  const filas = await porLotes(hubspotIds, 150, async (lote) => {
    const { data } = await supabase.from("hubspot_deals").select("hubspot_id, contacto_ids").in("hubspot_id", lote);
    return (data as Array<{ hubspot_id: string; contacto_ids: string[] }>) ?? [];
  });

  const idsContacto = [...new Set(filas.flatMap((f) => f.contacto_ids ?? []))];
  if (idsContacto.length === 0) return new Map();

  const contactos = await porLotes(idsContacto, 150, async (lote) => {
    const { data } = await supabase.from("hubspot_contacts").select("hubspot_id, email").in("hubspot_id", lote);
    return (data as Array<{ hubspot_id: string; email: string | null }>) ?? [];
  });
  const mapaEmail = new Map(contactos.map((c) => [c.hubspot_id, c.email]));

  const porDeal = new Map<string, string | null>();
  for (const f of filas) {
    const primerContacto = (f.contacto_ids ?? [])[0];
    if (primerContacto) porDeal.set(f.hubspot_id, mapaEmail.get(primerContacto) ?? null);
  }
  return porDeal;
}

export interface DealEstancado {
  hubspot_id: string;
  nombre: string | null;
  monto_con_iva: number | null;
  empresa: string | null;
  correo_cliente: string | null;
  productos: string | null;
  canal: string | null;
  etapa_actual: string;
  vendedor_id: string | null;
  dias_sin_actividad: number;
}

/**
 * Negocios en una etapa ABIERTA del pipeline (no Ganado/Perdido, decidido
 * por la etapa vigente vía pipeline-etapas.ts) sin actividad real -- nota,
 * correo, llamada, tarea o reunión, lo que sea más reciente -- en
 * `diasUmbral` días o más. Antes filtraba por hubspot_deals.cerrado_ganado,
 * que puede quedar desactualizado si el negocio se reactivó después del
 * último sync de deals; por eso siempre daba 0 resultados.
 *
 * Acumulativo a propósito -- NO se filtra por periodo_id: un negocio abierto
 * que viene arrastrándose desde un mes anterior sigue siendo un foco rojo
 * hoy, sin importar en qué mes se creó.
 */
export async function dealsEstancados(vendedorId?: string, diasUmbral = 7): Promise<DealEstancado[]> {
  const supabase = await createClient();
  let q = supabase.from("v_deal_actividad").select("*");
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.limit(2000);

  const ahora = Date.now();
  const candidatos = ((data as Array<{
    hubspot_id: string; nombre: string | null; monto_con_iva: number | null; empresa: string | null;
    etapa_actual: string; vendedor_id: string | null; fecha_ultima_actividad: string;
  }>) ?? [])
    .filter((f) => etapaInfo(f.etapa_actual)?.resultado === "abierto")
    .map((f) => ({
      hubspot_id: f.hubspot_id,
      nombre: f.nombre,
      monto_con_iva: f.monto_con_iva,
      empresa: f.empresa,
      etapa_actual: f.etapa_actual,
      vendedor_id: f.vendedor_id,
      dias_sin_actividad: Math.floor((ahora - new Date(f.fecha_ultima_actividad).getTime()) / 86_400_000),
    }))
    .filter((f) => f.dias_sin_actividad >= diasUmbral)
    .sort((a, b) => b.dias_sin_actividad - a.dias_sin_actividad);

  if (candidatos.length === 0) return [];

  // Producto/canal solo existen en Monday (casi nunca tiene fila para un
  // negocio TODAVÍA abierto, pero se cruza por si acaso). El correo
  // prioriza el Contacto real de HubSpot -- Monday es el respaldo.
  const [{ data: mondayRows }, mapaCorreoContacto] = await Promise.all([
    supabase.from("monday_cierres").select("hubspot_id, correo_cliente, productos, como_llego")
      .in("hubspot_id", candidatos.map((f) => f.hubspot_id)),
    correoDeContactoPorDeal(supabase, candidatos.map((f) => f.hubspot_id)),
  ]);
  const mapaMonday = new Map((
    (mondayRows as Array<{ hubspot_id: string; correo_cliente: string | null; productos: string | null; como_llego: string | null }>) ?? []
  ).map((m) => [m.hubspot_id, m]));

  return candidatos.map((f) => {
    const monday = mapaMonday.get(f.hubspot_id);
    return {
      ...f,
      correo_cliente: mapaCorreoContacto.get(f.hubspot_id) ?? monday?.correo_cliente ?? null,
      productos: monday?.productos ?? null,
      canal: monday?.como_llego ?? null,
    };
  });
}

export interface PendienteLompi {
  id: number;
  vendedor_id: string | null;
  tipo: string;
  descripcion: string | null;
  detectado_en: string;
  dias_sin_atender: number;
}

/** Pendientes de Lompi (ej. WhatsApp sin responder) que siguen abiertos, con su antigüedad en días. */
export async function pendientesLompiAbiertos(vendedorId?: string): Promise<PendienteLompi[]> {
  const supabase = await createClient();
  let q = supabase.from("lompi_pendientes")
    .select("id, vendedor_id, tipo, descripcion, detectado_en")
    .is("resuelto_en", null);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.order("detectado_en", { ascending: true }).limit(200);

  const ahora = Date.now();
  return ((data as Array<{ id: number; vendedor_id: string | null; tipo: string; descripcion: string | null; detectado_en: string }>) ?? [])
    .map((f) => ({
      ...f,
      dias_sin_atender: Math.floor((ahora - new Date(f.detectado_en).getTime()) / 86_400_000),
    }));
}

export interface EstadoLompi {
  ultimaSync: string | null;
  horasDesde: number | null;
}

/**
 * Lompi nos EMPUJA sus datos (ver src/app/api/ingesta/lompi/route.ts) --
 * nosotros no tenemos ninguna API de Lompi a la que llamarle para pedirle
 * una corrida bajo demanda. Esto es lo más cerca que hay de un "forzar
 * actualización": mostrar qué tan viejo es lo último que él mandó, para
 * saber de un vistazo si hay que ir a avisarle en vez de asumir que el
 * dashboard está desactualizado por un bug de aquí.
 */
export async function estadoLompi(): Promise<EstadoLompi> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("ingestas")
    .select("iniciado_en")
    .eq("tipo", "lompi_api")
    .order("iniciado_en", { ascending: false })
    .limit(1)
    .maybeSingle();

  const ultimaSync = (data as { iniciado_en: string } | null)?.iniciado_en ?? null;
  return {
    ultimaSync,
    horasDesde: ultimaSync ? (Date.now() - new Date(ultimaSync).getTime()) / 3_600_000 : null,
  };
}

/**
 * Racha de días consecutivos (hoy hacia atrás) en los que el vendedor NO
 * tuvo ningún pendiente de WhatsApp con `umbralDias` o más sin atender --
 * es decir, estuvo al día. Se reconstruye desde el historial completo de
 * detectado_en/resuelto_en, así que no depende de que Lompi haya corrido
 * exactamente una vez por día calendario.
 */
export async function rachaLompiWhatsapp(vendedorId: string, umbralDias = 3, diasRacha = 7): Promise<number> {
  const supabase = await createClient();
  const desde = inicioDiaCDMX(diasRacha + umbralDias + 1);

  const { data } = await supabase
    .from("lompi_pendientes")
    .select("detectado_en, resuelto_en")
    .eq("vendedor_id", vendedorId)
    .eq("tipo", "whatsapp")
    .gte("detectado_en", desde.toISOString());

  const filas = (data as Array<{ detectado_en: string; resuelto_en: string | null }>) ?? [];

  let racha = 0;
  for (let i = 0; i < diasRacha; i++) {
    const dia = inicioDiaCDMX(i);
    const limiteVencido = inicioDiaCDMX(i + umbralDias);

    const tuvoVencido = filas.some((f) => {
      const detectado = new Date(f.detectado_en).getTime();
      const resuelto = f.resuelto_en ? new Date(f.resuelto_en).getTime() : null;
      return detectado <= limiteVencido.getTime() && (resuelto === null || resuelto > dia.getTime());
    });

    if (tuvoVencido) break;
    racha++;
  }
  return racha;
}

export interface AccionPrioritaria {
  tipo: "tarea_vencida" | "negocio_estancado";
  hubspot_id: string;
  asunto: string | null;
  fecha: string | null;
  vendedor_id: string | null;
  deal_nombre: string | null;
  deal_monto_con_iva: number | null;
  /** Enriquecimiento opcional de Monday -- nunca la fuente de la acción en sí, eso siempre sale de HubSpot. */
  empresa: string | null;
  correo_cliente: string | null;
}

/**
 * Top N acciones del día, 100% derivadas de HubSpot (tareas de
 * hubspot_engagements + negocios estancados de v_deal_actividad) — Monday
 * solo enriquece con empresa/correo cuando hay match, nunca es la fuente.
 * Se combinan dos tipos de acción y se ordenan juntas por el monto del
 * negocio en riesgo:
 *   - tarea_vencida: tareas de HubSpot sin completar, ya vencidas.
 *   - negocio_estancado: negocios en etapa activa sin actividad real hace
 *     30+ días (umbral más estricto que el de "Focos rojos", pensado para
 *     esta lista corta de prioridades).
 */
export async function accionesPrioritarias(vendedorId?: string, limite = 4): Promise<AccionPrioritaria[]> {
  const supabase = await createClient();

  let qTareas = supabase
    .from("hubspot_engagements")
    .select("hubspot_id, asunto, fecha, vendedor_id, deal_id_ref")
    .eq("tipo", "task")
    .or("estado.neq.COMPLETED,estado.is.null")
    .not("deal_id_ref", "is", null);
  if (vendedorId) qTareas = qTareas.eq("vendedor_id", vendedorId);

  const [{ data: tareasData }, estancados] = await Promise.all([
    qTareas.limit(1000),
    dealsEstancados(vendedorId, 30),
  ]);

  const hoy = new Date().toISOString();
  type FilaTarea = { hubspot_id: string; asunto: string | null; fecha: string | null; vendedor_id: string | null; deal_id_ref: string };
  const vencidas = ((tareasData as FilaTarea[]) ?? []).filter((t) => t.fecha != null && t.fecha < hoy);

  const dealIds = [...new Set(vencidas.map((t) => t.deal_id_ref))];
  const [{ data: deals }, { data: mondayRows }, mapaCorreoContacto] = dealIds.length > 0
    ? await Promise.all([
        supabase.from("hubspot_deals").select("hubspot_id, nombre, monto_con_iva").in("hubspot_id", dealIds),
        supabase.from("monday_cierres").select("hubspot_id, empresa, correo_cliente").in("hubspot_id", dealIds),
        correoDeContactoPorDeal(supabase, dealIds),
      ])
    : [{ data: [] }, { data: [] }, new Map<string, string | null>()];
  const mapaDeals = new Map((deals as Array<{ hubspot_id: string; nombre: string | null; monto_con_iva: number | null }> ?? []).map((d) => [d.hubspot_id, d]));
  const mapaMonday = new Map((mondayRows as Array<{ hubspot_id: string; empresa: string | null; correo_cliente: string | null }> ?? []).map((m) => [m.hubspot_id, m]));

  const accionesTareas: AccionPrioritaria[] = vencidas.map((t) => {
    const deal = mapaDeals.get(t.deal_id_ref);
    const monday = mapaMonday.get(t.deal_id_ref);
    return {
      tipo: "tarea_vencida",
      hubspot_id: t.hubspot_id,
      asunto: t.asunto,
      fecha: t.fecha,
      vendedor_id: t.vendedor_id,
      deal_nombre: deal?.nombre ?? null,
      deal_monto_con_iva: deal?.monto_con_iva ?? null,
      empresa: monday?.empresa ?? null,
      correo_cliente: mapaCorreoContacto.get(t.deal_id_ref) ?? monday?.correo_cliente ?? null,
    };
  });

  // dealsEstancados() ya resuelve correo_cliente con la misma cascada
  // (Contacto de HubSpot -> Monday) -- no había razón para descartarlo aquí.
  const accionesEstancados: AccionPrioritaria[] = estancados.map((e) => ({
    tipo: "negocio_estancado",
    hubspot_id: e.hubspot_id,
    asunto: `${e.dias_sin_actividad} días sin actividad en "${nombreEtapa(e.etapa_actual)}"`,
    fecha: null,
    vendedor_id: e.vendedor_id,
    deal_nombre: e.nombre,
    deal_monto_con_iva: e.monto_con_iva,
    empresa: e.empresa,
    correo_cliente: e.correo_cliente,
  }));

  return [...accionesTareas, ...accionesEstancados]
    .sort((a, b) => (b.deal_monto_con_iva ?? 0) - (a.deal_monto_con_iva ?? 0))
    .slice(0, limite);
}

export interface VentaProducto {
  hubspot_id: string;
  vendedor_id: string | null;
  nombre_deal: string | null;
  empresa: string | null;
  correo_cliente: string | null;
  productos: string | null;
  canal: string | null;
  monto_sin_iva: number | null;
  monto_con_iva: number | null;
}

/**
 * Negocios ganados del periodo con empresa/producto/canal de Monday, para
 * el desglose por vendedor. Incluye el nombre del deal (HubSpot) como
 * respaldo de despliegue: si `empresa` viene vacía en Monday, la UI NUNCA
 * debe caer al nombre de un vendedor -- usa el nombre del deal en su lugar.
 *
 * `monto_atribuido_con_iva` en la vista ya trae IVA (desde la migración 035;
 * Monday captura sin IVA, la vista multiplica ×1.16). Aquí se exponen ambos
 * valores por separado: el sin IVA se obtiene dividiendo entre 1.16.
 *
 * Blindaje de aislamiento: además del filtro por periodo_id, se cruza
 * contra hubspot_deals.fecha_cierre real y se descarta cualquier fila cuya
 * fecha caiga fuera del mes calendario del periodo -- red de seguridad por
 * si periodo_id llegara a desalinearse otra vez (como pasó con la ventana
 * KPI vieja). No se hardcodea ningún mes: usa el rango real del periodoId
 * que se pida, así que funciona igual para julio, agosto o septiembre.
 */
export async function ventasConProducto(periodoId: string, vendedorId?: string): Promise<VentaProducto[]> {
  const supabase = await createClient();
  let q = supabase
    .from("v_deals_operativo")
    .select("hubspot_id, vendedor_id, empresa, correo_cliente, productos, como_llego, monto_atribuido_con_iva")
    .eq("periodo_id", periodoId)
    .eq("cerrado_ganado", true);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.limit(1000);
  let filas = (data as Array<{
    hubspot_id: string; vendedor_id: string | null; empresa: string | null; correo_cliente: string | null;
    productos: string | null; como_llego: string | null; monto_atribuido_con_iva: number | null;
  }>) ?? [];
  if (filas.length === 0) return [];

  const idGanado = ETAPAS_PIPELINE.find((e) => e.resultado === "ganado")?.id ?? null;
  const { data: periodoRow } = await supabase.from("periodos").select("cal_inicio, cal_fin").eq("id", periodoId).maybeSingle();
  if (periodoRow) {
    const { data: fechas } = await supabase
      .from("hubspot_deals").select("hubspot_id, fecha_cierre, etapa").in("hubspot_id", filas.map((f) => f.hubspot_id));
    const mapaDeal = new Map(((fechas as Array<{ hubspot_id: string; fecha_cierre: string | null; etapa: string | null }>) ?? []).map((f) => [f.hubspot_id, f]));
    filas = filas.filter((f) => {
      const d = mapaDeal.get(f.hubspot_id);
      if (!d?.fecha_cierre) return false;
      if (idGanado && d.etapa !== idGanado) return false;
      const soloFecha = d.fecha_cierre.slice(0, 10);
      return soloFecha >= periodoRow.cal_inicio && soloFecha <= periodoRow.cal_fin;
    });
  }
  if (filas.length === 0) return [];

  // Con un vendedor filtrado, el mismo hubspot_id no debería repetirse --
  // una venta dividida real usa un vendedor_id DISTINTO por fila (eso ya lo
  // descarta el filtro de arriba). Si el mismo trato aparece dos veces bajo
  // el MISMO vendedor, es una fila de Monday duplicada (error de captura),
  // no una división -- se queda con la de mayor monto.
  if (vendedorId) {
    const porDeal = new Map<string, (typeof filas)[number]>();
    for (const f of filas) {
      const actual = porDeal.get(f.hubspot_id);
      if (!actual || (f.monto_atribuido_con_iva ?? 0) > (actual.monto_atribuido_con_iva ?? 0)) {
        porDeal.set(f.hubspot_id, f);
      }
    }
    filas = [...porDeal.values()];
  }

  const nombres = await porLotes([...new Set(filas.map((f) => f.hubspot_id))], 200, async (lote) => {
    const { data } = await supabase.from("hubspot_deals").select("hubspot_id, nombre").in("hubspot_id", lote);
    return (data as Array<{ hubspot_id: string; nombre: string | null }>) ?? [];
  });
  const mapaNombres = new Map(nombres.map((n) => [n.hubspot_id, n.nombre]));

  return filas.map((r) => ({
    hubspot_id: r.hubspot_id,
    vendedor_id: r.vendedor_id,
    nombre_deal: mapaNombres.get(r.hubspot_id) ?? null,
    empresa: r.empresa,
    correo_cliente: r.correo_cliente,
    productos: r.productos,
    canal: r.como_llego,
    // La columna de la vista YA trae IVA (desde 035); antes se le volvía a aplicar ×1.16 aquí.
    monto_sin_iva: r.monto_atribuido_con_iva == null ? null : Math.round((r.monto_atribuido_con_iva / 1.16) * 100) / 100,
    monto_con_iva: r.monto_atribuido_con_iva,
  }));
}

export interface DetalleMotivo {
  motivo: string;
  deals: number;
  monto_sin_iva: number;
}

export interface MotivoPerdida {
  categoria_perdida: string;
  deals: number;
  monto_sin_iva: number;
  detalle: DetalleMotivo[];
}

/**
 * Desglose de motivos de pérdida -- catálogo real de HubSpot, no
 * inventado: categoria_perdida (5 categorías del catálogo de dirección)
 * y, dentro de cada una, el motivo_perdida específico que el vendedor
 * ya captura al cerrar el negocio como perdido/diferido en HubSpot
 * (ej. "Precio fuera de presupuesto" dentro de "Perdido en competencia").
 * Un negocio con categoría pero sin motivo específico capturado cae en
 * "Sin motivo específico", visible aparte en vez de perderse en el total.
 */
export async function motivosPerdida(periodoId: string, vendedorId?: string): Promise<MotivoPerdida[]> {
  const supabase = await createClient();
  let q = supabase
    .from("hubspot_deals")
    .select("categoria_perdida, motivo_perdida, monto_sin_iva")
    .eq("periodo_id", periodoId)
    .eq("cerrado_ganado", false)
    .not("categoria_perdida", "is", null);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.limit(2000);

  const mapa = new Map<string, { deals: number; monto: number; motivos: Map<string, { deals: number; monto: number }> }>();
  for (const r of (data as Array<{ categoria_perdida: string; motivo_perdida: string | null; monto_sin_iva: number | null }>) ?? []) {
    const cur = mapa.get(r.categoria_perdida) ?? { deals: 0, monto: 0, motivos: new Map() };
    cur.deals += 1;
    cur.monto += r.monto_sin_iva ?? 0;

    const nombreMotivo = r.motivo_perdida ?? "Sin motivo específico";
    const curMotivo = cur.motivos.get(nombreMotivo) ?? { deals: 0, monto: 0 };
    curMotivo.deals += 1;
    curMotivo.monto += r.monto_sin_iva ?? 0;
    cur.motivos.set(nombreMotivo, curMotivo);

    mapa.set(r.categoria_perdida, cur);
  }
  return [...mapa.entries()]
    .map(([categoria_perdida, v]) => ({
      categoria_perdida,
      deals: v.deals,
      monto_sin_iva: v.monto,
      detalle: [...v.motivos.entries()]
        .map(([motivo, m]) => ({ motivo, deals: m.deals, monto_sin_iva: m.monto }))
        .sort((a, b) => b.deals - a.deals),
    }))
    .sort((a, b) => b.deals - a.deals);
}

/**
 * Acelerador Semanal (anuncio de dirección, 2026-09-17): $3,000 por
 * persona por semana a quien cierre 4 negocios ganados en esa semana
 * específica -- semanas de calendario real fijas (17-23 y 24-30 de
 * septiembre), NO las de periodo_semanas (que arrancan el 15). Solo
 * corre estas 2 semanas -- fuera de ese rango no hay nada que mostrar.
 */
const SEMANAS_ACELERADOR = [
  { inicio: "2026-09-17", fin: "2026-09-23" },
  { inicio: "2026-09-24", fin: "2026-09-30" },
];

export interface AceleradorSemanal {
  inicio: string;
  fin: string;
  ganados: number;
  meta: number;
  cumplido: boolean;
}

export async function progresoAceleradorSemanal(vendedorId: string): Promise<AceleradorSemanal | null> {
  const hoy = hoyCDMX();
  const semanaActual = SEMANAS_ACELERADOR.find((s) => hoy >= s.inicio && hoy <= s.fin);
  if (!semanaActual) return null;

  const supabase = await createClient();
  const { data } = await supabase
    .from("hubspot_deals")
    .select("hubspot_id")
    .eq("vendedor_id", vendedorId)
    .eq("cerrado_ganado", true)
    .gte("fecha_cierre", `${semanaActual.inicio}T00:00:00`)
    .lte("fecha_cierre", `${semanaActual.fin}T23:59:59`);

  const ganados = data?.length ?? 0;
  return { inicio: semanaActual.inicio, fin: semanaActual.fin, ganados, meta: 4, cumplido: ganados >= 4 };
}

export interface ResumenOperativoMonday {
  porTipoNegocio: Array<{ tipo: string; deals: number; monto_con_iva: number }>;
  porCanal: Array<{ canal: string; deals: number; monto_con_iva: number }>;
  /** Cuántos negocios GANADOS del periodo no tienen NINGUNA fila en Monday (para contexto, no para el desglose en sí). */
  sinRegistroMonday: number;
  totalDeals: number;
  /** Negocios ganados en Monday sin canal capturado -- no se inventa canal, se muestran aparte. */
  sinCanalMonday: { deals: number; monto_con_iva: number };
  /** Negocios ganados SOLO en HubSpot (sin fila en Monday): su monto sí cuenta en la venta oficial, así que se muestran aparte para que el total cuadre. */
  soloHubspot?: { deals: number; monto_con_iva: number };
}

const CANALES_CARTERA_EXISTENTE = new Set(["contacto existente", "remarketing"]);

// Errores de captura conocidos en el campo "Cómo llegó" de Monday -- se
// normalizan al nombre real antes de agruparlos por canal, para que no
// aparezcan como un canal aparte ni se pierdan del desglose.
const CANAL_ALIAS: Record<string, string> = { adds: "Ads" };
// Nombre canónico por canal (minúsculas -> nombre de pantalla), para que
// "Contacto existente" y "Contacto Existente" sean el MISMO canal -- antes
// se contaban por separado y, al pintarlos, uno pisaba al otro.
const NOMBRES_CANAL = ["Contacto existente", "Remarketing", "Recomendación", "Equipo Comercial", "WhatsApp", "Instagram", "Facebook", "Mail", "Ads", "Patagon", "Prospección", "Llamada"];
const CANAL_CANONICO = new Map(NOMBRES_CANAL.map((n) => [n.toLowerCase(), n]));
function canonicalizarCanal(canal: string): string {
  const k = canal.trim().toLowerCase();
  const alias = CANAL_ALIAS[k]?.toLowerCase() ?? k;
  return CANAL_CANONICO.get(alias) ?? canal.trim();
}

/**
 * Tipo de negocio y canal de origen, **solo de los negocios que sí están
 * registrados en Monday** — esta tarjeta responde "¿cómo se clasifican los
 * negocios que Monday capturó?", no "¿qué % de todo el pipeline de HubSpot
 * tiene Monday?" (esa segunda pregunta la responde la alerta de auditoría
 * "ganado_sin_monday"). Por diseño de Monday (solo trackea ganados), el
 * universo aquí es angosto -- eso es correcto, no un defecto de esta tarjeta.
 *
 * Regla de clasificación (confirmada 2026-09-06 contra capturas reales del
 * tablero): "Contacto existente" y "Remarketing" = cartera existente;
 * cualquier otro canal capturado (WhatsApp, Instagram, Recomendación,
 * Photo AI, Llamada, Equipo comercial, Ads...) = cliente nuevo. Las pocas
 * filas de Monday sin canal capturado (ver alerta "monday_sin_canal") caen
 * en "sin_canal" -- no se inventa existente/nuevo para ellas.
 *
 * OJO: en la vista grupal (sin vendedor), un deal dividido entre dos
 * personas aporta 2 filas — el monto suma correcto (ya viene repartido),
 * pero el conteo de "deals" para esos casos cuenta la operación dos veces.
 */
export async function resumenOperativoMonday(periodoId: string, vendedorId?: string): Promise<ResumenOperativoMonday> {
  const supabase = await createClient();
  let q = supabase
    .from("v_deals_operativo")
    .select("vendedor_id, hubspot_id, como_llego, monto_atribuido_con_iva, monday_elemento_id, cerrado_ganado")
    .eq("periodo_id", periodoId);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.limit(2000);

  const todas = (data as Array<{
    vendedor_id: string | null; hubspot_id: string; como_llego: string | null; monto_atribuido_con_iva: number | null;
    monday_elemento_id: string | null; cerrado_ganado: boolean | null;
  }>) ?? [];

  const sinRegistroMonday = todas.filter((r) => r.cerrado_ganado && !r.monday_elemento_id).length;

  // Solo negocios GANADOS capturados en Monday, sin duplicados: el mismo
  // (vendedor, hubspot_id) repetido varias veces (items archivados que
  // nunca se purgaron, visto con Mar) no debe inflar el desglose por canal.
  // Mismo criterio de dedup que resultadoRealPorVendedor().
  const vistos = new Set<string>();
  const filas = todas.filter((r) => {
    if (!r.monday_elemento_id || !r.cerrado_ganado) return false;
    const clave = `${r.vendedor_id}-${r.hubspot_id}`;
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });

  // Sin factor de escala: resultadoRealPorVendedor() ahora decide fuente
  // por NEGOCIO (Monday si tiene fila, HubSpot solo para lo que a Monday
  // le falta por completo) -- ya no hay un total agregado más grande que
  // "repartir" proporcionalmente. Un negocio ganado sin ninguna fila en
  // Monday simplemente no trae canal que mostrar aquí (se sigue viendo en
  // el Foco Rojo "ganado_sin_monday"), no se le inventa uno prorrateado.
  const porTipoMapa = new Map<string, { deals: number; monto: number }>();
  const porCanalMapa = new Map<string, { deals: number; monto: number }>();

  for (const r of filas) {
    const monto = r.monto_atribuido_con_iva ?? 0;

    const tipo = r.como_llego
      ? (CANALES_CARTERA_EXISTENTE.has(r.como_llego.trim().toLowerCase()) ? "existente" : "nuevo")
      : "sin_canal";
    const t = porTipoMapa.get(tipo) ?? { deals: 0, monto: 0 };
    t.deals += 1;
    t.monto += monto;
    porTipoMapa.set(tipo, t);

    if (r.como_llego) {
      const canal = canonicalizarCanal(r.como_llego);
      const c = porCanalMapa.get(canal) ?? { deals: 0, monto: 0 };
      c.deals += 1;
      c.monto += monto;
      porCanalMapa.set(canal, c);
    }
  }

  // Ganados que solo existen en HubSpot: resultadoRealPorVendedor() SÍ los
  // suma a la venta oficial, así que aquí van en su propia fila (sin
  // inventarles canal) para que el total de esta tarjeta cuadre con ella.
  let hubQ = supabase.from("hubspot_deals").select("vendedor_id, hubspot_id, monto_con_iva")
    .eq("periodo_id", periodoId).eq("cerrado_ganado", true);
  if (vendedorId) hubQ = hubQ.eq("vendedor_id", vendedorId);
  const { data: hubData } = await hubQ.limit(5000);
  const idsMkt = await idsDeMarketing();
  const soloHubspotMapa = new Map<string, number>();
  for (const h of (hubData as Array<{ vendedor_id: string | null; hubspot_id: string; monto_con_iva: number | null }>) ?? []) {
    if (!h.vendedor_id || idsMkt.has(h.vendedor_id)) continue;
    const clave = `${h.vendedor_id}-${h.hubspot_id}`;
    if (vistos.has(clave)) continue;
    soloHubspotMapa.set(clave, h.monto_con_iva ?? 0);
  }
  const sinCanal = porTipoMapa.get("sin_canal") ?? { deals: 0, monto: 0 };

  return {
    porTipoNegocio: [...porTipoMapa.entries()].map(([tipo, v]) => ({ tipo, deals: v.deals, monto_con_iva: v.monto })),
    porCanal: [...porCanalMapa.entries()]
      .map(([canal, v]) => ({ canal, deals: v.deals, monto_con_iva: v.monto }))
      .sort((a, b) => b.monto_con_iva - a.monto_con_iva),
    sinRegistroMonday,
    totalDeals: filas.length,
    sinCanalMonday: { deals: sinCanal.deals, monto_con_iva: sinCanal.monto },
    soloHubspot: { deals: soloHubspotMapa.size, monto_con_iva: [...soloHubspotMapa.values()].reduce((a, b) => a + b, 0) },
  };
}

/**
 * Igual que resumenOperativoMonday, pero de TODO el historial (todos los
 * periodos), no solo el periodo elegido en el filtro -- responde "¿de dónde
 * ha venido el negocio de este vendedor en toda su trayectoria?", no solo
 * este mes. Misma fuente (v_deals_operativo) y misma regla de clasificación
 * cartera existente/nuevo, solo sin el .eq("periodo_id", ...).
 */
export async function resumenOperativoMondayHistorico(vendedorId?: string): Promise<ResumenOperativoMonday> {
  const supabase = await createClient();
  let q = supabase
    .from("v_deals_operativo")
    .select("periodo_id, vendedor_id, hubspot_id, como_llego, monto_atribuido_con_iva, monday_elemento_id, cerrado_ganado");
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.limit(20_000);

  const todas = (data as Array<{
    periodo_id: string; vendedor_id: string | null; hubspot_id: string; como_llego: string | null; monto_atribuido_con_iva: number | null;
    monday_elemento_id: string | null; cerrado_ganado: boolean | null;
  }>) ?? [];

  const sinRegistroMonday = todas.filter((r) => r.cerrado_ganado && !r.monday_elemento_id).length;

  // Mismo dedup que la versión mensual: el mismo (vendedor, hubspot_id) no
  // debe contarse más de una vez aunque Monday lo tenga repetido.
  const vistos = new Set<string>();
  const filas = todas.filter((r) => {
    if (!r.monday_elemento_id || !r.cerrado_ganado) return false;
    const clave = `${r.vendedor_id}-${r.hubspot_id}`;
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });

  // Sin factor de escala -- mismo motivo que la versión mensual: un
  // negocio ganado sin fila en Monday no trae canal que mostrar aquí.
  const porTipoMapa = new Map<string, { deals: number; monto: number }>();
  const porCanalMapa = new Map<string, { deals: number; monto: number }>();

  for (const r of filas) {
    const monto = r.monto_atribuido_con_iva ?? 0;

    const tipo = r.como_llego
      ? (CANALES_CARTERA_EXISTENTE.has(r.como_llego.trim().toLowerCase()) ? "existente" : "nuevo")
      : "sin_canal";
    const t = porTipoMapa.get(tipo) ?? { deals: 0, monto: 0 };
    t.deals += 1;
    t.monto += monto;
    porTipoMapa.set(tipo, t);

    if (r.como_llego) {
      const canal = canonicalizarCanal(r.como_llego);
      const c = porCanalMapa.get(canal) ?? { deals: 0, monto: 0 };
      c.deals += 1;
      c.monto += monto;
      porCanalMapa.set(canal, c);
    }
  }

  const sinCanalH = porTipoMapa.get("sin_canal") ?? { deals: 0, monto: 0 };

  return {
    porTipoNegocio: [...porTipoMapa.entries()].map(([tipo, v]) => ({ tipo, deals: v.deals, monto_con_iva: v.monto })),
    porCanal: [...porCanalMapa.entries()]
      .map(([canal, v]) => ({ canal, deals: v.deals, monto_con_iva: v.monto }))
      .sort((a, b) => b.monto_con_iva - a.monto_con_iva),
    sinRegistroMonday,
    totalDeals: filas.length,
    sinCanalMonday: { deals: sinCanalH.deals, monto_con_iva: sinCanalH.monto },
  };
}

export interface FilaSemaforoComercial {
  vendedorId: string;
  nombre: string;
  existentesVerde: number;
  existentesAmarillo: number;
  resultadoExistentes: number;
  semaforoExistentes: "verde" | "amarillo" | "rojo";
  nuevosVerde: number;
  nuevosAmarillo: number;
  resultadoNuevos: number;
  semaforoNuevos: "verde" | "amarillo" | "rojo";
  restantePE: number;
  objetivo: number;
  puntoEquilibrio: number;
  resultado: number;
  resta: number;
}

function semaforoDe(resultado: number, verde: number, amarillo: number): "verde" | "amarillo" | "rojo" {
  if (resultado >= verde) return "verde";
  if (resultado >= amarillo) return "amarillo";
  return "rojo";
}

/**
 * Reporte Semanal y Semáforos de Desempeño Comercial (Dashboard Maestro):
 * 3 niveles de meta (Verde/Amarillo/Rojo) por Existentes y por Nuevos,
 * Punto de Equilibrio individual, y el acumulado del mes -- todo con IVA.
 *
 * "Resultados" se saca de v_deals_operativo (el monto que Monday tiene
 * atribuido a cada vendedor, ya con IVA) -- a propósito NO es
 * kpi_mensual.venta_total_iva (el oficial de HubSpot): Pris pidió
 * explícitamente que el resultado de este reporte viniera "de Monday",
 * y confirmó que puede diferir del total oficial de HubSpot cuando
 * Monday atribuye manualmente un monto combinado a un cierre.
 */
/**
 * Personas de Marketing (rol marketing / marketing_lead): no son vendedores
 * comisionados, así que un negocio que HubSpot les asigne por error (ej. uno
 * de prueba a nombre de Dana) no cuenta como venta del área.
 */
async function idsDeMarketing(): Promise<Set<string>> {
  const supabase = await createClient();
  const { data } = await supabase.from("profiles").select("id").in("rol", ["marketing", "marketing_lead"]);
  return new Set(((data as Array<{ id: string }>) ?? []).map((p) => p.id));
}

export interface ResultadoRealVendedor {
  existentes: number;
  nuevos: number;
  resultado: number;
  /** Negocios ganados distintos que componen el resultado (mismos que se suman arriba). */
  negocios?: number;
}

/**
 * Resultado REAL por vendedor -- fuente única para el Semáforo Maestro Y
 * la Comparativa de desempeño, para que nunca muestren números distintos
 * (Pris lo pidió explícitamente: "no deben existir dos fórmulas
 * distintas"). Cálculo 100% automático, sin montos congelados a mano
 * (confirmado 2026-09-21: "no quiero montos congelados de forma
 * indefinida, deben volver a calcularse solos con datos nuevos").
 *
 * Regla, NEGOCIO POR NEGOCIO (no por total agregado -- ver más abajo por
 * qué el agregado se equivocaba):
 *   - Si Monday tiene una fila para (vendedor, hubspot_id) -> MANDA Monday.
 *     Confirmado explícitamente por Pris: "para efectos de comisiones nos
 *     regimos por Monday" -- ahí cada vendedor ya trae su monto individual
 *     correcto, incluso en negocios divididos entre dos personas (ej. CIE:
 *     HubSpot factura el monto completo para Odoo, pero Monday ya tiene
 *     la fila de Gaby con su 50% y la de Pris con el otro 50%, cada una
 *     por separado).
 *   - Si Monday NO tiene ninguna fila para ese (vendedor, hubspot_id) --
 *     negocio ganado que nunca se registró ahí (ver alerta "ganado_sin_
 *     monday") -- se usa el monto de HubSpot para ESE negocio puntual.
 *
 * Antes se comparaba la SUMA total de Monday contra la SUMA total oficial
 * de HubSpot y se usaba la mayor (con un extra de "monto confirmado a
 * mano" por encima de las dos) -- eso funcionaba para negocios que le
 * faltaban por completo a una fuente, pero en un negocio DIVIDIDO
 * sobrevaluaba a quien Monday le atribuye menos: comparar agregados no
 * distingue "a este vendedor le falta un negocio completo" de "este
 * negocio ya está bien dividido, solo que su mitad es menor al total que
 * HubSpot le atribuye completo". Por eso ahora se decide fuente por
 * fuente EN CADA NEGOCIO, no en el total.
 */
export async function resultadoRealPorVendedor(periodoId: string): Promise<Map<string, ResultadoRealVendedor>> {
  const supabase = await createClient();

  const [dealsRes, hubspotDealsRes, idsMkt] = await Promise.all([
    supabase.from("v_deals_operativo").select("vendedor_id, hubspot_id, como_llego, monto_atribuido_con_iva, cerrado_ganado")
      .eq("periodo_id", periodoId).not("monday_elemento_id", "is", null).eq("cerrado_ganado", true),
    supabase.from("hubspot_deals").select("vendedor_id, hubspot_id, monto_con_iva")
      .eq("periodo_id", periodoId).eq("cerrado_ganado", true),
    idsDeMarketing(),
  ]);

  const dealsCrudos = (dealsRes.data as Array<{ vendedor_id: string | null; hubspot_id: string; como_llego: string | null; monto_atribuido_con_iva: number | null }>) ?? [];

  // Un mismo (vendedor, hubspot_id) NUNCA debería tener más de una fila en
  // Monday -- una división real es entre DOS VENDEDORES DISTINTOS, cada
  // uno con su propia fila (ver caso CIE arriba). Cuando el mismo vendedor
  // + mismo hubspot_id aparece varias veces (visto en Mar: un negocio
  // capturado 6 veces con el mismo monto) es un item archivado/duplicado
  // que nunca se limpió -- se queda con una sola fila por combinación.
  type EntradaMonday = { monto: number; comoLlego: string | null };
  const mondayPorVendedor = new Map<string, Map<string, EntradaMonday>>();
  for (const d of dealsCrudos) {
    if (!d.vendedor_id || idsMkt.has(d.vendedor_id)) continue;
    const porNegocio = mondayPorVendedor.get(d.vendedor_id) ?? new Map<string, EntradaMonday>();
    if (!porNegocio.has(d.hubspot_id)) {
      porNegocio.set(d.hubspot_id, { monto: d.monto_atribuido_con_iva ?? 0, comoLlego: d.como_llego });
      mondayPorVendedor.set(d.vendedor_id, porNegocio);
    }
  }

  const hubspotRows = (hubspotDealsRes.data as Array<{ vendedor_id: string | null; hubspot_id: string; monto_con_iva: number | null }>) ?? [];
  const hubspotPorVendedor = new Map<string, Map<string, number>>();
  for (const r of hubspotRows) {
    if (!r.vendedor_id || idsMkt.has(r.vendedor_id)) continue;
    const porNegocio = hubspotPorVendedor.get(r.vendedor_id) ?? new Map<string, number>();
    porNegocio.set(r.hubspot_id, r.monto_con_iva ?? 0);
    hubspotPorVendedor.set(r.vendedor_id, porNegocio);
  }

  const vendedorIds = new Set([...mondayPorVendedor.keys(), ...hubspotPorVendedor.keys()]);
  const salida = new Map<string, ResultadoRealVendedor>();
  for (const vendedorId of vendedorIds) {
    const monday = mondayPorVendedor.get(vendedorId) ?? new Map<string, EntradaMonday>();
    const hubspot = hubspotPorVendedor.get(vendedorId) ?? new Map<string, number>();
    const negocios = new Set([...monday.keys(), ...hubspot.keys()]);

    let existentes = 0;
    let nuevos = 0;
    for (const hubspotId of negocios) {
      const enMonday = monday.get(hubspotId);
      const monto = enMonday ? enMonday.monto : (hubspot.get(hubspotId) ?? 0);
      const canal = (enMonday?.comoLlego ?? "").trim().toLowerCase();
      if (CANALES_CARTERA_EXISTENTE.has(canal)) existentes += monto; else nuevos += monto;
    }
    salida.set(vendedorId, { existentes, nuevos, resultado: existentes + nuevos, negocios: negocios.size });
  }
  return salida;
}

export async function reporteSemaforoComercial(periodoId: string): Promise<{ filas: FilaSemaforoComercial[]; total: FilaSemaforoComercial }> {
  const supabase = await createClient();

  const [metasRes, perfilesRes, resultados] = await Promise.all([
    supabase.from("metas_semaforo").select("*").eq("periodo_id", periodoId),
    supabase.from("profiles").select("id, nombre_corto"),
    resultadoRealPorVendedor(periodoId),
  ]);

  const metas = (metasRes.data as Array<{
    vendedor_id: string; existentes_verde: number; existentes_amarillo: number;
    nuevos_verde: number; nuevos_amarillo: number; punto_equilibrio: number;
  }>) ?? [];
  const nombresPorId = new Map((perfilesRes.data as Array<{ id: string; nombre_corto: string }> ?? []).map((p) => [p.id, p.nombre_corto]));

  const filas: FilaSemaforoComercial[] = metas.map((m) => {
    const r = resultados.get(m.vendedor_id) ?? { existentes: 0, nuevos: 0, resultado: 0 };
    const resultado = r.resultado;
    const objetivo = m.existentes_verde + m.nuevos_verde;
    return {
      vendedorId: m.vendedor_id,
      nombre: nombresPorId.get(m.vendedor_id) ?? "Sin asignar",
      existentesVerde: m.existentes_verde,
      existentesAmarillo: m.existentes_amarillo,
      resultadoExistentes: r.existentes,
      semaforoExistentes: semaforoDe(r.existentes, m.existentes_verde, m.existentes_amarillo),
      nuevosVerde: m.nuevos_verde,
      nuevosAmarillo: m.nuevos_amarillo,
      resultadoNuevos: r.nuevos,
      semaforoNuevos: semaforoDe(r.nuevos, m.nuevos_verde, m.nuevos_amarillo),
      restantePE: Math.max(0, m.punto_equilibrio - resultado),
      objetivo,
      puntoEquilibrio: m.punto_equilibrio,
      resultado,
      resta: objetivo - resultado,
    };
  });

  const suma = (f: (fila: FilaSemaforoComercial) => number) => filas.reduce((acc, fila) => acc + f(fila), 0);
  const resultadoTotal = suma((f) => f.resultado);
  const objetivoTotal = suma((f) => f.objetivo);
  const total: FilaSemaforoComercial = {
    vendedorId: "total",
    nombre: "Total Acumulado por Área Comercial",
    existentesVerde: suma((f) => f.existentesVerde),
    existentesAmarillo: suma((f) => f.existentesAmarillo),
    resultadoExistentes: suma((f) => f.resultadoExistentes),
    semaforoExistentes: semaforoDe(suma((f) => f.resultadoExistentes), suma((f) => f.existentesVerde), suma((f) => f.existentesAmarillo)),
    nuevosVerde: suma((f) => f.nuevosVerde),
    nuevosAmarillo: suma((f) => f.nuevosAmarillo),
    resultadoNuevos: suma((f) => f.resultadoNuevos),
    semaforoNuevos: semaforoDe(suma((f) => f.resultadoNuevos), suma((f) => f.nuevosVerde), suma((f) => f.nuevosAmarillo)),
    restantePE: suma((f) => f.restantePE),
    objetivo: objetivoTotal,
    puntoEquilibrio: suma((f) => f.puntoEquilibrio),
    resultado: resultadoTotal,
    resta: objetivoTotal - resultadoTotal,
  };

  return { filas, total };
}

/** Calcado de la función SQL public.semaforo_meta_pe() -- misma regla, en JS. */
export function semaforoMetaPe(venta: number | null, objetivo: number | null, pe: number | null): Semaforo {
  if (venta == null || !objetivo) return "sin_dato";
  if (venta >= objetivo) return "verde";
  if (pe != null) return venta >= pe ? "amarillo" : "rojo";
  const pct = (venta / objetivo) * 100;
  if (pct >= 80) return "amarillo";
  if (pct >= 50) return "naranja";
  return "rojo";
}

/**
 * Aplica el Resultado real (mismo criterio del Semáforo Maestro: el mayor
 * entre Monday deduplicado y el oficial de HubSpot) sobre las filas de
 * v_kpi_vendedor que alimentan la Comparativa de desempeño -- para que
 * las dos tablas de /maestro nunca muestren un número distinto para el
 * mismo vendedor. Si un vendedor no tiene fila en `metas_semaforo` para
 * el periodo, se deja tal cual venía (sin objetivo de 3 niveles que usar).
 */
export async function aplicarResultadoRealAComparativa(filas: KpiVendedor[], periodoId: string): Promise<KpiVendedor[]> {
  const supabase = await createClient();
  const [resultados, metasRes] = await Promise.all([
    resultadoRealPorVendedor(periodoId),
    supabase.from("metas_semaforo").select("vendedor_id, existentes_verde, nuevos_verde, punto_equilibrio").eq("periodo_id", periodoId),
  ]);
  const metasPorVendedor = new Map(
    (metasRes.data as Array<{ vendedor_id: string; existentes_verde: number; nuevos_verde: number; punto_equilibrio: number }> ?? [])
      .map((m) => [m.vendedor_id, m]),
  );

  return filas.map((f) => {
    const r = resultados.get(f.vendedor_id);
    const meta = metasPorVendedor.get(f.vendedor_id);
    if (!r || !meta) return f;

    const objetivo = meta.existentes_verde + meta.nuevos_verde;
    return {
      ...f,
      venta_existentes_iva: r.existentes,
      venta_nuevos_iva: r.nuevos,
      venta_total_iva: r.resultado,
      objetivo_total: objetivo,
      objetivo_pe: meta.punto_equilibrio,
      objetivo_confirmado: true,
      cumplimiento_pct: objetivo > 0 ? Math.round((r.resultado / objetivo) * 1000) / 10 : null,
      semaforo: semaforoMetaPe(r.resultado, objetivo, meta.punto_equilibrio),
      pct_existentes: r.resultado > 0 ? Math.round((r.existentes / r.resultado) * 1000) / 10 : null,
    };
  });
}

export interface FilaComparativoAnual {
  mes: number;
  etiquetaMes: string;
  venta2025SinIva: number | null;
  venta2025ConIva: number | null;
  venta2026SinIva: number | null;
  venta2026ConIva: number | null;
  variacionPct: number | null;
  metaMesConIva: number | null;
  cumplimientoMesPct: number | null;
}

export interface MetaAnual {
  anio: number;
  objetivoIva: number;
  metaAFechaIva: number | null;
  acumuladoIva: number;
  avancePct: number;
  faltanteIva: number;
  corteEtiqueta: string;
  notas: string | null;
  /** "conciliacion" = cifras del motor de conciliación HubSpot × Monday × Odoo (§8.13); "sincronizacion" = cálculo anterior */
  fuente: "conciliacion" | "sincronizacion";
  /** Cumplimiento contra la meta ANUAL completa (solo con conciliación) */
  cumplimientoAnualPct: number | null;
  /** Fecha (CDMX, AAAA-MM-DD) de la última actualización de HubSpot que alimenta la conciliación */
  actualizadoEtiqueta?: string | null;
}

export interface FilaVentaVendedorAnual {
  vendedorId: string;
  nombre: string;
  ventaSinIva: number;
  ventaConIva: number;
  pctParticipacion: number;
}

export interface ComparativoVentas {
  filas: FilaComparativoAnual[];
  meta: MetaAnual | null;
  porVendedor: FilaVentaVendedorAnual[];
}

const MESES_CORTOS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

/**
 * Ventas Totales Comparativo (2026 vs. 2025) + Meta Anual -- Dashboard
 * Maestro. 2025 no está sincronizado en este dashboard (arrancó en
 * 2026); ambos años viven como snapshot manual en
 * `ventas_historico_mensual` (2025 = cifra fija que dio Pris, 2026 =
 * HubSpot). Con IVA = ×1.16 sobre el sin IVA guardado.
 */
export async function comparativoVentasAnual(): Promise<ComparativoVentas> {
  const supabase = await createClient();

  const [historicoRes, metaRes, porVendedorRes, perfilesRes] = await Promise.all([
    supabase.from("ventas_historico_mensual").select("anio, mes, venta_sin_iva, meta_con_iva"),
    supabase.from("metas_anuales").select("*").order("anio", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("ventas_vendedor_anual").select("vendedor_id, anio, venta_sin_iva, mes_congelado_hasta"),
    supabase.from("profiles").select("id, nombre_corto"),
  ]);

  const historico = (historicoRes.data as Array<{ anio: number; mes: number; venta_sin_iva: number; meta_con_iva: number | null }>) ?? [];

  // Regla 2.2 de DOCUMENTACION_MAESTRA.md: "No existe (ni debe volver a
  // existir) un monto congelado indefinidamente -- todo se recalcula en
  // cada sincronización". Antes se recalculaba en vivo SOLO el mes en
  // curso, y el resto se quedaba con la foto guardada en
  // ventas_historico_mensual -- eso hacía que un mes recién cerrado (ej.
  // septiembre) se congelara con un número viejo e incompleto en cuanto
  // dejaba de ser "el mes actual", en vez de con su total real y final.
  // Fix: se recalcula en vivo CADA carga, para todo mes desde que el
  // pipeline de sincronización tiene cobertura completa (ver Sección 5.2)
  // hasta el mes en curso -- nunca se vuelve a congelar. Antes de ese mes
  // (julio/agosto 2026 y todo 2025) el pipeline de Monday no tiene
  // cobertura completa hacia atrás, así que esos sí se quedan con el monto
  // confirmado a mano -- es la única excepción documentada, no una
  // decisión nueva.
  const PRIMER_MES_COBERTURA_COMPLETA = { anio: 2026, mes: 9 };
  const { anio: anioActual, mes: mesActual } = fechaHoyCDMX();

  // Conciliación comercial (§8.13): cuando hay un corte cargado, la venta
  // mensual del año del corte sale del motor de conciliación HubSpot ×
  // Monday × Odoo -- la misma base que /conciliacion y que el documento de
  // auditoría -- en lugar de la foto manual + el recálculo por vendedor.
  const conciliacion = await cargarConciliacion().catch(() => null);
  const anioConciliado = conciliacion?.resultado.anio ?? null;

  const mesesPorRecalcular: Array<{ anio: number; mes: number }> = [];
  for (let anio = PRIMER_MES_COBERTURA_COMPLETA.anio; anio <= anioActual; anio++) {
    if (anio === anioConciliado) continue;
    const mesInicio = anio === PRIMER_MES_COBERTURA_COMPLETA.anio ? PRIMER_MES_COBERTURA_COMPLETA.mes : 1;
    const mesFin = anio === anioActual ? mesActual : 12;
    for (let mes = mesInicio; mes <= mesFin; mes++) mesesPorRecalcular.push({ anio, mes });
  }

  const resultadosPorMes = await Promise.all(
    mesesPorRecalcular.map(async ({ anio, mes }) => ({
      anio,
      mes,
      resultados: await resultadoRealPorVendedor(`${anio}-${String(mes).padStart(2, "0")}`),
    })),
  );

  for (const { anio, mes, resultados } of resultadosPorMes) {
    const totalConIva = Array.from(resultados.values()).reduce((acc, r) => acc + r.resultado, 0);
    if (totalConIva <= 0) continue;
    const ventaSinIvaLive = Math.round((totalConIva / 1.16) * 100) / 100;
    const idx = historico.findIndex((h) => h.anio === anio && h.mes === mes);
    if (idx >= 0) historico[idx] = { ...historico[idx], venta_sin_iva: ventaSinIvaLive };
    else historico.push({ anio, mes, venta_sin_iva: ventaSinIvaLive, meta_con_iva: null });
  }

  if (conciliacion) {
    const r = conciliacion.resultado;
    const mesCorte = Number(r.corte.slice(5, 7));
    for (const fm of r.meses) {
      if (fm.mes > mesCorte) continue;
      const idx = historico.findIndex((h) => h.anio === r.anio && h.mes === fm.mes);
      const fila = { anio: r.anio, mes: fm.mes, venta_sin_iva: fm.totalSinIva, meta_con_iva: fm.metaConIva };
      if (idx >= 0) historico[idx] = fila;
      else historico.push(fila);
    }
  }

  const porAnioMes = new Map(historico.map((h) => [`${h.anio}-${h.mes}`, h.venta_sin_iva]));

  const metaPorAnioMes = new Map(historico.filter((h) => h.meta_con_iva != null).map((h) => [`${h.anio}-${h.mes}`, h.meta_con_iva as number]));

  const filas: FilaComparativoAnual[] = Array.from({ length: 12 }, (_, i) => {
    const mes = i + 1;
    const v2025 = porAnioMes.get(`2025-${mes}`) ?? null;
    const v2026 = porAnioMes.get(`2026-${mes}`) ?? null;
    const metaMes = metaPorAnioMes.get(`2026-${mes}`) ?? null;
    const venta2026ConIva = v2026 ? v2026 * 1.16 : null;
    return {
      mes,
      etiquetaMes: MESES_CORTOS[i],
      venta2025SinIva: v2025,
      venta2025ConIva: v2025 != null ? v2025 * 1.16 : null,
      venta2026SinIva: v2026,
      venta2026ConIva,
      variacionPct: v2025 != null && v2026 != null && v2025 > 0 ? ((v2026 - v2025) / v2025) * 100 : null,
      metaMesConIva: metaMes,
      cumplimientoMesPct: venta2026ConIva && metaMes ? (venta2026ConIva / metaMes) * 100 : null,
    };
  });

  const m = metaRes.data as {
    anio: number; objetivo_iva: number; corte_periodo_id: string; notas: string | null;
  } | null;

  // El acumulado se calcula EN VIVO sumando los meses de ventas_historico_
  // mensual del año de la meta (× 1.16) -- no se usa metas_anuales.
  // acumulado_iva: ese campo es un snapshot fijo (quedó pegado en el corte
  // de julio, nunca se actualizó) y Pris confirmó que el acumulado real
  // debe reflejar los meses ya corregidos hasta el más reciente con datos.
  const mesesDelAnio = m ? historico.filter((h) => h.anio === m.anio) : [];
  const acumuladoSinIva = mesesDelAnio.reduce((acc, h) => acc + h.venta_sin_iva, 0);
  const acumuladoIva = Math.round(acumuladoSinIva * 1.16 * 100) / 100;
  // > 0, no solo "existe la fila": meses futuros pueden tener una fila con
  // venta_sin_iva=0 (para poder guardarles su meta ya de una vez, antes de
  // que cierren) -- eso no cuenta como "mes con datos reales".
  const ultimoMesConDato = mesesDelAnio.reduce((max, h) => (h.venta_sin_iva > 0 ? Math.max(max, h.mes) : max), 0);

  // "Llevamos" compara contra la META ACUMULADA A LA FECHA (suma de las
  // metas mensuales de los meses ya transcurridos, que Pris ajusta mes a
  // mes -- no son parejas), no contra la meta anual completa: no tendría
  // sentido medir septiembre contra los 12 meses del año antes de que
  // termine. Si algún mes no tiene meta capturada todavía, esa meta
  // acumulada queda null y se usa la meta anual completa como respaldo.
  const metasDelAnioTranscurrido = mesesDelAnio.filter((h) => h.mes <= ultimoMesConDato);
  const faltaAlgunaMeta = metasDelAnioTranscurrido.some((h) => h.meta_con_iva == null);
  const metaAFechaIva = !faltaAlgunaMeta
    ? metasDelAnioTranscurrido.reduce((acc, h) => acc + (h.meta_con_iva ?? 0), 0)
    : null;
  const metaParaAvance = metaAFechaIva ?? m?.objetivo_iva ?? 0;

  const rc = conciliacion && m && conciliacion.resultado.anio === m.anio ? conciliacion.resultado : null;
  const meta: MetaAnual | null = rc ? {
    anio: rc.anio,
    objetivoIva: rc.anual.metaAnualConIva,
    metaAFechaIva: rc.anual.metaAcumuladaConIva,
    acumuladoIva: rc.anual.totalConIva,
    avancePct: rc.anual.cumplimientoAcumuladoPct,
    faltanteIva: rc.anual.faltanteConIva,
    corteEtiqueta: rc.corte,
    notas: m!.notas,
    fuente: "conciliacion",
    cumplimientoAnualPct: rc.anual.cumplimientoPct,
    actualizadoEtiqueta: conciliacion?.fotoHubspot ? fechaCalendarioCDMX(conciliacion.fotoHubspot) : null,
  } : m ? {
    anio: m.anio,
    objetivoIva: m.objetivo_iva,
    metaAFechaIva,
    acumuladoIva,
    avancePct: metaParaAvance > 0 ? (acumuladoIva / metaParaAvance) * 100 : 0,
    faltanteIva: m.objetivo_iva - acumuladoIva,
    corteEtiqueta: ultimoMesConDato > 0 ? `${m.anio}-${String(ultimoMesConDato).padStart(2, "0")}` : m.corte_periodo_id,
    notas: m.notas,
    fuente: "sincronizacion",
    cumplimientoAnualPct: null,
  } : null;

  const nombresPorId = new Map((perfilesRes.data as Array<{ id: string; nombre_corto: string }> ?? []).map((p) => [p.id, p.nombre_corto]));
  const anioVendedor = m?.anio ?? anioActual;
  const filasVendedorCongelado = (porVendedorRes.data as Array<{ vendedor_id: string; anio: number; venta_sin_iva: number; mes_congelado_hasta: number | null }> ?? [])
    .filter((v) => v.anio === anioVendedor);

  // El Desglose por vendedor se congelaba en una sola foto anual y nunca se
  // volvía a tocar, mientras Ventas Totales sí recalculaba el mes en curso
  // en vivo -- eso generó una disparidad real ($1,700,116.88, detectada y
  // conciliada el 2026-09-24). Ahora `venta_sin_iva` es SOLO lo congelado
  // hasta el `mes_congelado_hasta` DE CADA VENDEDOR; cualquier mes posterior
  // (hasta el mes en curso) se suma en vivo con resultadoRealPorVendedor(),
  // igual que ya hace Ventas Totales -- así los dos módulos nunca se vuelven
  // a desalinear, incluso si algún vendedor se congela en un mes distinto.
  const mesCongeladoPorVendedor = new Map(
    filasVendedorCongelado.map((v) => [v.vendedor_id, v.mes_congelado_hasta ?? (anioVendedor === anioActual ? mesActual : 12)]),
  );
  const mesesFaltantesIds = anioVendedor === anioActual
    ? Array.from({ length: mesActual }, (_, i) => i + 1)
      .filter((mes) => filasVendedorCongelado.some((v) => mes > (mesCongeladoPorVendedor.get(v.vendedor_id) ?? mesActual)))
      .map((mes) => `${anioVendedor}-${String(mes).padStart(2, "0")}`)
    : [];
  const resultadosMesesFaltantes = await Promise.all(
    mesesFaltantesIds.map(async (id) => ({ mes: Number(id.split("-")[1]), resultados: await resultadoRealPorVendedor(id) })),
  );
  const liveConIvaPorVendedor = new Map<string, number>();
  for (const { mes, resultados } of resultadosMesesFaltantes) {
    for (const [vendedorId, r] of resultados) {
      if (mes <= (mesCongeladoPorVendedor.get(vendedorId) ?? mesActual)) continue;
      liveConIvaPorVendedor.set(vendedorId, (liveConIvaPorVendedor.get(vendedorId) ?? 0) + r.resultado);
    }
  }

  const filasVendedor = filasVendedorCongelado.map((v) => {
    const liveConIva = liveConIvaPorVendedor.get(v.vendedor_id) ?? 0;
    return { vendedor_id: v.vendedor_id, venta_sin_iva: v.venta_sin_iva + liveConIva / 1.16 };
  });
  const totalVendedorConIva = filasVendedor.reduce((acc, v) => acc + v.venta_sin_iva * 1.16, 0);
  const porVendedor: FilaVentaVendedorAnual[] = filasVendedor
    .map((v) => {
      const ventaConIva = Math.round(v.venta_sin_iva * 1.16 * 100) / 100;
      return {
        vendedorId: v.vendedor_id,
        nombre: nombresPorId.get(v.vendedor_id) ?? "Sin asignar",
        ventaSinIva: v.venta_sin_iva,
        ventaConIva,
        pctParticipacion: totalVendedorConIva > 0 ? Math.round((ventaConIva / totalVendedorConIva) * 10000) / 100 : 0,
      };
    })
    .sort((a, b) => b.ventaConIva - a.ventaConIva);

  return { filas, meta, porVendedor };
}

/* ------------------------------------------------------------------ */
/* Alertas de higiene y auditoría comercial (HubSpot vs. Monday)        */
/* ------------------------------------------------------------------ */

export interface AlertaAuditoria {
  tipo: "ganado_sin_monday" | "monday_sin_canal" | "sin_atencion";
  hubspot_id: string;
  vendedor_id: string | null;
  nombre: string | null;
  monto_con_iva: number | null;
  mensaje: string;
  /** Empresa/correo/producto/canal -- capturados en Monday, casi siempre vacíos para negocios abiertos (Monday solo registra tratos GANADOS). */
  empresa: string | null;
  correo_cliente: string | null;
  productos: string | null;
  canal: string | null;
}

/** Negocios ganados en HubSpot que nunca se registraron en el tablero de Monday. */
async function ganadosSinMonday(
  supabase: Awaited<ReturnType<typeof createClient>>, periodoId: string, vendedorId: string | undefined,
  mapaVendedores: Map<string, string>,
): Promise<AlertaAuditoria[]> {
  let q = supabase.from("hubspot_deals")
    .select("hubspot_id, nombre, monto_con_iva, vendedor_id")
    .eq("periodo_id", periodoId)
    .eq("cerrado_ganado", true);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data: ganados } = await q.limit(1000);
  const filas = (ganados as Array<{ hubspot_id: string; nombre: string | null; monto_con_iva: number | null; vendedor_id: string | null }>) ?? [];
  if (filas.length === 0) return [];

  const ids = filas.map((d) => d.hubspot_id);
  const { data: enMonday } = await supabase.from("monday_cierres").select("hubspot_id").in("hubspot_id", ids);
  const registrados = new Set(((enMonday as Array<{ hubspot_id: string }>) ?? []).map((m) => m.hubspot_id));

  return filas
    .filter((d) => !registrados.has(d.hubspot_id))
    .map((d) => {
      const vendedor = d.vendedor_id ? mapaVendedores.get(d.vendedor_id) ?? "Sin asignar" : "Sin asignar";
      const negocio = d.nombre ?? `#${d.hubspot_id}`;
      return {
        tipo: "ganado_sin_monday" as const,
        hubspot_id: d.hubspot_id,
        vendedor_id: d.vendedor_id,
        nombre: d.nombre,
        monto_con_iva: d.monto_con_iva,
        mensaje: `${vendedor}: el trato "${negocio}" por ${dinero(d.monto_con_iva)} no ha sido cargado a Monday.`,
        // Sin fila en Monday todavía -- por eso está en esta alerta. No hay empresa/correo/producto/canal que mostrar hasta que se capture.
        empresa: null,
        correo_cliente: null,
        productos: null,
        canal: null,
      };
    });
}

/** Negocios que sí están en Monday pero sin la columna "¿Cómo llegó?" capturada. */
async function mondaySinCanal(
  supabase: Awaited<ReturnType<typeof createClient>>, periodoId: string, vendedorId: string | undefined,
  mapaVendedores: Map<string, string>,
): Promise<AlertaAuditoria[]> {
  // Se traen TODAS las filas de Monday del periodo (no solo las que ya
  // vienen sin canal): un mismo hubspot_id puede tener más de un item en
  // Monday -- uno real y capturado, y una copia archivada/vacía que nunca
  // se purgó (visto antes con Mar, mismo caso aquí con Gaby). Si CUALQUIERA
  // de las filas de ese negocio sí trae el canal, no debe salir en esta
  // alerta aunque exista una copia vieja en blanco.
  let q = supabase.from("v_deals_operativo")
    .select("hubspot_id, vendedor_id, empresa, correo_cliente, productos, monto_atribuido_con_iva, monday_elemento_id, como_llego")
    .eq("periodo_id", periodoId)
    .not("monday_elemento_id", "is", null);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.limit(2000);

  const filas = (data as Array<{
    hubspot_id: string; vendedor_id: string | null; empresa: string | null; correo_cliente: string | null;
    productos: string | null; monto_atribuido_con_iva: number | null; como_llego: string | null;
  }>) ?? [];

  const tieneCanalPorHubspotId = new Set(filas.filter((f) => f.como_llego).map((f) => f.hubspot_id));
  const vistos = new Set<string>();
  const sinCanal = filas.filter((f) => {
    if (f.como_llego || tieneCanalPorHubspotId.has(f.hubspot_id)) return false;
    if (vistos.has(f.hubspot_id)) return false;
    vistos.add(f.hubspot_id);
    return true;
  });

  return sinCanal.map((r) => {
    const vendedor = r.vendedor_id ? mapaVendedores.get(r.vendedor_id) ?? "Sin asignar" : "Sin asignar";
    const empresa = r.empresa ?? `#${r.hubspot_id}`;
    return {
      tipo: "monday_sin_canal" as const,
      hubspot_id: r.hubspot_id,
      vendedor_id: r.vendedor_id,
      nombre: r.empresa,
      monto_con_iva: r.monto_atribuido_con_iva,
      mensaje: `${vendedor}: el registro de "${empresa}" en Monday no tiene definido el canal ("¿Cómo llegó?").`,
      empresa: r.empresa,
      correo_cliente: r.correo_cliente,
      productos: r.productos,
      // Justo lo que falta -- por diseño null en esta alerta específica.
      canal: null,
    };
  });
}

/**
 * Negocios abiertos en etapa activa sin NINGUNA nota/llamada/tarea/reunión
 * real en `diasUmbral` días -- un cambio de etapa no cuenta como atención.
 * Acumulativo a propósito -- NO se filtra por periodo_id: un negocio
 * abandonado desde un mes anterior sigue siendo urgente hoy.
 */
async function sinAtencion(
  supabase: Awaited<ReturnType<typeof createClient>>, vendedorId: string | undefined,
  mapaVendedores: Map<string, string>, diasUmbral: number,
): Promise<AlertaAuditoria[]> {
  let q = supabase.from("v_deal_actividad").select("*");
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.limit(2000);

  const filasBase = (data as Array<{
    hubspot_id: string; nombre: string | null; monto_con_iva: number | null; empresa: string | null;
    etapa_actual: string; vendedor_id: string | null; ultima_actividad_engagement: string | null;
  }>) ?? [];

  const ahora = Date.now();
  const candidatos = filasBase
    .filter((f) => etapaInfo(f.etapa_actual)?.resultado === "abierto")
    .map((f) => {
      // Sin ninguna actividad jamás: se ordena como "el más urgente de todos", pero como un
      // número finito, no Infinity -- restar dos Infinity da NaN y descompone el sort.
      const dias = f.ultima_actividad_engagement == null
        ? Number.MAX_SAFE_INTEGER
        : Math.floor((ahora - new Date(f.ultima_actividad_engagement).getTime()) / 86_400_000);
      return { ...f, dias };
    })
    .filter((f) => f.dias >= diasUmbral)
    .sort((a, b) => b.dias - a.dias);

  if (candidatos.length === 0) return [];

  // Producto/canal solo existen en Monday (casi nunca tiene fila para un
  // negocio TODAVÍA abierto, pero se cruza por si acaso). El correo
  // prioriza el Contacto real de HubSpot -- Monday es el respaldo.
  const [{ data: mondayRows }, mapaCorreoContacto] = await Promise.all([
    supabase.from("monday_cierres").select("hubspot_id, correo_cliente, productos, como_llego")
      .in("hubspot_id", candidatos.map((f) => f.hubspot_id)),
    correoDeContactoPorDeal(supabase, candidatos.map((f) => f.hubspot_id)),
  ]);
  const mapaMonday = new Map((
    (mondayRows as Array<{ hubspot_id: string; correo_cliente: string | null; productos: string | null; como_llego: string | null }>) ?? []
  ).map((m) => [m.hubspot_id, m]));

  return candidatos.map((f) => {
    const vendedor = f.vendedor_id ? mapaVendedores.get(f.vendedor_id) ?? "Sin asignar" : "Sin asignar";
    const negocio = f.nombre ?? `#${f.hubspot_id}`;
    const monday = mapaMonday.get(f.hubspot_id);
    return {
      tipo: "sin_atencion" as const,
      hubspot_id: f.hubspot_id,
      vendedor_id: f.vendedor_id,
      nombre: f.nombre,
      monto_con_iva: f.monto_con_iva,
      mensaje: `Sin información suficiente: "${negocio}" (${vendedor}) no muestra notas, tareas ni reuniones ${f.dias === Number.MAX_SAFE_INTEGER ? "registradas en HubSpot" : `en ${f.dias} días`}. Los correos se sincronizan solo desde el 1 de octubre, así que para fechas anteriores no se puede confirmar falta de seguimiento -- valida en HubSpot.`,
      empresa: f.empresa,
      correo_cliente: mapaCorreoContacto.get(f.hubspot_id) ?? monday?.correo_cliente ?? null,
      productos: monday?.productos ?? null,
      canal: monday?.como_llego ?? null,
    };
  });
}

/**
 * Alertas de higiene y auditoría comercial: cruza HubSpot contra Monday y
 * la actividad real registrada, para convertir huecos de captura en
 * pendientes concretos en vez de dejarlos como una métrica pasiva.
 */
export async function alertasHigiene(periodoId: string, vendedorId?: string, diasSinAtencion = 5): Promise<AlertaAuditoria[]> {
  const supabase = await createClient();
  const personas = await vendedores();
  const mapaVendedores = new Map(personas.map((p) => [p.id, p.nombre_corto]));

  const [ganados, sinCanal, abandonados] = await Promise.all([
    ganadosSinMonday(supabase, periodoId, vendedorId, mapaVendedores),
    mondaySinCanal(supabase, periodoId, vendedorId, mapaVendedores),
    sinAtencion(supabase, vendedorId, mapaVendedores, diasSinAtencion),
  ]);

  return [...ganados, ...sinCanal, ...abandonados]
    .sort((a, b) => (b.monto_con_iva ?? 0) - (a.monto_con_iva ?? 0));
}

/* ------------------------------------------------------------------ */
/* Semana pasada / próxima semana (calendario S1-S4 real, no cortes de  */
/* fecha inventados)                                                    */
/* ------------------------------------------------------------------ */

export interface RangoSemana { periodo_id: string; semana: number; inicio: string; fin: string }

/** Semana que contiene hoy, y sus vecinas -- cruza de un periodo a otro sin problema porque se ordena por fecha, no por periodo_id. */
async function semanaActualYVecinas(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<{ pasada: RangoSemana | null; siguiente: RangoSemana | null }> {
  const { data } = await supabase.from("periodo_semanas").select("periodo_id, semana, inicio, fin").order("inicio", { ascending: true });
  const filas = (data as RangoSemana[]) ?? [];
  const hoy = hoyCDMX();
  const idx = filas.findIndex((f) => f.inicio <= hoy && hoy <= f.fin);
  if (idx === -1) return { pasada: null, siguiente: null };
  return { pasada: filas[idx - 1] ?? null, siguiente: filas[idx + 1] ?? null };
}

export interface ProductoSemana {
  producto: string;
  deals: number;
  monto_con_iva: number;
}

/** Productos/servicios ganados la semana pasada (fecha_cierre real de HubSpot), cruzados con el producto de Monday. */
export async function productosSemanaPasada(vendedorId?: string): Promise<{ rango: RangoSemana | null; filas: ProductoSemana[] }> {
  const supabase = await createClient();
  const { pasada } = await semanaActualYVecinas(supabase);
  if (!pasada) return { rango: null, filas: [] };

  let q = supabase.from("hubspot_deals")
    .select("hubspot_id, monto_con_iva")
    .eq("cerrado_ganado", true)
    .gte("fecha_cierre", pasada.inicio)
    .lte("fecha_cierre", `${pasada.fin}T23:59:59`);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data: deals } = await q.limit(1000);
  const filas = (deals as Array<{ hubspot_id: string; monto_con_iva: number | null }>) ?? [];
  if (filas.length === 0) return { rango: pasada, filas: [] };

  const { data: mondayRows } = await supabase.from("monday_cierres").select("hubspot_id, productos").in("hubspot_id", filas.map((d) => d.hubspot_id));
  const mapaProductos = new Map(((mondayRows as Array<{ hubspot_id: string; productos: string | null }>) ?? []).map((m) => [m.hubspot_id, m.productos]));

  const mapa = new Map<string, { deals: number; monto: number }>();
  for (const d of filas) {
    const producto = mapaProductos.get(d.hubspot_id) ?? "Sin producto capturado en Monday";
    const cur = mapa.get(producto) ?? { deals: 0, monto: 0 };
    cur.deals += 1;
    cur.monto += d.monto_con_iva ?? 0;
    mapa.set(producto, cur);
  }

  return {
    rango: pasada,
    filas: [...mapa.entries()]
      .map(([producto, v]) => ({ producto, deals: v.deals, monto_con_iva: v.monto }))
      .sort((a, b) => b.monto_con_iva - a.monto_con_iva),
  };
}

export interface DealProyectado {
  hubspot_id: string;
  nombre: string | null;
  monto_con_iva: number | null;
  vendedor_id: string | null;
  etapa_actual: string;
  fecha_cierre: string | null;
}

/** Negocios abiertos en Cotización/Seguimiento 3/4 (etapa VIGENTE, no la de hubspot_deals) con fecha de cierre estimada la próxima semana. */
export async function proyeccionProximaSemana(vendedorId?: string): Promise<{ rango: RangoSemana | null; filas: DealProyectado[] }> {
  const supabase = await createClient();
  const { siguiente } = await semanaActualYVecinas(supabase);
  if (!siguiente) return { rango: null, filas: [] };

  const ETAPAS_PROYECTABLES = ["45202792", "1310311997", "1310311998"]; // Cotización, Seguimiento 3, Seguimiento 4
  let q = supabase.from("v_deal_etapa_actual")
    .select("hubspot_id, vendedor_id, nombre, monto_con_iva, etapa_actual")
    .in("etapa_actual", ETAPAS_PROYECTABLES);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data: abiertos } = await q.limit(1000);
  const candidatos = (abiertos as Omit<DealProyectado, "fecha_cierre">[]) ?? [];
  if (candidatos.length === 0) return { rango: siguiente, filas: [] };

  const { data: deals } = await supabase.from("hubspot_deals").select("hubspot_id, fecha_cierre")
    .in("hubspot_id", candidatos.map((d) => d.hubspot_id))
    .gte("fecha_cierre", siguiente.inicio)
    .lte("fecha_cierre", `${siguiente.fin}T23:59:59`);
  const fechaPorId = new Map(((deals as Array<{ hubspot_id: string; fecha_cierre: string | null }>) ?? []).map((d) => [d.hubspot_id, d.fecha_cierre]));

  return {
    rango: siguiente,
    filas: candidatos
      .filter((d) => fechaPorId.has(d.hubspot_id))
      .map((d) => ({ ...d, fecha_cierre: fechaPorId.get(d.hubspot_id) ?? null }))
      .sort((a, b) => (b.monto_con_iva ?? 0) - (a.monto_con_iva ?? 0)),
  };
}

/* ------------------------------------------------------------------ */
/* Suite de analítica de ventas -- Mensual vs. Trimestral               */
/* ------------------------------------------------------------------ */

export type VistaTiempo = "mensual" | "trimestral";

/**
 * PostgREST manda los filtros .in(...) en el query string de un GET -- con
 * un trimestre completo (mil y pico deals) esa lista puede pasarse de largo
 * y fallar con una URL demasiado larga. Se parte en lotes chicos y se junta
 * el resultado, en vez de mandar un solo .in() con todo.
 */
async function porLotes<R>(ids: string[], tamano: number, fn: (lote: string[]) => Promise<R[]>): Promise<R[]> {
  const resultados: R[] = [];
  for (let i = 0; i < ids.length; i += tamano) {
    resultados.push(...(await fn(ids.slice(i, i + tamano))));
  }
  return resultados;
}

/**
 * Un mes -> [ese periodo]. Un trimestre -> los 3 periodos del mismo año y
 * trimestre calendario (jul-ago-sep, etc.), sin importar si el periodo
 * elegido es el primero, segundo o tercer mes de ese trimestre.
 */
async function resolverPeriodoIds(
  supabase: Awaited<ReturnType<typeof createClient>>, periodoId: string, vista: VistaTiempo,
): Promise<string[]> {
  if (vista === "mensual") return [periodoId];

  const { data: base } = await supabase.from("periodos").select("anio, mes").eq("id", periodoId).maybeSingle();
  if (!base) return [periodoId];

  const trimestre = Math.ceil(base.mes / 3);
  const mesInicio = (trimestre - 1) * 3 + 1;
  const { data } = await supabase.from("periodos").select("id")
    .eq("anio", base.anio).gte("mes", mesInicio).lte("mes", mesInicio + 2);
  const ids = ((data as Array<{ id: string }>) ?? []).map((p) => p.id);
  return ids.length > 0 ? ids : [periodoId];
}

/**
 * Traduce periodoIds (1 mes o los 3 de un trimestre) a un rango de fechas
 * real, usando la ventana kpi_4_semanas -- la misma que usa periodo_de() al
 * asignarle periodo_id a un deal en la ingesta, para que "estar en el
 * periodo" signifique lo mismo para deals que para engagements.
 */
async function resolverRangoFechas(
  supabase: Awaited<ReturnType<typeof createClient>>, periodoIds: string[],
): Promise<{ inicio: string; fin: string } | null> {
  const { data } = await supabase.from("periodos").select("kpi_inicio, kpi_fin").in("id", periodoIds);
  const filas = (data as Array<{ kpi_inicio: string; kpi_fin: string }>) ?? [];
  if (filas.length === 0) return null;
  return {
    inicio: filas.reduce((min, f) => (f.kpi_inicio < min ? f.kpi_inicio : min), filas[0].kpi_inicio),
    fin: filas.reduce((max, f) => (f.kpi_fin > max ? f.kpi_fin : max), filas[0].kpi_fin),
  };
}

export interface ActividadPorTipo { tipo: string; total: number }

/**
 * Actividades de HubSpot por tipo, del/los periodo(s) elegido(s).
 * Filtra `hubspot_engagements` directo por vendedor_id (el owner real de la
 * actividad) y por fecha -- NO por deal_id_ref. Filtrar solo por deal
 * descartaba toda actividad registrada a nivel de contacto o empresa en
 * HubSpot, que nunca llega a tener deal_id_ref: por eso vendedores con
 * cientos de interacciones reales mostraban 0 aquí.
 */
export async function actividadesPorTipo(periodoId: string, vista: VistaTiempo, vendedorId?: string): Promise<ActividadPorTipo[]> {
  const supabase = await createClient();
  const periodoIds = await resolverPeriodoIds(supabase, periodoId, vista);
  const rango = await resolverRangoFechas(supabase, periodoIds);
  if (!rango) return [];

  let q = supabase.from("hubspot_engagements").select("tipo")
    .gte("fecha", `${rango.inicio}T00:00:00`).lte("fecha", `${rango.fin}T23:59:59`);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.limit(20_000);
  const filas = (data as Array<{ tipo: string }>) ?? [];

  const conteo = new Map<string, number>();
  for (const r of filas) conteo.set(r.tipo, (conteo.get(r.tipo) ?? 0) + 1);

  // Los tipos se guardan en minúscula en hubspot_engagements.tipo (check
  // constraint de la migración 008/009) -- HubSpot los expone en mayúscula
  // (NOTE/CALL/TASK/MEETING/EMAIL) pero la ingesta ya los normaliza.
  const ETIQUETA: Record<string, string> = { call: "Llamada", email: "Correo enviado", meeting: "Reunión", note: "Nota", task: "Tarea" };
  return Object.entries(ETIQUETA)
    .map(([tipo, etiqueta]) => ({ tipo: etiqueta, total: conteo.get(tipo) ?? 0 }))
    .sort((a, b) => b.total - a.total);
}

export interface TareasPorEstado {
  vendedor_id: string | null;
  completadas: number;
  sin_iniciar: number;
}

/** Tareas de HubSpot terminadas vs. sin iniciar, por vendedor, del/los periodo(s). Mismo fix que actividadesPorTipo: por vendedor_id + fecha, no por deal_id_ref. */
export async function tareasPorEstado(periodoId: string, vista: VistaTiempo, vendedorId?: string): Promise<TareasPorEstado[]> {
  const supabase = await createClient();
  const periodoIds = await resolverPeriodoIds(supabase, periodoId, vista);
  const rango = await resolverRangoFechas(supabase, periodoIds);
  if (!rango) return [];

  let q = supabase.from("hubspot_engagements").select("vendedor_id, estado").eq("tipo", "task")
    .gte("fecha", `${rango.inicio}T00:00:00`).lte("fecha", `${rango.fin}T23:59:59`);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.limit(20_000);
  const filas = (data as Array<{ vendedor_id: string | null; estado: string | null }>) ?? [];

  const mapa = new Map<string | null, { completadas: number; sin_iniciar: number }>();
  for (const r of filas) {
    const cur = mapa.get(r.vendedor_id) ?? { completadas: 0, sin_iniciar: 0 };
    if (r.estado === "COMPLETED") cur.completadas += 1; else cur.sin_iniciar += 1;
    mapa.set(r.vendedor_id, cur);
  }
  return [...mapa.entries()]
    .map(([vendedor_id, v]) => ({ vendedor_id, completadas: v.completadas, sin_iniciar: v.sin_iniciar }))
    .sort((a, b) => (b.completadas + b.sin_iniciar) - (a.completadas + a.sin_iniciar));
}

export interface TamanoNegocio {
  vendedor_id: string | null;
  deals: number;
  ticket_promedio_con_iva: number;
}

/** Ticket promedio (monto con IVA / conteo), general y por vendedor, de deals ganados del/los periodo(s). */
export async function tamanoPromedioNegocio(periodoId: string, vista: VistaTiempo, vendedorId?: string): Promise<TamanoNegocio[]> {
  const supabase = await createClient();
  const periodoIds = await resolverPeriodoIds(supabase, periodoId, vista);

  let q = supabase.from("hubspot_deals").select("vendedor_id, monto_con_iva")
    .in("periodo_id", periodoIds).eq("cerrado_ganado", true);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.limit(2000);

  const mapa = new Map<string | null, { deals: number; monto: number }>();
  for (const r of (data as Array<{ vendedor_id: string | null; monto_con_iva: number | null }>) ?? []) {
    const cur = mapa.get(r.vendedor_id) ?? { deals: 0, monto: 0 };
    cur.deals += 1;
    cur.monto += r.monto_con_iva ?? 0;
    mapa.set(r.vendedor_id, cur);
  }
  return [...mapa.entries()]
    .map(([vendedor_id, v]) => ({ vendedor_id, deals: v.deals, ticket_promedio_con_iva: v.deals > 0 ? v.monto / v.deals : 0 }))
    .sort((a, b) => b.ticket_promedio_con_iva - a.ticket_promedio_con_iva);
}

export interface HistorialCambios {
  nuevo: number;
  avanzo: number;
  retrocedio: number;
}

/**
 * Clasifica cada transición real de hubspot_deal_stages en Nuevo (primer
 * registro del deal) / Etapa avanzó / Etapa retrocedió, comparando el orden
 * de las etapas (pipeline-etapas.ts). NO incluye "fecha de cierre adelantó/
 * pospuso" -- eso requiere historial de closedate, que no se captura hoy.
 */
export async function historialCambiosNegocio(periodoId: string, vista: VistaTiempo, vendedorId?: string): Promise<HistorialCambios> {
  const supabase = await createClient();
  const periodoIds = await resolverPeriodoIds(supabase, periodoId, vista);

  let qDeals = supabase.from("hubspot_deals").select("hubspot_id").in("periodo_id", periodoIds);
  if (vendedorId) qDeals = qDeals.eq("vendedor_id", vendedorId);
  const { data: deals } = await qDeals.limit(2000);
  const dealIds = ((deals as Array<{ hubspot_id: string }>) ?? []).map((d) => d.hubspot_id);
  if (dealIds.length === 0) return { nuevo: 0, avanzo: 0, retrocedio: 0 };

  const filas = await porLotes(dealIds, 200, async (lote) => {
    const { data } = await supabase.from("hubspot_deal_stages")
      .select("etapa_anterior, etapa_nueva").in("hubspot_id", lote).limit(10_000);
    return (data as Array<{ etapa_anterior: string | null; etapa_nueva: string }>) ?? [];
  });

  let nuevo = 0, avanzo = 0, retrocedio = 0;
  for (const r of filas) {
    if (!r.etapa_anterior) { nuevo += 1; continue; }
    const anterior = etapaInfo(r.etapa_anterior)?.orden;
    const nueva = etapaInfo(r.etapa_nueva)?.orden;
    if (anterior == null || nueva == null) continue;
    if (nueva > anterior) avanzo += 1; else if (nueva < anterior) retrocedio += 1;
  }
  return { nuevo, avanzo, retrocedio };
}

export interface PasoEmbudo {
  etapa: string;
  label: string;
  deals: number;
  pctConversionAcumulada: number;
  diasPromedioDesdeAnterior: number | null;
}

/**
 * Embudo con % de conversión acumulada (respecto al primer paso) y días
 * promedio entre el paso anterior y este, calculado con hubspot_deal_stages
 * -- no con fecha_creacion/fecha_cierre, que no distingue etapas.
 */
export async function embudoConConversion(periodoId: string, vista: VistaTiempo, vendedorId?: string): Promise<PasoEmbudo[]> {
  const supabase = await createClient();
  const periodoIds = await resolverPeriodoIds(supabase, periodoId, vista);

  let qDeals = supabase.from("hubspot_deals").select("hubspot_id").in("periodo_id", periodoIds);
  if (vendedorId) qDeals = qDeals.eq("vendedor_id", vendedorId);
  const { data: deals } = await qDeals.limit(2000);
  const dealIds = ((deals as Array<{ hubspot_id: string }>) ?? []).map((d) => d.hubspot_id);
  if (dealIds.length === 0) return [];

  // Cada deal cae entero en un solo lote (se parte por lista de ids, no por
  // fila), así que el orden cronológico POR DEAL se conserva aunque los
  // lotes se junten sin volver a ordenar entre sí -- es lo único que le
  // importa a "primera vez que tocó cada etapa" más abajo.
  const historial = await porLotes(dealIds, 200, async (lote) => {
    const { data } = await supabase.from("hubspot_deal_stages")
      .select("hubspot_id, etapa_nueva, fecha_cambio").in("hubspot_id", lote).order("fecha_cambio", { ascending: true }).limit(10_000);
    return (data as Array<{ hubspot_id: string; etapa_nueva: string; fecha_cambio: string }>) ?? [];
  });

  // Primera vez que cada deal tocó cada etapa -- así "días desde el paso anterior" no se ensucia con idas y vueltas.
  const primeraVezPorDeal = new Map<string, Map<string, string>>();
  for (const h of historial) {
    const porEtapa = primeraVezPorDeal.get(h.hubspot_id) ?? new Map<string, string>();
    if (!porEtapa.has(h.etapa_nueva)) porEtapa.set(h.etapa_nueva, h.fecha_cambio);
    primeraVezPorDeal.set(h.hubspot_id, porEtapa);
  }

  const conteoPorEtapa = new Map<string, number>();
  const diasPorEtapa = new Map<string, number[]>();
  for (const porEtapa of primeraVezPorDeal.values()) {
    for (const [etapa, fecha] of porEtapa.entries()) {
      conteoPorEtapa.set(etapa, (conteoPorEtapa.get(etapa) ?? 0) + 1);
      const info = etapaInfo(etapa);
      if (!info || info.orden === 0) continue;
      const anteriorId = ETAPAS_PIPELINE.find((e) => e.orden === info.orden - 1)?.id;
      const fechaAnterior = anteriorId ? porEtapa.get(anteriorId) : undefined;
      if (fechaAnterior) {
        const dias = (new Date(fecha).getTime() - new Date(fechaAnterior).getTime()) / 86_400_000;
        if (dias >= 0) diasPorEtapa.set(etapa, [...(diasPorEtapa.get(etapa) ?? []), dias]);
      }
    }
  }

  const base = conteoPorEtapa.get(ETAPAS_PIPELINE[0].id) ?? 0;
  return ETAPAS_PIPELINE.map((e) => {
    const deals = conteoPorEtapa.get(e.id) ?? 0;
    const dias = diasPorEtapa.get(e.id);
    return {
      etapa: e.id,
      label: e.label,
      deals,
      pctConversionAcumulada: base > 0 ? (deals / base) * 100 : 0,
      diasPromedioDesdeAnterior: dias && dias.length > 0 ? dias.reduce((a, b) => a + b, 0) / dias.length : null,
    };
  });
}

export interface VelocidadNegocio {
  vendedor_id: string | null;
  deals: number;
  dias_promedio_cierre: number;
}

/** Días reales desde la primera etapa del deal hasta que llegó a Ganado/Perdido -- no fecha_creacion/fecha_cierre en bruto. */
export async function velocidadNegocios(periodoId: string, vista: VistaTiempo, vendedorId?: string): Promise<VelocidadNegocio[]> {
  const supabase = await createClient();
  const periodoIds = await resolverPeriodoIds(supabase, periodoId, vista);

  let qDeals = supabase.from("hubspot_deals").select("hubspot_id, vendedor_id, cerrado_ganado").in("periodo_id", periodoIds);
  if (vendedorId) qDeals = qDeals.eq("vendedor_id", vendedorId);
  const { data: deals } = await qDeals.limit(2000);
  const cerrados = ((deals as Array<{ hubspot_id: string; vendedor_id: string | null; cerrado_ganado: boolean | null }>) ?? [])
    .filter((d) => d.cerrado_ganado !== null);
  if (cerrados.length === 0) return [];

  const historialCierre = await porLotes(cerrados.map((d) => d.hubspot_id), 200, async (lote) => {
    const { data } = await supabase.from("hubspot_deal_stages")
      .select("hubspot_id, fecha_cambio").in("hubspot_id", lote)
      .order("fecha_cambio", { ascending: true }).limit(10_000);
    return (data as Array<{ hubspot_id: string; fecha_cambio: string }>) ?? [];
  });

  const rango = new Map<string, { primera: string; ultima: string }>();
  for (const r of historialCierre) {
    const cur = rango.get(r.hubspot_id);
    if (!cur) rango.set(r.hubspot_id, { primera: r.fecha_cambio, ultima: r.fecha_cambio });
    else cur.ultima = r.fecha_cambio;
  }

  const mapa = new Map<string | null, { deals: number; dias: number }>();
  for (const d of cerrados) {
    const r = rango.get(d.hubspot_id);
    if (!r) continue;
    const dias = (new Date(r.ultima).getTime() - new Date(r.primera).getTime()) / 86_400_000;
    const cur = mapa.get(d.vendedor_id) ?? { deals: 0, dias: 0 };
    cur.deals += 1;
    cur.dias += dias;
    mapa.set(d.vendedor_id, cur);
  }
  return [...mapa.entries()]
    .map(([vendedor_id, v]) => ({ vendedor_id, deals: v.deals, dias_promedio_cierre: v.deals > 0 ? v.dias / v.deals : 0 }))
    .sort((a, b) => a.dias_promedio_cierre - b.dias_promedio_cierre);
}

export interface GanadosPerdidos {
  ganados: number;
  perdidos: number;
  tasaGanadosPct: number;
}

/** Recuento de cierres ganados vs. perdidos y % de tasa de ganados, del/los periodo(s) elegido(s). */
export async function ganadosPerdidos(periodoId: string, vista: VistaTiempo, vendedorId?: string): Promise<GanadosPerdidos> {
  const supabase = await createClient();
  const periodoIds = await resolverPeriodoIds(supabase, periodoId, vista);

  let q = supabase.from("hubspot_deals").select("cerrado_ganado").in("periodo_id", periodoIds).not("cerrado_ganado", "is", null);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.limit(2000);

  const filas = (data as Array<{ cerrado_ganado: boolean }>) ?? [];
  const ganados = filas.filter((d) => d.cerrado_ganado).length;
  const perdidos = filas.length - ganados;
  return { ganados, perdidos, tasaGanadosPct: filas.length > 0 ? (ganados / filas.length) * 100 : 0 };
}

/* ------------------------------------------------------------------ */
/* Coach Comercial -- diagnóstico táctico del vendedor seleccionado     */
/* ------------------------------------------------------------------ */

export type CategoriaCoach = "conversion" | "higiene" | "velocidad" | "ticket";

export interface AccionCoach {
  categoria: CategoriaCoach;
  diagnostico: string;
  mensaje: string;
}

async function dealsDelVendedorEnPeriodo(periodoId: string, vendedorId: string): Promise<number> {
  const supabase = await createClient();
  const { count } = await supabase
    .from("hubspot_deals")
    .select("hubspot_id", { count: "exact", head: true })
    .eq("periodo_id", periodoId)
    .eq("vendedor_id", vendedorId);
  return count ?? 0;
}

/**
 * Diagnóstico del mes en curso para UN vendedor (no trimestral -- el coach
 * habla de "este mes"), armado 100% con datos ya calculados para la Suite de
 * Analítica (ganadosPerdidos, actividadesPorTipo, velocidadNegocios,
 * tamanoPromedioNegocio). No dispara ninguna regla si el vendedor no tiene
 * negocios en el periodo -- un "0 actividades" sin negocios no es una alerta
 * real, es que no hubo nada que registrar.
 *
 * El "Ticket Promedio está por debajo del Objetivo" del pedido original se
 * lee contra el promedio del EQUIPO, no contra una meta de ticket -- esa
 * meta no existe en el esquema (objetivos solo guarda montos totales, no
 * ticket esperado), así que inventar un umbral sería la misma falla de
 * "patrones falsos con muestra chica" que ya se descartó para el motor de
 * éxito. El mensaje lo deja explícito.
 */
export async function diagnosticoCoach(periodoId: string, vendedorId: string): Promise<AccionCoach[]> {
  const totalDeals = await dealsDelVendedorEnPeriodo(periodoId, vendedorId);
  if (totalDeals === 0) return [];

  const [gp, actividades, velocidad, tamanoVendedor, tamanoEquipo] = await Promise.all([
    ganadosPerdidos(periodoId, "mensual", vendedorId),
    actividadesPorTipo(periodoId, "mensual", vendedorId),
    velocidadNegocios(periodoId, "mensual", vendedorId),
    tamanoPromedioNegocio(periodoId, "mensual", vendedorId),
    tamanoPromedioNegocio(periodoId, "mensual"),
  ]);

  const acciones: AccionCoach[] = [];

  const cierres = gp.ganados + gp.perdidos;
  if (cierres > 0 && gp.tasaGanadosPct < 25) {
    acciones.push({
      categoria: "conversion",
      diagnostico: "Baja conversión / pérdida alta de tratos",
      mensaje: `Foco en Calificación Temprana: perdiste ${gp.perdidos} de ${cierres} negocios cerrados este mes (${pct(gp.tasaGanadosPct)} de conversión). No cotices sin antes validar presupuesto y decisión. Objetivo: elevar la conversión a 30%.`,
    });
  }

  const totalActividades = actividades.reduce((acc, a) => acc + a.total, 0);
  if (totalActividades === 0) {
    acciones.push({
      categoria: "higiene",
      diagnostico: "Falla de registro e higiene en HubSpot",
      mensaje: "Punto Ciego de Seguimiento: tienes 0 actividades registradas este mes. Registra hoy al menos 1 nota o llamada por trato activo para no perder visibilidad del pipeline.",
    });
  }

  const velocidadVendedor = velocidad.find((v) => v.vendedor_id === vendedorId);
  if (velocidadVendedor && velocidadVendedor.deals > 0 && velocidadVendedor.dias_promedio_cierre > 18) {
    acciones.push({
      categoria: "velocidad",
      diagnostico: "Ciclo de venta extendido",
      mensaje: `Aceleración de Cierre: tu ciclo promedio es de ${velocidadVendedor.dias_promedio_cierre.toFixed(1)} días. Aplica la técnica de "Acuerdo de Siguiente Paso": agenda fecha y hora exacta de revisión antes de colgar la llamada.`,
    });
  }

  const ticketVendedor = tamanoVendedor.find((t) => t.vendedor_id === vendedorId);
  const dealsEquipo = tamanoEquipo.reduce((acc, t) => acc + t.deals, 0);
  const ticketEquipoPromedio = dealsEquipo > 0
    ? tamanoEquipo.reduce((acc, t) => acc + t.ticket_promedio_con_iva * t.deals, 0) / dealsEquipo
    : 0;
  if (ticketVendedor && ticketVendedor.deals > 0 && ticketEquipoPromedio > 0 && ticketVendedor.ticket_promedio_con_iva < ticketEquipoPromedio) {
    acciones.push({
      categoria: "ticket",
      diagnostico: "Oportunidad de cross-selling / upselling",
      mensaje: `Incremento de Ticket: tu ticket promedio es de ${dinero(ticketVendedor.ticket_promedio_con_iva)}, por debajo del promedio del equipo (${dinero(ticketEquipoPromedio)} -- no hay una meta de ticket capturada, se compara contra el equipo). Incluye un módulo de valor añadido en tus próximas propuestas.`,
    });
  }

  return acciones;
}

/* ------------------------------------------------------------------ */
/* Disciplina Comercial -- retos semanales S1-S4, del calendario real   */
/* ------------------------------------------------------------------ */

export type EstatusReto = "cumplido" | "en_progreso" | "no_alcanzado" | "sin_dato" | "pendiente";

export interface RetoSemana {
  semana: number;
  etiqueta: string;
  inicio: string;
  fin: string;
  esSemanaActual: boolean;
  montoVendido: number;
  metaCierreSemana: number | null;
  estatusCierre: EstatusReto;
  negociosCreados: number;
  negociosCreadosSemanaAnterior: number | null;
  estatusVolumen: EstatusReto;
  tareasAsignadas: number;
  tareasCompletadas: number;
  tareasFaltantes: Array<{ hubspot_id: string; asunto: string | null; fecha: string | null; negocio: string | null; correo: string | null }>;
  estatusCrm: EstatusReto;
  notas: number;
  estatusGeneral: EstatusReto;
}

export interface DisciplinaComercial {
  semanas: RetoSemana[];
  rachaSemanas: number;
  alerta: string | null;
  estancadosSemanaActual: number | null;
}

function estatusGeneralDe(estados: EstatusReto[]): EstatusReto {
  const evaluables = estados.filter((e) => e !== "sin_dato");
  if (evaluables.length === 0) return "sin_dato";
  if (evaluables.includes("no_alcanzado")) return "no_alcanzado";
  if (evaluables.includes("en_progreso")) return "en_progreso";
  return "cumplido";
}

/**
 * Retos semanales S1-S4 con datos reales del calendario `periodo_semanas`.
 * Reglas, todas trazables a un dato real (nada de metas inventadas):
 *  - Reto de Cierre: la meta semanal es el objetivo mensual del vendedor / 4
 *    -- el ritmo real necesario para llegar a SU meta ya capturada, no un
 *    número aparte.
 *  - Reto de Volumen: no hay una meta de "negocios por semana" en el
 *    esquema, así que se compara contra la semana anterior del mismo
 *    periodo (S1 queda "sin_dato": no hay semana previa contra qué medir).
 *  - Reto de CRM: 100% de tareas con vencimiento esa semana completadas.
 *    El sub-criterio "0 negocios con 5+ días sin atención" del pedido
 *    original SOLO se puede evaluar en tiempo real (v_deal_actividad guarda
 *    el estado actual, no una foto histórica por semana) -- por eso se
 *    reporta aparte, únicamente para la semana en curso.
 */
export async function disciplinaComercial(periodoId: string, vendedorId: string): Promise<DisciplinaComercial> {
  const supabase = await createClient();

  const [{ data: semanasRaw }, { data: objetivoRow }] = await Promise.all([
    supabase.from("periodo_semanas").select("semana, inicio, fin").eq("periodo_id", periodoId).order("semana", { ascending: true }),
    supabase.from("objetivos").select("objetivo_total").eq("periodo_id", periodoId).eq("vendedor_id", vendedorId).maybeSingle(),
  ]);

  const semanas = (semanasRaw as Array<{ semana: number; inicio: string; fin: string }>) ?? [];
  if (semanas.length === 0) return { semanas: [], rachaSemanas: 0, alerta: null, estancadosSemanaActual: null };

  const metaCierreSemana = objetivoRow?.objetivo_total ? objetivoRow.objetivo_total / 4 : null;
  const hoy = hoyCDMX();

  const base = await Promise.all(semanas.map(async (s) => {
    const inicioTs = `${s.inicio}T00:00:00`;
    const finTs = `${s.fin}T23:59:59`;

    const [ganados, creados, tareas, notasSemana] = await Promise.all([
      (async () => {
        const { data } = await supabase.from("hubspot_deals").select("monto_con_iva")
          .eq("vendedor_id", vendedorId).eq("cerrado_ganado", true)
          .gte("fecha_cierre", inicioTs).lte("fecha_cierre", finTs);
        return (data as Array<{ monto_con_iva: number | null }>) ?? [];
      })(),
      (async () => {
        const { data } = await supabase.from("hubspot_deals").select("hubspot_id")
          .eq("vendedor_id", vendedorId)
          .gte("fecha_creacion", inicioTs).lte("fecha_creacion", finTs);
        return (data as Array<{ hubspot_id: string }>) ?? [];
      })(),
      (async () => {
        const { data } = await supabase.from("hubspot_engagements").select("hubspot_id, asunto, fecha, estado, deal_id_ref, contact_id_ref")
          .eq("vendedor_id", vendedorId).eq("tipo", "task")
          .gte("fecha", inicioTs).lte("fecha", finTs);
        return (data as Array<{ hubspot_id: string; asunto: string | null; fecha: string | null; estado: string | null; deal_id_ref: string | null; contact_id_ref: string | null }>) ?? [];
      })(),
      (async () => {
        const { data } = await supabase.from("hubspot_engagements").select("hubspot_id")
          .eq("vendedor_id", vendedorId).eq("tipo", "note")
          .gte("fecha", inicioTs).lte("fecha", finTs);
        return (data as Array<{ hubspot_id: string }>) ?? [];
      })(),
    ]);

    const montoVendido = ganados.reduce((acc, d) => acc + (d.monto_con_iva ?? 0), 0);
    const estatusCierre: EstatusReto =
      metaCierreSemana == null ? "sin_dato" :
      montoVendido >= metaCierreSemana ? "cumplido" :
      montoVendido >= metaCierreSemana * 0.7 ? "en_progreso" : "no_alcanzado";

    const tareasAsignadas = tareas.length;
    const tareasCompletadas = tareas.filter((t) => t.estado === "COMPLETED").length;
    const tareasFaltantes = tareas
      .filter((t) => t.estado !== "COMPLETED")
      .map((t) => ({ hubspot_id: t.hubspot_id, asunto: t.asunto, fecha: t.fecha, deal_id_ref: t.deal_id_ref, contact_id_ref: t.contact_id_ref }));
    const estatusCrm: EstatusReto =
      tareasAsignadas === 0 ? "sin_dato" :
      tareasCompletadas === tareasAsignadas ? "cumplido" :
      tareasCompletadas / tareasAsignadas >= 0.5 ? "en_progreso" : "no_alcanzado";

    return {
      semana: s.semana,
      etiqueta: `S${s.semana}`,
      inicio: s.inicio,
      fin: s.fin,
      esSemanaActual: hoy >= s.inicio && hoy <= s.fin,
      montoVendido,
      metaCierreSemana,
      estatusCierre,
      negociosCreados: creados.length,
      tareasAsignadas,
      tareasCompletadas,
      tareasFaltantes,
      estatusCrm,
      notas: notasSemana.length,
    };
  }));

  // El asunto de la tarea ("remark", "evento nov"...) no dice nada por sí
  // solo -- se enriquece con el nombre real del negocio y el correo del
  // contacto (mismo cruce que ya usa dealsEstancados) para que sea
  // accionable sin tener que ir a buscarlo a mano en HubSpot. Muchas tareas
  // (ej. "remark") no tienen negocio asociado en HubSpot, solo un contacto
  // directo -- para esas se resuelve el correo por contact_id_ref, no solo
  // por deal_id_ref, si no, el vendedor no tiene forma de saber a quién se
  // refiere la tarea.
  const dealIdsTareas = [...new Set(
    base.flatMap((b) => b.tareasFaltantes.map((t) => t.deal_id_ref).filter((id): id is string => id != null)),
  )];
  const contactIdsTareas = [...new Set(
    base.flatMap((b) => b.tareasFaltantes.map((t) => t.contact_id_ref).filter((id): id is string => id != null)),
  )];
  const [{ data: negociosData }, mapaCorreoTareas, { data: contactosData }] = await Promise.all([
    supabase.from("hubspot_deals").select("hubspot_id, nombre").in("hubspot_id", dealIdsTareas),
    correoDeContactoPorDeal(supabase, dealIdsTareas),
    supabase.from("hubspot_contacts").select("hubspot_id, email").in("hubspot_id", contactIdsTareas),
  ]);
  const mapaNegocioTareas = new Map(
    ((negociosData as Array<{ hubspot_id: string; nombre: string | null }>) ?? []).map((n) => [n.hubspot_id, n.nombre]),
  );
  const mapaCorreoContactoDirecto = new Map(
    ((contactosData as Array<{ hubspot_id: string; email: string | null }>) ?? []).map((c) => [c.hubspot_id, c.email]),
  );
  const baseEnriquecida = base.map((b) => ({
    ...b,
    tareasFaltantes: b.tareasFaltantes.map((t) => ({
      ...t,
      negocio: t.deal_id_ref ? mapaNegocioTareas.get(t.deal_id_ref) ?? null : null,
      correo:
        (t.deal_id_ref ? mapaCorreoTareas.get(t.deal_id_ref) : null) ??
        (t.contact_id_ref ? mapaCorreoContactoDirecto.get(t.contact_id_ref) : null) ??
        null,
    })),
  }));

  const semanasFinal: RetoSemana[] = baseEnriquecida.map((f, idx) => {
    const anterior = idx > 0 ? baseEnriquecida[idx - 1] : null;
    const esFutura = f.inicio > hoy;

    // Una semana que todavía no empieza no tiene nada que evaluar -- 0
    // negocios/0 monto ahí no significa "no alcanzado" (fracasó) ni
    // "cumplido" (comparar 0 contra 0 de la semana anterior, también
    // futura, daba falso positivo en verde). Es "pendiente": aún no pasa.
    if (esFutura) {
      return {
        ...f,
        estatusCierre: "pendiente",
        estatusCrm: "pendiente",
        negociosCreadosSemanaAnterior: anterior?.negociosCreados ?? null,
        estatusVolumen: "pendiente",
        estatusGeneral: "pendiente",
      };
    }

    const estatusVolumen: EstatusReto =
      anterior == null ? "sin_dato" :
      f.negociosCreados >= anterior.negociosCreados ? "cumplido" :
      f.negociosCreados >= anterior.negociosCreados * 0.7 ? "en_progreso" : "no_alcanzado";
    return {
      ...f,
      negociosCreadosSemanaAnterior: anterior?.negociosCreados ?? null,
      estatusVolumen,
      estatusGeneral: estatusGeneralDe([f.estatusCierre, f.estatusCrm, estatusVolumen]),
    };
  });

  const evaluables = semanasFinal.filter((f) => f.fin <= hoy);
  let rachaSemanas = 0;
  for (let i = evaluables.length - 1; i >= 0; i--) {
    if (evaluables[i].estatusGeneral === "cumplido") rachaSemanas++; else break;
  }

  const semanaActual = semanasFinal.find((f) => f.esSemanaActual) ?? null;
  const semanaAnteriorAActual = semanaActual ? semanasFinal.find((f) => f.semana === semanaActual.semana - 1) ?? null : null;
  let alerta: string | null = null;
  if (semanaActual) {
    if (semanaActual.notas === 0) {
      alerta = "Alerta de Disciplina: 0 notas registradas esta semana en HubSpot.";
    } else if (semanaAnteriorAActual && semanaActual.notas < semanaAnteriorAActual.notas) {
      alerta = "Alerta de Disciplina: bajó tu registro de CRM (notas) respecto a la semana pasada.";
    }
  }

  const estancadosSemanaActual = semanaActual
    ? (await dealsEstancados(vendedorId, 5)).length
    : null;
  if (estancadosSemanaActual && estancadosSemanaActual > 0 && !alerta) {
    alerta = `Alerta de Disciplina: ${estancadosSemanaActual} negocio(s) con 5+ días sin atención.`;
  }

  return { semanas: semanasFinal, rachaSemanas, alerta, estancadosSemanaActual };
}

/* ------------------------------------------------------------------ */
/* Proyección de pipeline -- forecast por fecha de cierre estimada      */
/* ------------------------------------------------------------------ */

export interface DealPipelineProyectado {
  hubspot_id: string;
  nombre: string | null;
  empresa: string | null;
  correo_cliente: string | null;
  productos: string | null;
  canal: string | null;
  monto_con_iva: number | null;
  etapa_actual: string;
  etapa_label: string;
  fecha_cierre: string | null;
  probabilidad_pct: number | null;
}

export type ClaveGrupoPipeline = "mes_activo" | "proximo_mes" | "por_definir";

export interface GrupoPipelineProyectado {
  clave: ClaveGrupoPipeline;
  etiqueta: string;
  montoAbierto: number;
  montoPonderado: number;
  deals: DealPipelineProyectado[];
}

export interface ProyeccionPipeline {
  probabilidadDisponible: boolean;
  grupos: GrupoPipelineProyectado[];
}

/**
 * % de negocios que, habiendo tocado esta etapa alguna vez, terminó
 * ganado -- calculado de TODOS los cierres históricos del equipo (no del
 * vendedor filtrado: el volumen de cierres de una sola persona por etapa
 * es demasiado chico para ser confiable, el mismo criterio con el que se
 * descartó el "motor de patrones de éxito" antes en este proyecto).
 *
 * HubSpot no trae un score de probabilidad propio en este portal
 * (hs_deal_stage_probability nunca se pidió a la API, no está en
 * PROPIEDADES_BASE de la ingesta) -- esto es la aproximación real más
 * cercana que hay con los datos que sí existen. Etapas con menos de 5
 * cierres históricos se quedan sin probabilidad (null) en vez de mostrar
 * un % basado en una muestra que no significa nada.
 */
async function probabilidadPorEtapa(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<Map<string, number>> {
  const { data: cerrados } = await supabase.from("hubspot_deals")
    .select("hubspot_id, cerrado_ganado").not("cerrado_ganado", "is", null).limit(3000);
  const filas = (cerrados as Array<{ hubspot_id: string; cerrado_ganado: boolean }>) ?? [];
  if (filas.length === 0) return new Map();
  const resultadoPorDeal = new Map(filas.map((f) => [f.hubspot_id, f.cerrado_ganado]));

  const etapas = await porLotes(filas.map((f) => f.hubspot_id), 200, async (lote) => {
    const { data } = await supabase.from("hubspot_deal_stages").select("hubspot_id, etapa_nueva").in("hubspot_id", lote).limit(10_000);
    return (data as Array<{ hubspot_id: string; etapa_nueva: string }>) ?? [];
  });

  const vistoPorEtapa = new Map<string, Set<string>>();
  for (const e of etapas) {
    const set = vistoPorEtapa.get(e.etapa_nueva) ?? new Set<string>();
    set.add(e.hubspot_id);
    vistoPorEtapa.set(e.etapa_nueva, set);
  }

  const probabilidad = new Map<string, number>();
  for (const [etapa, idsDeal] of vistoPorEtapa.entries()) {
    if (idsDeal.size < 5) continue;
    let ganados = 0;
    for (const id of idsDeal) if (resultadoPorDeal.get(id)) ganados += 1;
    probabilidad.set(etapa, (ganados / idsDeal.size) * 100);
  }
  return probabilidad;
}

/**
 * Negocios ABIERTOS del vendedor, agrupados por su fecha de cierre
 * estimada: mes activo (el del periodo seleccionado), próximo mes, o
 * "por definir" (sin fecha, o fuera de esos dos meses -- incluye
 * estimados vencidos que quedaron sin actualizar).
 *
 * Consulta hubspot_deals DIRECTO -- no v_deal_etapa_actual. Esa vista sale
 * de un JOIN que arranca desde hubspot_deal_stages, tabla que solo se
 * llena para negocios con closedate (buscarHistorialEtapas filtra por
 * fecha de cierre) -- un negocio genuinamente abierto que nunca se ha
 * cerrado no tiene ahí ninguna fila y desaparecía por completo de esta
 * proyección. hubspot_deals.etapa es el mismo dealstage crudo de HubSpot
 * (id numérico, ej. "45202791"), así que "abierto" se resuelve con la
 * misma lista de ids de ETAPAS_PIPELINE que usa etapaInfo() en el resto
 * del código -- nunca contra strings como "closedwon" que este portal no
 * guarda.
 *
 * "Empresa" casi siempre sale vacía para negocios abiertos -- Monday solo
 * registra tratos GANADOS, por diseño.
 */
export async function proyeccionPipeline(periodoId: string, vendedorId: string): Promise<ProyeccionPipeline> {
  const supabase = await createClient();

  const { data: periodoRow } = await supabase.from("periodos").select("anio, mes").eq("id", periodoId).maybeSingle();
  const hoyFallback = fechaHoyCDMX();
  const anio = periodoRow?.anio ?? hoyFallback.anio;
  const mesActivo = periodoRow?.mes ?? hoyFallback.mes;
  const [anioProx, mesProx] = mesActivo === 12 ? [anio + 1, 1] : [anio, mesActivo + 1];

  const rangoDe = (a: number, m: number) => {
    const ultimoDia = new Date(a, m, 0).getDate();
    return {
      inicio: `${a}-${String(m).padStart(2, "0")}-01T00:00:00`,
      fin: `${a}-${String(m).padStart(2, "0")}-${String(ultimoDia).padStart(2, "0")}T23:59:59`,
    };
  };
  const rangoActivo = rangoDe(anio, mesActivo);
  const rangoProximo = rangoDe(anioProx, mesProx);

  const idsAbiertos = ETAPAS_PIPELINE.filter((e) => e.resultado === "abierto").map((e) => e.id);

  const [{ data: dealsAbiertos }, probabilidad] = await Promise.all([
    supabase.from("hubspot_deals")
      .select("hubspot_id, nombre, monto_con_iva, etapa, fecha_cierre")
      .eq("vendedor_id", vendedorId)
      .in("etapa", idsAbiertos),
    probabilidadPorEtapa(supabase),
  ]);

  const abiertos = (dealsAbiertos as Array<{
    hubspot_id: string; nombre: string | null; monto_con_iva: number | null; etapa: string; fecha_cierre: string | null;
  }>) ?? [];

  if (abiertos.length === 0) {
    return { probabilidadDisponible: probabilidad.size > 0, grupos: [] };
  }

  const [{ data: mondayRows }, mapaCorreoContacto] = await Promise.all([
    supabase.from("monday_cierres").select("hubspot_id, empresa, correo_cliente, productos, como_llego")
      .in("hubspot_id", abiertos.map((d) => d.hubspot_id)),
    correoDeContactoPorDeal(supabase, abiertos.map((d) => d.hubspot_id)),
  ]);
  const mapaMonday = new Map((
    (mondayRows as Array<{ hubspot_id: string; empresa: string | null; correo_cliente: string | null; productos: string | null; como_llego: string | null }>) ?? []
  ).map((m) => [m.hubspot_id, m]));

  // Un negocio abierto con fecha de cierre ANTERIOR al mes activo está
  // atrasado, no "por definir" -- sigue siendo trabajo pendiente de este
  // mes, así que cae en el mismo cajón que los cierres del mes activo.
  const clasificar = (fecha: string | null): ClaveGrupoPipeline => {
    if (!fecha) return "por_definir";
    if (fecha <= rangoActivo.fin) return "mes_activo";
    if (fecha >= rangoProximo.inicio && fecha <= rangoProximo.fin) return "proximo_mes";
    return "por_definir";
  };

  const gruposMapa = new Map<ClaveGrupoPipeline, DealPipelineProyectado[]>();
  for (const d of abiertos) {
    const clave = clasificar(d.fecha_cierre);
    const lista = gruposMapa.get(clave) ?? [];
    const monday = mapaMonday.get(d.hubspot_id);
    lista.push({
      hubspot_id: d.hubspot_id,
      nombre: d.nombre,
      empresa: monday?.empresa ?? null,
      correo_cliente: mapaCorreoContacto.get(d.hubspot_id) ?? monday?.correo_cliente ?? null,
      productos: monday?.productos ?? null,
      canal: monday?.como_llego ?? null,
      monto_con_iva: d.monto_con_iva,
      etapa_actual: d.etapa,
      etapa_label: nombreEtapa(d.etapa),
      fecha_cierre: d.fecha_cierre,
      probabilidad_pct: probabilidad.get(d.etapa) ?? null,
    });
    gruposMapa.set(clave, lista);
  }

  const ETIQUETAS: Record<ClaveGrupoPipeline, string> = {
    mes_activo: "Cierres del mes / atrasados",
    proximo_mes: "Próximo mes",
    por_definir: "Por definir / futuros",
  };

  const grupos = (["mes_activo", "proximo_mes", "por_definir"] as const).map((clave) => {
    const deals = (gruposMapa.get(clave) ?? []).sort((a, b) => (b.monto_con_iva ?? 0) - (a.monto_con_iva ?? 0));
    const montoAbierto = deals.reduce((acc, d) => acc + (d.monto_con_iva ?? 0), 0);
    const montoPonderado = deals.reduce((acc, d) => acc + (d.monto_con_iva ?? 0) * ((d.probabilidad_pct ?? 0) / 100), 0);
    return { clave, etiqueta: ETIQUETAS[clave], montoAbierto, montoPonderado, deals };
  });

  return { probabilidadDisponible: probabilidad.size > 0, grupos };
}

/* ------------------------------------------------------------------ */
/* Marketing -- KPIs sincronizados de Monday (Dana, Xuan, Santiago,      */
/* Melissa, Alan), Coach y Disciplina calcados del patrón de ventas.    */
/* ------------------------------------------------------------------ */

export interface KpiMarketing {
  elemento_id: string;
  nombre_kpi: string;
  unidad: string | null;
  equipo: string | null;
  responsable_ids: string[];
  responsables_raw: string | null;
  mes: string | null;
  semana: string | null;
  cronograma_inicio: string | null;
  cronograma_fin: string | null;
  meta: number | null;
  umbral_amarillo: number | null;
  umbral_rojo: number | null;
  resultado: number | null;
  pct_cumplimiento: number | null;
  semaforo: "Verde" | "Amarillo" | "Rojo" | null;
}

/**
 * KPIs de Marketing de una persona dentro de un periodo (mes calendario).
 * El match es por la fecha real de `cronograma_inicio` contra
 * `periodos.cal_inicio/cal_fin` -- no por el texto "Mes" del dropdown de
 * Monday, que puede no coincidir en ortografía/idioma con la etiqueta del
 * periodo.
 */
export async function kpisMarketingDelPeriodo(vendedorId: string, periodoId: string): Promise<KpiMarketing[]> {
  const supabase = await createClient();
  const { data: periodo } = await supabase.from("periodos").select("cal_inicio, cal_fin").eq("id", periodoId).maybeSingle();
  if (!periodo) return [];

  const { data } = await supabase
    .from("marketing_kpis")
    .select("*")
    .contains("responsable_ids", [vendedorId])
    .gte("cronograma_inicio", periodo.cal_inicio)
    .lte("cronograma_inicio", periodo.cal_fin)
    .order("cronograma_inicio", { ascending: true });

  return (data as KpiMarketing[]) ?? [];
}

export interface KpiMarketingSemanaActual {
  semana: number | null;
  inicio: string | null;
  fin: string | null;
  kpis: KpiMarketing[];
}

const MESES_ES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
] as const;

/** "2026-09" (periodos.mes=9) -> "Septiembre", para matchear el texto que ya trae Monday en marketing_kpis.mes. */
function mesEspanolDe(mes: number): string {
  return MESES_ES[mes - 1] ?? "";
}

/** Extrae el número de "Semana 3" -> 3. Si no matchea el patrón, NaN (se filtra). */
function numeroDeSemana(semana: string | null): number {
  if (!semana) return NaN;
  const m = semana.match(/\d+/);
  return m ? parseInt(m[0], 10) : NaN;
}

/**
 * IMPORTANTE: Marketing NO numera sus semanas por fecha de calendario --
 * "Semana 1" de un mes puede arrancar varios días antes del día 1 (ej.
 * "Semana 1" de septiembre empieza el 27 de agosto), y un mes puede tener
 * 4 o 5 semanas según cómo caigan. No hay fórmula de fechas confiable
 * para esto -- Marketing ya decidió esa numeración en Monday (columnas
 * "Mes"/"Semana" de marketing_kpis), así que se usa esa etiqueta de texto
 * directamente en vez de recalcularla. (Dos intentos previos -- las
 * semanas de ventas, y luego 4 semanas parejas de calendario -- fallaron
 * exactamente por asumir una fórmula de fechas en vez de leer el dato.)
 *
 * KPIs de la semana vigente -- se toma como "vigente" la semana con el
 * número más alto que ya tenga captura ese mes (el equipo llena las
 * semanas en orden, así que la última capturada es la actual). Si el mes
 * todavía no tiene ninguna fila, no hay semana que mostrar.
 */
export async function kpisMarketingSemanaActual(vendedorId: string, periodoId: string): Promise<KpiMarketingSemanaActual> {
  const supabase = await createClient();
  const { data: periodo } = await supabase.from("periodos").select("anio, mes").eq("id", periodoId).maybeSingle();
  if (!periodo) return { semana: null, inicio: null, fin: null, kpis: [] };

  const mesTexto = mesEspanolDe(periodo.mes);
  const { data } = await supabase
    .from("marketing_kpis")
    .select("*")
    .contains("responsable_ids", [vendedorId])
    .ilike("mes", mesTexto)
    .order("nombre_kpi", { ascending: true });
  const todas = (data as KpiMarketing[]) ?? [];
  if (todas.length === 0) return { semana: null, inicio: null, fin: null, kpis: [] };

  const semanaActual = Math.max(...todas.map((k) => numeroDeSemana(k.semana)).filter((n) => !Number.isNaN(n)));
  const kpis = todas.filter((k) => numeroDeSemana(k.semana) === semanaActual);
  const fechas = kpis.map((k) => k.cronograma_inicio).filter((f): f is string => f != null).sort();

  return {
    semana: Number.isFinite(semanaActual) ? semanaActual : null,
    inicio: fechas[0] ?? null,
    fin: fechas[fechas.length - 1] ?? null,
    kpis,
  };
}

export type CategoriaMarketingCoach = "leads" | "engagement" | "respuesta" | "crm" | "contenido" | "general";

export interface AccionMarketingCoach {
  categoria: CategoriaMarketingCoach;
  nombre_kpi: string;
  diagnostico: string;
  mensaje: string;
}

/**
 * Biblioteca chica de tácticas por tipo de métrica -- coincide contra el
 * nombre real del KPI (nombre_kpi), no contra un id inventado, porque el
 * catálogo de KPIs en Monday puede crecer sin que este código se entere.
 * Una métrica que no matchea ningún patrón cae en el mensaje "general".
 */
/**
 * Quién corre campañas PAGADAS (Meta Ads / Google Ads / Pinterest Ads) --
 * confirmado el 2026-09-14 contra los tableros reales de Monday (ADS |
 * KPIS y PINTEREST | KPIS son de Alan, sin columna de persona propia).
 * Para esta gente, "leads/MQL/CTR en rojo" se resuelve ajustando
 * presupuesto/segmentación de campaña, NO variando formato de post
 * orgánico -- son acciones distintas, y darle a Alan el consejo de
 * "prueba un video vs. una imagen" no es información accionable para
 * alguien que gasta presupuesto de pauta, no que publica contenido.
 */
const PROPIETARIOS_ADS_PAGADOS = new Set<string>([
  "0ea16abc-3ed3-4910-87a7-e9026ddf8626", // Alan Morales Vega
]);

/**
 * Biblioteca chica de tácticas por tipo de métrica -- coincide contra el
 * nombre real del KPI (nombre_kpi), no contra un id inventado, porque el
 * catálogo de KPIs en Monday puede crecer sin que este código se entere.
 * Una métrica que no matchea ningún patrón cae en el mensaje "general".
 * Las categorías leads/engagement tienen una variante para quien corre
 * pauta pagada (ver PROPIETARIOS_ADS_PAGADOS) -- el resto del equipo
 * (orgánico/contenido) recibe la táctica original.
 */
const TACTICAS_MARKETING_POR_KPI: Array<{
  patron: RegExp; categoria: CategoriaMarketingCoach; tactica: string; tacticaAdsPagados?: string;
}> = [
  { patron: /leads?\s+calificados?/i, categoria: "leads",
    tactica: "Revisa el criterio de calificación con ventas -- puede que el volumen esté bien pero la calidad se esté cayendo antes de tiempo. Prioriza los canales que ya te han dado leads calificados este mes.",
    tacticaAdsPagados: "Revisa el desempeño por campaña en Meta/Google Ads: pausa o baja presupuesto a las de mayor gasto con menor tasa de leads calificados y redistribúyelo a las que sí convierten. Casi siempre es un problema de segmentación/audiencia, no de creatividad." },
  { patron: /\bmql\b|\bsql\b/i, categoria: "leads",
    tactica: "Si los leads entran pero no avanzan, revisa el mensaje de las campañas activas -- suele ser un problema de segmentación, no de volumen.",
    tacticaAdsPagados: "Compara qué campaña específica está aportando los leads que sí avanzan a MQL/SQL contra las que solo aportan volumen -- mueve presupuesto hacia la que convierte en vez de ajustar el copy de todas por igual." },
  { patron: /tiempo.*respuesta/i, categoria: "respuesta",
    tactica: "Ten plantillas de primera respuesta listas para los canales más lentos y activa notificaciones inmediatas de mensajes nuevos." },
  { patron: /tiempo.*asignaci[oó]n/i, categoria: "respuesta",
    tactica: "Automatiza la asignación de leads en cuanto entren -- cada minuto sin dueño baja la probabilidad real de conversión." },
  { patron: /engagement/i, categoria: "engagement",
    tactica: "Prueba variar el formato de los próximos 3 posts (video corto vs. imagen estática) y compara el engagement real entre ellos." },
  { patron: /\bctr\b/i, categoria: "engagement",
    tactica: "Revisa el hook de los primeros 3 segundos (o la primera línea del copy) -- ahí se decide la mayoría de los clics.",
    tacticaAdsPagados: "Revisa el creativo y la segmentación de las campañas activas: un CTR bajo casi siempre es fatiga de creativo (cambia ángulo/formato del anuncio) o audiencia mal afinada -- no un tema de copy." },
  { patron: /exactitud.*(crm|registro)|registro.*(crm|monday)/i, categoria: "crm",
    tactica: "Bloquea 15 minutos al final del día solo para actualizar CRM/Monday -- un dato incompleto hoy afecta a todo el equipo mañana, no solo a Marketing." },
  { patron: /contenido|im[aá]genes|pines|visitas? web|cambios? en la web/i, categoria: "contenido",
    tactica: "Adelanta el contenido de la próxima semana desde ahora para no depender de producción de último momento." },
];

function tacticaMarketingPara(nombreKpi: string, vendedorId: string): { categoria: CategoriaMarketingCoach; tactica: string } {
  const esAdsPagados = PROPIETARIOS_ADS_PAGADOS.has(vendedorId);
  const match = TACTICAS_MARKETING_POR_KPI.find((t) => t.patron.test(nombreKpi));
  if (!match) {
    return { categoria: "general", tactica: "Revisa qué cambió esta semana respecto a las semanas que sí cumplieron la meta -- casi siempre hay una causa concreta identificable, no solo variación normal." };
  }
  return { categoria: match.categoria, tactica: esAdsPagados && match.tacticaAdsPagados ? match.tacticaAdsPagados : match.tactica };
}

const UNIDAD_SUFIJO: Record<string, string> = { Porcentaje: "%", Tiempo: " min" };

/**
 * Diagnóstico de la semana vigente: un mensaje por cada KPI en Amarillo o
 * Rojo (los Rojo primero), con la brecha real resultado-vs-meta y una
 * táctica concreta según el tipo de métrica -- 100% derivado de datos ya
 * calculados por Monday (Meta/Resultado/Semáforo), sin inventar ningún
 * umbral nuevo. Si todo el semáforo de la semana está en Verde, regresa
 * vacío (la UI muestra el estado "sin focos" igual que Coach Comercial).
 */
export async function diagnosticoMarketingCoach(vendedorId: string, periodoId: string): Promise<AccionMarketingCoach[]> {
  const { kpis } = await kpisMarketingSemanaActual(vendedorId, periodoId);
  if (kpis.length === 0) return [];

  const enRiesgo = kpis
    .filter((k) => k.semaforo === "Rojo" || k.semaforo === "Amarillo")
    .sort((a) => (a.semaforo === "Rojo" ? -1 : 1));
  if (enRiesgo.length === 0) return [];

  return enRiesgo.map((k) => {
    const { categoria, tactica } = tacticaMarketingPara(k.nombre_kpi, vendedorId);
    const sufijo = k.unidad ? UNIDAD_SUFIJO[k.unidad] ?? "" : "";
    const brecha = k.meta != null && k.resultado != null ? k.meta - k.resultado : null;
    const diagnostico = k.semaforo === "Rojo" ? `${k.nombre_kpi} -- en rojo` : `${k.nombre_kpi} -- en amarillo`;
    const mensaje =
      `${k.nombre_kpi}: vas en ${k.resultado ?? "—"}${sufijo} de una meta de ${k.meta ?? "—"}${sufijo}` +
      (brecha != null && brecha > 0 ? ` (te faltan ${brecha.toFixed(1)}${sufijo})` : "") +
      `. ${tactica}`;
    return { categoria, nombre_kpi: k.nombre_kpi, diagnostico, mensaje };
  });
}

export interface RetoSemanaMarketing {
  semana: number;
  etiqueta: string;
  inicio: string;
  fin: string;
  esSemanaActual: boolean;
  totalKpis: number;
  cumplidos: number;
  amarillos: number;
  rojos: number;
  detalleKpis: Array<{ nombre_kpi: string; semaforo: "Verde" | "Amarillo" | "Rojo" }>;
  estatus: EstatusReto;
}

export interface DisciplinaMarketing {
  semanas: RetoSemanaMarketing[];
  rachaSemanas: number;
}

/**
 * Ritmo semanal S1-S4, calcado de disciplinaComercial() pero agregando el
 * semáforo de Monday en vez de recalcular metas propias: Cumplido si toda
 * la semana está en Verde, En progreso si hay Amarillo sin ningún Rojo,
 * No alcanzado si hay al menos un Rojo. Semanas futuras quedan
 * "pendiente" (mismo criterio que ventas: no se puede fallar o cumplir
 * algo que no ha pasado).
 */
export async function disciplinaMarketing(vendedorId: string, periodoId: string): Promise<DisciplinaMarketing | null> {
  const supabase = await createClient();
  const { data: periodo } = await supabase.from("periodos").select("mes").eq("id", periodoId).maybeSingle();
  if (!periodo) return null;

  const mesTexto = mesEspanolDe(periodo.mes);
  const { data } = await supabase
    .from("marketing_kpis")
    .select("nombre_kpi, semaforo, semana, cronograma_inicio")
    .contains("responsable_ids", [vendedorId])
    .ilike("mes", mesTexto);
  const todas = (data as Array<{
    nombre_kpi: string; semaforo: "Verde" | "Amarillo" | "Rojo" | null;
    semana: string | null; cronograma_inicio: string | null;
  }>) ?? [];
  if (todas.length === 0) return null;

  const numerosSemana = [...new Set(todas.map((k) => numeroDeSemana(k.semana)).filter((n) => !Number.isNaN(n)))]
    .sort((a, b) => a - b);
  if (numerosSemana.length === 0) return null;
  const semanaMax = Math.max(...numerosSemana);
  const ordenSemaforo = { Rojo: 0, Amarillo: 1, Verde: 2 } as const;

  const filas: RetoSemanaMarketing[] = numerosSemana.map((n) => {
    const kpis = todas.filter((k) => numeroDeSemana(k.semana) === n);
    const fechas = kpis.map((k) => k.cronograma_inicio).filter((f): f is string => f != null).sort();
    const conColor = kpis.filter((k): k is typeof k & { semaforo: "Verde" | "Amarillo" | "Rojo" } => k.semaforo != null);
    const cumplidos = conColor.filter((k) => k.semaforo === "Verde").length;
    const amarillos = conColor.filter((k) => k.semaforo === "Amarillo").length;
    const rojos = conColor.filter((k) => k.semaforo === "Rojo").length;
    const detalleKpis = [...conColor]
      .sort((a, b) => ordenSemaforo[a.semaforo] - ordenSemaforo[b.semaforo])
      .map((k) => ({ nombre_kpi: k.nombre_kpi, semaforo: k.semaforo }));
    const estatus: EstatusReto = conColor.length === 0 ? "sin_dato" : rojos > 0 ? "no_alcanzado" : amarillos > 0 ? "en_progreso" : "cumplido";

    return {
      semana: n,
      etiqueta: `S${n}`,
      inicio: fechas[0] ?? "",
      fin: fechas[fechas.length - 1] ?? "",
      esSemanaActual: n === semanaMax,
      totalKpis: conColor.length,
      cumplidos, amarillos, rojos, detalleKpis, estatus,
    };
  });

  let rachaSemanas = 0;
  for (let i = filas.length - 1; i >= 0; i--) {
    if (filas[i].estatus === "cumplido") rachaSemanas++; else break;
  }

  return { semanas: filas, rachaSemanas };
}

export interface ResumenMarketingMes {
  periodoId: string;
  etiqueta: string;
  verdes: number;
  amarillos: number;
  rojos: number;
  totalKpis: number;
  detalleKpis: Array<{ nombre_kpi: string; semaforo: "Verde" | "Amarillo" | "Rojo" }>;
}

/**
 * Resumen del mes completo (verde/amarillo/rojo, y el detalle de QUÉ KPI
 * fue cada color) para varios periodos a la vez -- histórico combinado,
 * sin tener que cambiar el selector uno por uno. Mismo detalle por KPI
 * que ya usa disciplinaMarketing() por semana; con esto ya se puede armar
 * un Coach de Marketing retrospectivo (no solo de la semana vigente),
 * sin pedir nada nuevo a Monday -- ver diagnosticoMarketingCoach() para
 * el patrón de mensaje por KPI que se reutilizaría.
 */
export async function historialMarketingMensual(vendedorId: string, periodoIds: string[]): Promise<ResumenMarketingMes[]> {
  const supabase = await createClient();
  const { data: periodosData } = await supabase
    .from("periodos").select("id, etiqueta, mes").in("id", periodoIds);
  const periodosPorId = new Map((periodosData ?? []).map((p) => [p.id, p]));

  const resultados = await Promise.all(periodoIds.map(async (id): Promise<ResumenMarketingMes | null> => {
    const p = periodosPorId.get(id);
    if (!p) return null;

    const { data } = await supabase
      .from("marketing_kpis")
      .select("nombre_kpi, semaforo")
      .contains("responsable_ids", [vendedorId])
      .ilike("mes", mesEspanolDe(p.mes));
    const kpis = (data as Array<{ nombre_kpi: string; semaforo: "Verde" | "Amarillo" | "Rojo" | null }>) ?? [];
    const ordenSemaforo = { Rojo: 0, Amarillo: 1, Verde: 2 } as const;

    // Un mismo KPI aparece una vez por semana (hasta 4 veces al mes) -- se
    // agrupa por nombre y se queda con el peor semáforo del mes, para no
    // repetir 4 chips idénticos de la misma métrica.
    const peorPorKpi = new Map<string, "Verde" | "Amarillo" | "Rojo">();
    for (const k of kpis) {
      if (!k.semaforo) continue;
      const actual = peorPorKpi.get(k.nombre_kpi);
      if (!actual || ordenSemaforo[k.semaforo] < ordenSemaforo[actual]) peorPorKpi.set(k.nombre_kpi, k.semaforo);
    }
    const detalleKpis = [...peorPorKpi.entries()]
      .sort((a, b) => ordenSemaforo[a[1]] - ordenSemaforo[b[1]])
      .map(([nombre_kpi, semaforo]) => ({ nombre_kpi, semaforo }));

    return {
      periodoId: id,
      etiqueta: p.etiqueta,
      verdes: kpis.filter((k) => k.semaforo === "Verde").length,
      amarillos: kpis.filter((k) => k.semaforo === "Amarillo").length,
      rojos: kpis.filter((k) => k.semaforo === "Rojo").length,
      totalKpis: kpis.length,
      detalleKpis,
    };
  }));

  return resultados.filter((r): r is ResumenMarketingMes => r !== null);
}

export interface MetricaCanal {
  tablero: string;
  nombreMetrica: string;
  semana: string | null;
  valor: number | null;
}

const ETIQUETA_TABLERO: Record<string, string> = {
  individual_engagement: "Engagement individual",
  ctr_individual: "CTR individual",
};

/**
 * Métricas por canal con columna de persona real (marketing_metricas_canal
 * -- ver monday-canales.ts). Se toma la semana más alta presente por cada
 * (tablero, métrica), mismo criterio de "vigente" que kpisMarketingSemanaActual().
 */
export async function metricasCanalDelVendedor(vendedorId: string): Promise<MetricaCanal[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("marketing_metricas_canal")
    .select("tablero, nombre_metrica, semana, valor")
    .contains("responsable_ids", [vendedorId]);
  const filas = (data as Array<{ tablero: string; nombre_metrica: string; semana: string | null; valor: number | null }>) ?? [];

  const porTableroYMetrica = new Map<string, typeof filas>();
  for (const f of filas) {
    const clave = `${f.tablero}|${f.nombre_metrica}`;
    const grupo = porTableroYMetrica.get(clave) ?? [];
    grupo.push(f);
    porTableroYMetrica.set(clave, grupo);
  }

  return [...porTableroYMetrica.values()].map((grupo) => {
    const masReciente = grupo.reduce((mejor, f) => {
      const nMejor = numeroDeSemana(mejor.semana);
      const nActual = numeroDeSemana(f.semana);
      return !Number.isNaN(nActual) && (Number.isNaN(nMejor) || nActual > nMejor) ? f : mejor;
    });
    return {
      tablero: ETIQUETA_TABLERO[masReciente.tablero] ?? masReciente.tablero,
      nombreMetrica: masReciente.nombre_metrica,
      semana: masReciente.semana,
      valor: masReciente.valor,
    };
  });
}

export interface TareaMarketing {
  id: number;
  vendedor_id: string;
  titulo: string;
  descripcion: string | null;
  tipo: "cuota_mensual" | "cuota_semanal" | "suelta";
  cantidad_requerida: number | null;
  cantidad_actual: number | null;
  fecha_limite: string;
  dias_para_vencer: number;
}

/** Pendientes/tareas de Marketing abiertas (marketing_tareas), con días para vencer (negativo = atrasada). */
export async function tareasMarketing(vendedorId?: string): Promise<TareaMarketing[]> {
  const supabase = await createClient();
  let q = supabase.from("marketing_tareas").select("*").eq("estatus", "pendiente");
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.order("fecha_limite", { ascending: true });

  const hoy = inicioDiaCDMX();
  return ((data as Array<{
    id: number; vendedor_id: string; titulo: string; descripcion: string | null;
    tipo: "cuota_mensual" | "cuota_semanal" | "suelta"; cantidad_requerida: number | null; cantidad_actual: number | null;
    fecha_limite: string;
  }>) ?? []).map((t) => ({
    ...t,
    dias_para_vencer: Math.round((new Date(`${t.fecha_limite}T06:00:00Z`).getTime() - hoy.getTime()) / 86_400_000),
  }));
}

export interface NotaGestion {
  id: number;
  vendedor_id: string;
  tipo: "llamada_atencion" | "reconocimiento" | "recordatorio";
  titulo: string;
  detalle: string | null;
  creado_en: string;
  /** Etiqueta de periodo libre (ej. "mes de septiembre", "mes de agosto y septiembre") -- cuando está presente, sustituye la fecha de creación formateada en la tarjeta. */
  periodo_etiqueta: string | null;
  /** Fecha real de registro en el sistema (opcional): se muestra aparte de la fecha/periodo de los hechos. */
  registrado_en: string | null;
}

/** Notas de gestión individual (marketing_notas) -- antecedente permanente, no un pendiente con fecha límite. */
export async function notasGestionMarketing(vendedorId?: string): Promise<NotaGestion[]> {
  const supabase = await createClient();
  let q = supabase.from("marketing_notas").select("*");
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.order("creado_en", { ascending: false });
  return (data as NotaGestion[]) ?? [];
}

/** Igual que notasGestionMarketing(), pero para el equipo comercial (notas_gestion_ventas) -- se muestra en /vendedor/[id]. */
export async function notasGestionVenta(vendedorId?: string): Promise<NotaGestion[]> {
  const supabase = await createClient();
  let q = supabase.from("notas_gestion_ventas").select("*");
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  const { data } = await q.order("creado_en", { ascending: false });
  return (data as NotaGestion[]) ?? [];
}

/* ------------------------------------------------------------------ */
/* Panel de Gerente de Marketing (Dana) -- 5 KPIs del "Perfil vigente   */
/* de Gerente de Marketing": Leads Calificados, CPL/Conversión, ROAS,  */
/* Cumplimiento del Calendario (pendiente de integrar) y Crecimiento   */
/* de Ecosistema Digital. Área/mes, no por persona.                    */
/* ------------------------------------------------------------------ */

const PLATAFORMAS_ROAS = ["google", "meta", "tiktok", "pinterest"] as const;

/**
 * "¿Cómo llegó?" de Monday es texto libre capturado por los vendedores al
 * cerrar -- no hay una columna de "plataforma de ads". Se mapea lo que
 * confirmó Pris: "Ads"/"Adds" (typo repetido en el tablero) -- y también
 * "Llamada"/"Llamadas" y "Formulario", que son resultado de esas mismas
 * campañas -- van a la fila "Ads" (etiqueta de la plataforma "google" en
 * PLATAFORMAS_ROAS); "Facebook" + "Instagram" = Meta. No hay ninguna fila
 * de "Pinterest" ni "TikTok" en como_llego todavía -- su ROAS sale en 0
 * hasta que exista un cierre atribuido a esa plataforma.
 */
const CANAL_A_PLATAFORMA: Record<string, (typeof PLATAFORMAS_ROAS)[number]> = {
  ads: "google",
  adds: "google",
  llamada: "google",
  llamadas: "google",
  formulario: "google",
  facebook: "meta",
  instagram: "meta",
};

export interface KpiGerentePlataforma {
  plataforma: (typeof PLATAFORMAS_ROAS)[number];
  gasto: number | null;
  nota: string | null;
  ventasAtribuidasIva: number;
  roas: number | null;
}

export interface KpiGerenteMes {
  periodoId: string;
  mes: string;
  leadsCalificados: number;
  totalLeads: number | null;
  leadsCalificadosReal: number | null;
  pctCalificados: number | null;
  mql: number;
  mqlReal: number | null;
  conversionMqlSql: number | null;
  presupuestoAds: number | null;
  gastoAdsReal: number | null;
  cpl: number | null;
  plataformas: KpiGerentePlataforma[];
}

export interface SeguidorRed {
  red: string;
  fecha: string;
  seguidores: number;
}

export interface CumplimientoPersona {
  persona: string;
  pct: number | null;
}

export interface CumplimientoMes {
  periodoId: string;
  mes: string;
  personas: CumplimientoPersona[];
  pendientes: string[];
  pctGeneral: number | null;
}

export interface PanelGerenteMarketing {
  meses: KpiGerenteMes[];
  seguidores: SeguidorRed[];
  cumplimientoCalendario: CumplimientoMes[];
}

/**
 * Cumplimiento del Calendario (KPI 4) -- Pris confirmó que el criterio
 * real es el promedio de las piezas/tiempos que YA capturan Santiago y
 * Xuan (ambos con meta 95%) más los tiempos de respuesta de Melissa
 * (en minutos, se convierten a % contra su propia meta: más rápido que
 * la meta = 100%, tope en 100 para no inflar el promedio con semanas muy
 * por debajo del objetivo). Alan todavía no tiene un KPI equivalente
 * definido en Monday -- se marca como pendiente en vez de inventarle un
 * número, hasta que Dana lo dé de alta.
 */
const FUENTES_CUMPLIMIENTO: Array<{ persona: string; nombreKpi: string; unidad: "Porcentaje" | "Tiempo" }> = [
  { persona: "Santiago", nombreKpi: "Piezas entregadas en tiempo SANTI", unidad: "Porcentaje" },
  { persona: "Xuan", nombreKpi: "Piezas entregadas en tiempo XUAN", unidad: "Porcentaje" },
  { persona: "Melissa", nombreKpi: "Tiempo promedio de respuesta RRSS", unidad: "Tiempo" },
  { persona: "Melissa", nombreKpi: "Tiempo promedio de asignación de leads RRSS", unidad: "Tiempo" },
];
const PERSONAS_CON_KPI_DEFINIDO = new Set(FUENTES_CUMPLIMIENTO.map((f) => f.persona));
const PENDIENTES_CUMPLIMIENTO = ["Alan"]; // sin KPI de cumplimiento definido todavía -- Dana debe darlo de alta en Monday.

/** Panel de los 5 KPIs del perfil de Gerente de Marketing, para los periodos (meses calendario) dados. */
export async function panelGerenteMarketing(periodoIds: string[]): Promise<PanelGerenteMarketing> {
  const supabase = await createClient();

  const [periodosRes, kpisRes, gastoRes, gastoPlataformaRes, seguidoresRes, dealsRes, cumplimientoKpisRes, calificacionRes] = await Promise.all([
    supabase.from("periodos").select("id, mes").in("id", periodoIds),
    supabase.from("marketing_kpis").select("nombre_kpi, mes, resultado").in("nombre_kpi", ["Leads calificados generados", "MQL"]),
    supabase.from("marketing_gasto_ads").select("periodo_id, presupuesto, gasto_real").in("periodo_id", periodoIds),
    supabase.from("marketing_gasto_ads_plataforma").select("periodo_id, plataforma, gasto, nota").in("periodo_id", periodoIds),
    supabase.from("marketing_seguidores").select("red, fecha, seguidores").order("fecha", { ascending: true }),
    supabase.from("v_deals_operativo").select("periodo_id, como_llego, monto_atribuido_con_iva")
      .in("periodo_id", periodoIds).eq("cerrado_ganado", true).not("como_llego", "is", null),
    supabase.from("marketing_kpis").select("nombre_kpi, mes, resultado, meta")
      .in("nombre_kpi", FUENTES_CUMPLIMIENTO.map((f) => f.nombreKpi)),
    supabase.from("marketing_calificacion_leads").select("periodo_id, total_leads, calificados, mql").in("periodo_id", periodoIds),
  ]);

  const calificacionPorPeriodo = new Map(
    (calificacionRes.data as Array<{ periodo_id: string; total_leads: number; calificados: number; mql: number | null }> ?? [])
      .map((c) => [c.periodo_id, c]),
  );

  const periodosPorId = new Map((periodosRes.data as Array<{ id: string; mes: number }> ?? []).map((p) => [p.id, p.mes]));
  const kpis = (kpisRes.data as Array<{ nombre_kpi: string; mes: string; resultado: number | null }>) ?? [];
  const gastoAgregado = new Map(
    (gastoRes.data as Array<{ periodo_id: string; presupuesto: number | null; gasto_real: number }> ?? [])
      .map((g) => [g.periodo_id, g]),
  );
  const gastoPlataforma = (gastoPlataformaRes.data as Array<{ periodo_id: string; plataforma: string; gasto: number | null; nota: string | null }>) ?? [];
  const deals = (dealsRes.data as Array<{ periodo_id: string; como_llego: string; monto_atribuido_con_iva: number | null }>) ?? [];

  const meses: KpiGerenteMes[] = periodoIds.map((periodoId) => {
    const mesNum = periodosPorId.get(periodoId);
    const mesTexto = mesNum ? mesEspanolDe(mesNum) : "";

    const leadsCalificados = kpis
      .filter((k) => k.nombre_kpi === "Leads calificados generados" && k.mes === mesTexto)
      .reduce((acc, k) => acc + (k.resultado ?? 0), 0);
    const mql = kpis
      .filter((k) => k.nombre_kpi === "MQL" && k.mes === mesTexto)
      .reduce((acc, k) => acc + (k.resultado ?? 0), 0);
    const calificacion = calificacionPorPeriodo.get(periodoId) ?? null;
    const calificadosReal = calificacion?.calificados ?? null;
    const mqlReal = calificacion?.mql ?? null;

    // "Gasto real ads" de este KPI es TODO lo invertido ese mes (Ads/Google +
    // Meta + TikTok + Pinterest sumados) -- no solo Google. marketing_gasto_ads
    // (gastoAgregado) resultó ser, en la práctica, siempre el mismo número que
    // el de la plataforma "google" -- Pris lo confirmó como el gasto real de
    // Ads específicamente, no un agregado real de todas las plataformas.
    const gastoTotalPlataformas = gastoPlataforma
      .filter((g) => g.periodo_id === periodoId)
      .reduce((acc, g) => acc + (g.gasto ?? 0), 0);
    const presupuesto = gastoAgregado.get(periodoId)?.presupuesto ?? null;
    // CPL y Conversión usan el % REAL de Leads Calificados (KPI1, cruzado con
    // HubSpot) -- no la cuota semanal auto-reportada, que resultó ser un
    // número distinto y sin el mismo respaldo (ver KPI1 más arriba).
    const cpl = gastoTotalPlataformas > 0 && calificadosReal && calificadosReal > 0 ? gastoTotalPlataformas / calificadosReal : null;

    const ventasPorPlataforma = new Map<string, number>();
    for (const d of deals) {
      if (d.periodo_id !== periodoId) continue;
      const plataforma = CANAL_A_PLATAFORMA[d.como_llego.trim().toLowerCase()];
      if (!plataforma) continue;
      ventasPorPlataforma.set(plataforma, (ventasPorPlataforma.get(plataforma) ?? 0) + (d.monto_atribuido_con_iva ?? 0));
    }

    const plataformas: KpiGerentePlataforma[] = PLATAFORMAS_ROAS.map((plataforma) => {
      const g = gastoPlataforma.find((gp) => gp.periodo_id === periodoId && gp.plataforma === plataforma);
      const ventasAtribuidasIva = ventasPorPlataforma.get(plataforma) ?? 0;
      return {
        plataforma,
        gasto: g?.gasto ?? null,
        nota: g?.nota ?? null,
        ventasAtribuidasIva,
        roas: g?.gasto ? ventasAtribuidasIva / g.gasto : null,
      };
    });

    return {
      periodoId,
      mes: mesTexto,
      leadsCalificados,
      totalLeads: calificacion?.total_leads ?? null,
      leadsCalificadosReal: calificadosReal,
      pctCalificados: calificacion && calificacion.total_leads > 0 ? (calificacion.calificados / calificacion.total_leads) * 100 : null,
      mql,
      mqlReal,
      conversionMqlSql: mqlReal != null && mqlReal > 0 && calificadosReal != null ? (calificadosReal / mqlReal) * 100 : null,
      presupuestoAds: presupuesto,
      gastoAdsReal: gastoTotalPlataformas > 0 ? gastoTotalPlataformas : null,
      cpl,
      plataformas,
    };
  });

  const cumplimientoKpis = (cumplimientoKpisRes.data as Array<{
    nombre_kpi: string; mes: string; resultado: number | null; meta: number | null;
  }>) ?? [];

  const cumplimientoCalendario: CumplimientoMes[] = periodoIds.map((periodoId) => {
    const mesNum = periodosPorId.get(periodoId);
    const mesTexto = mesNum ? mesEspanolDe(mesNum) : "";

    const personas: CumplimientoPersona[] = [...PERSONAS_CON_KPI_DEFINIDO].map((persona) => {
      // Cada fuente de esta persona aporta el promedio de sus semanas del
      // mes (ya en 0-100: directo si es "Porcentaje", o meta/resultado
      // topado en 100 si es "Tiempo", donde menos minutos es mejor).
      const promediosPorFuente = FUENTES_CUMPLIMIENTO
        .filter((f) => f.persona === persona)
        .map((f) => {
          const filas = cumplimientoKpis.filter((k) => k.nombre_kpi === f.nombreKpi && k.mes === mesTexto && k.resultado != null);
          if (filas.length === 0) return null;
          const valores = filas.map((k) =>
            f.unidad === "Porcentaje" ? (k.resultado as number) : Math.min(100, ((k.meta ?? 0) / (k.resultado as number)) * 100),
          );
          return valores.reduce((acc, v) => acc + v, 0) / valores.length;
        })
        .filter((v): v is number => v != null);

      return {
        persona,
        pct: promediosPorFuente.length > 0 ? promediosPorFuente.reduce((acc, v) => acc + v, 0) / promediosPorFuente.length : null,
      };
    });

    const conDato = personas.filter((p): p is { persona: string; pct: number } => p.pct != null);

    return {
      periodoId,
      mes: mesTexto,
      personas,
      pendientes: PENDIENTES_CUMPLIMIENTO,
      pctGeneral: conDato.length > 0 ? conDato.reduce((acc, p) => acc + p.pct, 0) / conDato.length : null,
    };
  });

  return { meses, seguidores: (seguidoresRes.data as SeguidorRed[]) ?? [], cumplimientoCalendario };
}
