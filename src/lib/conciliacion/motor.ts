/**
 * Motor de conciliación comercial HubSpot × Monday × Odoo.
 *
 * Función pura: recibe los registros de las tres plataformas, los ajustes
 * de la bitácora y las metas, y devuelve el resultado conciliado completo
 * (negocio por negocio, mes, trimestre, año, tabla puente, alertas y
 * escenarios). Todas las cifras de /conciliacion y del Comparativo de
 * Ventas salen de aquí; ninguna tarjeta trae valores fijos.
 *
 * Metodología permanente (validada por Pris el 2026-12-09, ver
 * DOCUMENTACION_MAESTRA.md §8.13):
 *  1. Fiscal: HubSpot, Monday y Odoo van SIN IVA; se compara contra la
 *     meta CON IVA multiplicando por 1.16.
 *  2. Venta base: negocios Ganados del pipeline comercial, campo `amount`
 *     de HubSpot, por fecha de cierre en CDMX (fecha comercial).
 *     Excepción (regla de Pris, 2026-12-10): si los pedidos confirmados de
 *     Odoo del negocio, sumados y sin viáticos, superan el monto de HubSpot
 *     (cuando se suben más ventas en Odoo y HubSpot/Monday no se
 *     actualizan), se toma el monto de Odoo. Si Odoo es menor no se cambia:
 *     queda como alerta hasta que Pris la valide.
 *  3. Viáticos: cuentan para la meta. Odoo es la fuente principal (líneas
 *     de viáticos de pedidos confirmados ligados por hubspot_deal_id);
 *     Monday solo complementa si Odoo no trae viáticos para ese negocio.
 *     Nunca se suman ambas fuentes. Se excluyen los de pedidos cancelados o
 *     bonificados (pedido confirmado con neto ≤ 0). Si ya están dentro del
 *     monto de HubSpot solo se separan como renglón; si HubSpot está en $0
 *     o hay ajuste validado, se suman; si no se puede determinar, se
 *     separan igual (supuesto prudente, el total no cambia) y quedan como
 *     alerta: si resultan adicionales, el escenario de pendientes los suma.
 *  4. Cancelaciones: un Ganado cuyos pedidos en Odoo están todos cancelados
 *     (o confirmado en $0) NO se excluye solo: queda como alerta hasta que
 *     Pris lo valide en la bitácora.
 *  5. Ajustes validados: sustituyen el monto de la fuente para el
 *     cumplimiento; nunca se presentan como facturado o cobrado.
 */

export const IVA = 1.16;

/* ------------------------------------------------------------------ */
/* Entradas                                                            */
/* ------------------------------------------------------------------ */

export interface DealHubspot {
  hubspot_id: string;
  nombre: string | null;
  monto_sin_iva: number | null;
  /** Fecha comercial ya convertida a calendario CDMX: YYYY-MM-DD */
  fecha_cierre: string | null;
}

export interface FilaMonday {
  hubspot_id: string | null;
  monto_atribuido: number | null;
  viaticos: number | null;
  /** YYYY-MM-DD (columna Fecha de Cierre del tablero) */
  fecha_cierre: string | null;
}

export interface PedidoOdoo {
  pedido: string;
  estado: string;
  fecha_pedido: string | null;
  monto_sin_iva: number;
  viaticos_sin_iva: number;
  facturado_con_iva: number | null;
  hubspot_deal_id: string | null;
}

export type TipoAjuste = "monto_validado" | "exclusion" | "viaticos_adicionales" | "revision";

export interface Ajuste {
  hubspot_id: string;
  tipo: TipoAjuste;
  monto_sin_iva: number | null;
  estado: "validado" | "pendiente" | "descartado";
  motivo: string;
  validado_por: string | null;
  fecha_validacion: string | null;
}

export interface Parametros {
  /** YYYY-MM-DD */
  corte: string;
  meta_anual_con_iva: number;
  forecast_conservador_sin_iva: number | null;
  forecast_base_sin_iva: number | null;
  forecast_optimista_sin_iva: number | null;
  meses_conciliados: number[];
}

export interface EntradaConciliacion {
  deals: DealHubspot[];
  monday: FilaMonday[];
  odoo: PedidoOdoo[];
  ajustes: Ajuste[];
  /** Meta mensual CON IVA, índice 0 = enero. null si no está capturada. */
  metasMensualesConIva: Array<number | null>;
  parametros: Parametros;
}

/* ------------------------------------------------------------------ */
/* Salidas                                                             */
/* ------------------------------------------------------------------ */

export type InclusionViaticos = "sin_viaticos" | "incluidos" | "adicionales" | "por_validar";
export type EstadoNegocio = "conciliado" | "ajuste_validado" | "excluido" | "por_validar";

export interface NegocioConciliado {
  hubspotId: string;
  nombre: string;
  fechaComercial: string;
  mes: number; // 1-12
  montoHubspot: number;
  montoMonday: number | null;
  viaticosMonday: number;
  montoOdooConfirmado: number;
  montoOdooCancelado: number;
  viaticosOdoo: number;
  pedidosOdoo: string[];
  facturadoOdooConIva: number;
  /** Venta del negocio sin viáticos, sin IVA, después de ajustes */
  ventaSinViaticos: number;
  /** Viáticos conciliados (de la fuente elegida) */
  viaticos: number;
  fuenteViaticos: "Odoo" | "Monday" | null;
  inclusionViaticos: InclusionViaticos;
  /** Viáticos que no estaban en el monto de HubSpot y se suman */
  viaticosAdicionales: number;
  /** Ajuste por cancelación, duplicidad o monto validado (negativo = resta) */
  ajusteMonto: number;
  /** Regla de Pris (2026-12-10): los pedidos confirmados de Odoo, sumados, superan el monto de HubSpot y se toma el de Odoo */
  odooMayor?: boolean;
  /** Venta + viáticos, sin IVA: lo que cuenta para la meta */
  montoConciliado: number;
  motivo: string | null;
  estado: EstadoNegocio;
  alertas: string[];
}

export interface FilaMes {
  mes: number;
  etiqueta: string;
  ventaSinViaticos: number;
  viaticos: number;
  totalSinIva: number;
  totalConIva: number;
  metaConIva: number | null;
  cumplimientoPct: number | null;
  acumuladoConIva: number;
  metaAcumuladaConIva: number | null;
  cumplimientoAcumuladoPct: number | null;
  mondaySinIva: number;
  hubspotSinIva: number;
  odooConfirmadoSinIva: number;
  ajustesSinIva: number;
  parcial: boolean;
}

export interface FilaTrimestre {
  trimestre: number;
  totalConIva: number;
  metaConIva: number;
  cumplimientoPct: number | null;
  parcial: boolean;
}

export interface PasoPuente {
  paso: string;
  detalle: string;
  sinIva: number;
  conIva: number;
  puntos: number;
}

export interface Alerta {
  tipo: "pedido_cancelado" | "pedido_en_cero" | "viaticos_por_validar" | "venta_hubspot_en_cero" | "diferencia_mensual";
  hubspotId: string | null;
  nombre: string;
  mes: number | null;
  fecha: string | null;
  montoSinIva: number;
  detalle: string;
  /** Impacto potencial sobre el resultado si se confirma (sin IVA) */
  impactoSinIva: number;
}

export interface Escenario {
  nombre: string;
  descripcion: string;
  totalSinIva: number;
  totalConIva: number;
  cumplimientoPct: number;
}

export interface ResultadoConciliacion {
  corte: string;
  anio: number;
  negocios: NegocioConciliado[];
  meses: FilaMes[];
  trimestres: FilaTrimestre[];
  anual: {
    ventaSinViaticos: number;
    viaticos: number;
    totalSinIva: number;
    totalConIva: number;
    metaAnualConIva: number;
    cumplimientoPct: number;
    metaAcumuladaConIva: number;
    cumplimientoAcumuladoPct: number;
    faltanteConIva: number;
    hubspotOriginalSinIva: number;
  };
  puente: PasoPuente[];
  forecast: Array<{ escenario: string; mesConIva: number; mesPct: number | null; trimestrePct: number | null; anualConIva: number; anualPct: number }>;
  alertas: Alerta[];
  escenariosPendientes: Escenario[];
  viaticosResumen: {
    odooTotal: number;
    mondayTotal: number;
    mondaySustituidoPorOdoo: number;
    odooEnMismosNegocios: number;
    odooNoCapturadoEnMonday: number;
    mondayConservado: number;
    excluidosBonificados: number;
    excluidosCancelados: number;
    conciliados: number;
    negociosIncluidos: number;
    negociosAdicionales: number;
    negociosPorValidar: number;
  };
  /** Cobertura del cruce: negocios del periodo con y sin pedido en Odoo */
  cobertura: { negocios: number; conPedidoOdoo: number; sinPedidoOdoo: number; montoSinPedidoOdoo: number };
  avisos: string[];
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const CONFIRMADO = new Set(["sale", "done"]);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Redondeo a pesos que conserva el total (resto mayor): los meses suman exactamente el año. */
export function redondearConservandoTotal(valores: number[]): number[] {
  const total = Math.round(valores.reduce((a, b) => a + b, 0));
  const pisos = valores.map((v) => Math.floor(v));
  let falta = total - pisos.reduce((a, b) => a + b, 0);
  const orden = valores.map((v, i) => ({ i, resto: v - Math.floor(v) })).sort((a, b) => b.resto - a.resto);
  const res = [...pisos];
  for (const { i } of orden) {
    if (falta <= 0) break;
    res[i] += 1;
    falta -= 1;
  }
  return res;
}

function diasDelMes(anio: number, mes: number): number {
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}

/** HubSpot ya incluye los viáticos si su monto coincide (±5%) con el pedido confirmado de Odoo y está más cerca del total que del total sin viáticos. */
function viaticosIncluidosEnHubspot(montoHub: number, odooTotal: number, odooViaticos: number): boolean {
  if (odooTotal <= 0) return false;
  const aTotal = Math.abs(montoHub - odooTotal);
  const aSinViaticos = Math.abs(montoHub - (odooTotal - odooViaticos));
  return aTotal <= aSinViaticos && aTotal <= Math.max(50, 0.05 * odooTotal);
}

/* ------------------------------------------------------------------ */
/* Motor                                                               */
/* ------------------------------------------------------------------ */

export function conciliar(e: EntradaConciliacion): ResultadoConciliacion {
  const { parametros: p } = e;
  const anio = Number(p.corte.slice(0, 4));
  const mesCorte = Number(p.corte.slice(5, 7));
  const diaCorte = Number(p.corte.slice(8, 10));
  const avisos: string[] = [];

  // Índices por ID de negocio de HubSpot
  const mondayPorDeal = new Map<string, { monto: number; viaticos: number }>();
  const mondayPorMes = new Array(12).fill(0);
  for (const m of e.monday) {
    const fecha = m.fecha_cierre;
    if (fecha && Number(fecha.slice(0, 4)) === anio && fecha <= p.corte) {
      mondayPorMes[Number(fecha.slice(5, 7)) - 1] += (m.monto_atribuido ?? 0) + (m.viaticos ?? 0);
    }
    if (!m.hubspot_id) continue;
    const id = m.hubspot_id.trim();
    const acc = mondayPorDeal.get(id) ?? { monto: 0, viaticos: 0 };
    acc.monto += m.monto_atribuido ?? 0;
    acc.viaticos += m.viaticos ?? 0;
    mondayPorDeal.set(id, acc);
  }

  const odooPorDeal = new Map<string, PedidoOdoo[]>();
  for (const o of e.odoo) {
    if (!o.hubspot_deal_id) continue;
    const id = o.hubspot_deal_id.trim();
    odooPorDeal.set(id, [...(odooPorDeal.get(id) ?? []), o]);
  }

  const ajustesValidados = new Map<string, Ajuste[]>();
  const ajustesPendientes = new Map<string, Ajuste[]>();
  for (const a of e.ajustes) {
    const destino = a.estado === "validado" ? ajustesValidados : a.estado === "pendiente" ? ajustesPendientes : null;
    if (!destino) continue;
    destino.set(a.hubspot_id, [...(destino.get(a.hubspot_id) ?? []), a]);
  }

  const negocios: NegocioConciliado[] = [];
  const alertas: Alerta[] = [];
  const vista = new Set<string>();
  const vr = {
    odooTotal: 0, mondayTotal: 0, mondaySustituidoPorOdoo: 0, odooEnMismosNegocios: 0,
    odooNoCapturadoEnMonday: 0, mondayConservado: 0, excluidosBonificados: 0, excluidosCancelados: 0,
    conciliados: 0, negociosIncluidos: 0, negociosAdicionales: 0, negociosPorValidar: 0,
  };
  let hubspotOriginal = 0;

  for (const d of e.deals) {
    if (!d.fecha_cierre) continue;
    if (Number(d.fecha_cierre.slice(0, 4)) !== anio || d.fecha_cierre > p.corte) continue;
    if (vista.has(d.hubspot_id)) {
      avisos.push(`Negocio ${d.hubspot_id} repetido en la sincronización de HubSpot: se contó una sola vez.`);
      continue;
    }
    vista.add(d.hubspot_id);

    const mes = Number(d.fecha_cierre.slice(5, 7));
    const montoHub = d.monto_sin_iva ?? 0;
    hubspotOriginal += montoHub;
    const nombre = d.nombre ?? d.hubspot_id;

    const mon = mondayPorDeal.get(d.hubspot_id) ?? null;
    const pedidos = odooPorDeal.get(d.hubspot_id) ?? [];
    const conf = pedidos.filter((o) => CONFIRMADO.has(o.estado));
    const canc = pedidos.filter((o) => o.estado === "cancel");
    const odooConf = conf.reduce((a, o) => a + o.monto_sin_iva, 0);
    const odooViat = conf.reduce((a, o) => a + o.viaticos_sin_iva, 0);
    const odooCanc = canc.reduce((a, o) => a + o.monto_sin_iva, 0);
    const odooViatCanc = canc.reduce((a, o) => a + o.viaticos_sin_iva, 0);
    const facturado = conf.reduce((a, o) => a + (o.facturado_con_iva ?? 0), 0);

    const val = ajustesValidados.get(d.hubspot_id) ?? [];
    const exclusion = val.find((a) => a.tipo === "exclusion");
    const montoValidado = val.find((a) => a.tipo === "monto_validado");
    const viatValidados = val.find((a) => a.tipo === "viaticos_adicionales");

    const notas: string[] = [];
    let estado: EstadoNegocio = "conciliado";
    let ajusteMonto = 0;
    let venta = montoHub;

    if (exclusion) {
      ajusteMonto = -montoHub;
      venta = 0;
      estado = "excluido";
      notas.push(exclusion.motivo);
    } else if (montoValidado && montoValidado.monto_sin_iva != null) {
      ajusteMonto = montoValidado.monto_sin_iva - montoHub;
      venta = montoValidado.monto_sin_iva;
      estado = "ajuste_validado";
      notas.push(montoValidado.motivo);
    }

    // Regla de Pris: Odoo manda cuando su monto comercial (pedidos confirmados
    // sumados, sin viáticos) es mayor que el de HubSpot. Un monto validado o
    // una exclusión de la bitácora siempre prevalecen.
    const odooNeto = odooConf - odooViat;
    const odooMayor = !exclusion && !montoValidado && conf.length > 0
      && odooNeto > montoHub + Math.max(50, 0.005 * montoHub);
    if (odooMayor) {
      ajusteMonto = odooNeto - montoHub;
      venta = odooNeto;
      notas.push(`Odoo confirmado ${r2(odooNeto)} (sin viáticos${conf.length > 1 ? `, ${conf.length} pedidos sumados` : ""}) es mayor que HubSpot ${r2(montoHub)}: se toma el monto de Odoo.`);
    }

    // ----- Viáticos (regla 3) -----
    vr.odooTotal += odooViat;
    vr.mondayTotal += mon?.viaticos ?? 0;
    vr.excluidosCancelados += odooViatCanc;

    let viaticos = 0;
    let fuente: "Odoo" | "Monday" | null = null;
    let inclusion: InclusionViaticos = "sin_viaticos";
    let adicionales = 0;
    const bonificado = conf.length > 0 && odooConf <= 0;

    if (estado !== "excluido") {
      if (odooViat > 0 && bonificado) {
        vr.excluidosBonificados += odooViat;
        notas.push("Viáticos excluidos: pedido de Odoo bonificado al 100% (neto $0).");
      } else if (odooViat > 0) {
        viaticos = odooViat;
        fuente = "Odoo";
        if ((mon?.viaticos ?? 0) > 0) {
          vr.mondaySustituidoPorOdoo += mon!.viaticos;
          vr.odooEnMismosNegocios += odooViat;
        } else {
          vr.odooNoCapturadoEnMonday += odooViat;
        }
      } else if ((mon?.viaticos ?? 0) > 0) {
        viaticos = mon!.viaticos;
        fuente = "Monday";
        vr.mondayConservado += viaticos;
      }
    }

    if (viaticos > 0) {
      const base = montoValidado ? (montoValidado.monto_sin_iva ?? 0) : montoHub;
      if (viatValidados) {
        inclusion = "adicionales";
        adicionales = viatValidados.monto_sin_iva ?? viaticos;
      } else if (odooMayor && fuente === "Odoo") {
        // la venta ya es el neto de Odoo (sin viáticos): los viáticos se suman aparte
        inclusion = "adicionales";
        adicionales = viaticos;
      } else if (montoHub === 0 && !montoValidado) {
        inclusion = "adicionales";
        adicionales = viaticos;
      } else if (montoValidado) {
        // el monto validado ya es el comercial completo
        inclusion = "incluidos";
      } else if (fuente === "Odoo" && viaticosIncluidosEnHubspot(base, odooConf, odooViat)) {
        inclusion = "incluidos";
      } else if (fuente === "Monday" && odooConf > 0 && Math.abs(base - odooConf) <= Math.max(50, 0.05 * odooConf)) {
        inclusion = "incluidos";
      } else if (mon && mon.viaticos > 0 && Math.abs(base - (mon.monto + mon.viaticos)) <= Math.max(50, 0.005 * base)) {
        inclusion = "incluidos";
      } else {
        inclusion = "por_validar";
      }
    }

    // Venta sin viáticos: si los viáticos ya venían dentro del monto, se separan
    let ventaSinViaticos = venta;
    let viaticosQueCuentan = 0;
    if (inclusion === "incluidos") {
      ventaSinViaticos = venta - viaticos;
      viaticosQueCuentan = viaticos;
      vr.negociosIncluidos += 1;
    } else if (inclusion === "adicionales") {
      viaticosQueCuentan = adicionales;
      vr.negociosAdicionales += 1;
      notas.push(viatValidados?.motivo ?? "Viáticos de Odoo que no estaban en el monto de HubSpot.");
    } else if (inclusion === "por_validar") {
      // Son viáticos reales de un pedido válido: se separan como renglón
      // (supuesto prudente: ya venían dentro del monto, el total no cambia).
      // Si se confirma que eran adicionales, el escenario los suma.
      ventaSinViaticos = venta - viaticos;
      viaticosQueCuentan = viaticos;
      vr.negociosPorValidar += 1;
      alertas.push({
        tipo: "viaticos_por_validar", hubspotId: d.hubspot_id, nombre, mes, fecha: d.fecha_cierre,
        montoSinIva: viaticos,
        detalle: `HubSpot ${r2(montoHub)} · Odoo confirmado ${r2(odooConf)} con ${r2(viaticos)} de viáticos: no se puede determinar si ya están dentro del monto.`,
        impactoSinIva: viaticos,
      });
    }
    vr.conciliados += viaticosQueCuentan;

    const montoConciliado = estado === "excluido" ? 0 : ventaSinViaticos + viaticosQueCuentan;

    // ----- Alertas de cancelación / pedido en cero (regla 4) -----
    if (estado === "conciliado" && pedidos.length > 0) {
      const pend = ajustesPendientes.get(d.hubspot_id)?.[0];
      if (conf.length === 0 && canc.length > 0) {
        alertas.push({
          tipo: "pedido_cancelado", hubspotId: d.hubspot_id, nombre, mes, fecha: d.fecha_cierre,
          montoSinIva: montoHub,
          detalle: `${canc.map((o) => o.pedido).join(", ")} cancelado en Odoo. Monday: ${mon ? r2(mon.monto) : "no existe"}.${pend ? ` ${pend.motivo}` : ""}`,
          impactoSinIva: -montoConciliado,
        });
        estado = "por_validar";
      } else if (bonificado && montoHub > 0) {
        alertas.push({
          tipo: "pedido_en_cero", hubspotId: d.hubspot_id, nombre, mes, fecha: d.fecha_cierre,
          montoSinIva: montoHub,
          detalle: `${conf.map((o) => o.pedido).join(", ")} confirmado con neto $0 en Odoo (bonificación). Monday: ${mon ? r2(mon.monto) : "no existe"}.`,
          impactoSinIva: -montoConciliado,
        });
        estado = "por_validar";
      }
    }
    if (estado === "conciliado" && montoHub === 0 && odooConf - odooViat > 0 && !odooMayor) {
      alertas.push({
        tipo: "venta_hubspot_en_cero", hubspotId: d.hubspot_id, nombre, mes, fecha: d.fecha_cierre,
        montoSinIva: odooConf - odooViat,
        detalle: `Ganado en HubSpot por $0; Odoo confirmado ${r2(odooConf)}. Solo se sumaron los viáticos.`,
        impactoSinIva: odooConf - odooViat,
      });
    }

    negocios.push({
      hubspotId: d.hubspot_id, nombre, fechaComercial: d.fecha_cierre, mes,
      montoHubspot: montoHub,
      montoMonday: mon ? r2(mon.monto) : null,
      viaticosMonday: mon?.viaticos ?? 0,
      montoOdooConfirmado: odooConf,
      montoOdooCancelado: odooCanc,
      viaticosOdoo: odooViat,
      pedidosOdoo: pedidos.map((o) => `${o.pedido}${o.estado === "cancel" ? " (cancelado)" : ""}`),
      facturadoOdooConIva: facturado,
      ventaSinViaticos: estado === "excluido" ? 0 : ventaSinViaticos,
      viaticos: viaticosQueCuentan,
      fuenteViaticos: fuente,
      inclusionViaticos: inclusion,
      viaticosAdicionales: inclusion === "adicionales" ? adicionales : 0,
      ajusteMonto,
      odooMayor,
      montoConciliado,
      motivo: notas.length ? notas.join(" ") : null,
      estado,
      alertas: [],
    });
  }

  for (const a of alertas) {
    const n = negocios.find((x) => x.hubspotId === a.hubspotId);
    if (n) n.alertas.push(a.tipo);
  }

  // ----- Meses -----
  const metas = e.metasMensualesConIva;
  const sum = (f: (n: NegocioConciliado) => number, mes: number) =>
    negocios.filter((n) => n.mes === mes).reduce((a, n) => a + f(n), 0);

  const ventaMes = Array.from({ length: 12 }, (_, i) => sum((n) => n.ventaSinViaticos, i + 1));
  const viatMes = Array.from({ length: 12 }, (_, i) => sum((n) => n.viaticos, i + 1));
  const totalMes = ventaMes.map((v, i) => v + viatMes[i]);

  let acum = 0;
  let metaAcum = 0;
  let metaCompleta = true;
  const meses: FilaMes[] = totalMes.map((t, i) => {
    const mes = i + 1;
    const conIva = t * IVA;
    acum += conIva;
    const meta = metas[i] ?? null;
    if (meta == null) metaCompleta = false;
    if (mes <= mesCorte) metaAcum += mes === mesCorte ? (meta ?? 0) * (diaCorte / diasDelMes(anio, mes)) : meta ?? 0;
    return {
      mes,
      etiqueta: MESES[i],
      ventaSinViaticos: ventaMes[i],
      viaticos: viatMes[i],
      totalSinIva: t,
      totalConIva: conIva,
      metaConIva: meta,
      cumplimientoPct: meta ? (conIva / meta) * 100 : null,
      acumuladoConIva: mes <= mesCorte ? acum : NaN,
      metaAcumuladaConIva: mes <= mesCorte && metaCompleta ? metaAcum : null,
      cumplimientoAcumuladoPct: mes <= mesCorte && metaCompleta && metaAcum > 0 ? (acum / metaAcum) * 100 : null,
      mondaySinIva: mondayPorMes[i],
      hubspotSinIva: sum((n) => n.montoHubspot, mes),
      odooConfirmadoSinIva: sum((n) => n.montoOdooConfirmado, mes),
      ajustesSinIva: sum((n) => n.ajusteMonto + n.viaticosAdicionales, mes),
      parcial: mes === mesCorte,
    };
  });
  if (!metaCompleta) avisos.push("Falta capturar la meta de algún mes: el cumplimiento acumulado no se calcula.");

  const totalSinIva = totalMes.reduce((a, b) => a + b, 0);
  const totalConIva = totalSinIva * IVA;
  const metaAnual = p.meta_anual_con_iva;
  const metaAcumuladaConIva = metaAcum;

  const sumaMetas = metas.reduce<number>((a, m) => a + (m ?? 0), 0);
  if (metaCompleta && Math.abs(sumaMetas - metaAnual) > 12) {
    avisos.push(`Las metas mensuales suman ${r2(sumaMetas)} y la meta anual es ${metaAnual}.`);
  }

  // ----- Trimestres -----
  const trimestres: FilaTrimestre[] = [0, 1, 2, 3].map((q) => {
    const ms = meses.slice(q * 3, q * 3 + 3);
    const t = ms.reduce((a, m) => a + m.totalConIva, 0);
    const meta = ms.reduce((a, m) => a + (m.metaConIva ?? 0), 0);
    return { trimestre: q + 1, totalConIva: t, metaConIva: meta, cumplimientoPct: meta > 0 ? (t / meta) * 100 : null, parcial: ms.some((m) => m.parcial) };
  });

  // ----- Puente -----
  const pct = (x: number) => (x * IVA / metaAnual) * 100;
  const negs = (f: (n: NegocioConciliado) => boolean) => negocios.filter(f);
  const puente: PasoPuente[] = [];
  puente.push({ paso: "Resultado anterior", detalle: "Suma del monto de HubSpot de los negocios Ganados (campo amount)", sinIva: hubspotOriginal, conIva: hubspotOriginal * IVA, puntos: pct(hubspotOriginal) });
  for (const n of negs((x) => x.estado === "ajuste_validado")) {
    puente.push({ paso: n.nombre, detalle: n.motivo ?? "Monto comercial validado", sinIva: n.ajusteMonto, conIva: n.ajusteMonto * IVA, puntos: pct(n.ajusteMonto) });
  }
  for (const n of negs((x) => x.estado === "excluido")) {
    puente.push({ paso: n.nombre, detalle: n.motivo ?? "Exclusión validada", sinIva: n.ajusteMonto, conIva: n.ajusteMonto * IVA, puntos: pct(n.ajusteMonto) });
  }
  const mayoresOdoo = negs((x) => x.odooMayor === true);
  if (mayoresOdoo.length) {
    const s = mayoresOdoo.reduce((a, n) => a + n.ajusteMonto, 0);
    puente.push({
      paso: `Pedidos de Odoo con monto mayor al de HubSpot (${mayoresOdoo.length} negocios)`,
      detalle: "Regla de Pris: se toma el monto de Odoo (pedidos confirmados sumados, sin viáticos) cuando HubSpot y Monday no se actualizaron",
      sinIva: s, conIva: s * IVA, puntos: pct(s),
    });
  }
  const adic = negs((x) => x.viaticosAdicionales > 0);
  if (adic.length) {
    const s = adic.reduce((a, n) => a + n.viaticosAdicionales, 0);
    puente.push({ paso: "Viáticos adicionales identificados en Odoo", detalle: adic.map((n) => n.nombre).join(" · "), sinIva: s, conIva: s * IVA, puntos: pct(s) });
  }
  const separados = negs((x) => x.inclusionViaticos === "incluidos").reduce((a, n) => a + n.viaticos, 0);
  puente.push({ paso: "Viáticos ya incluidos en HubSpot", detalle: `Se separan como renglón (${r2(separados)} sin IVA) sin cambiar el total`, sinIva: 0, conIva: 0, puntos: 0 });
  puente.push({ paso: "Resultado conciliado", detalle: "Venta + viáticos, sin IVA, ×1.16", sinIva: totalSinIva, conIva: totalConIva, puntos: pct(totalSinIva) });

  // ----- Forecast -----
  const mesActual = meses[mesCorte - 1];
  const qActual = Math.ceil(mesCorte / 3);
  const forecast = ([
    ["Conservador", p.forecast_conservador_sin_iva],
    ["Base", p.forecast_base_sin_iva],
    ["Optimista", p.forecast_optimista_sin_iva],
  ] as Array<[string, number | null]>)
    .filter(([, v]) => v != null)
    .map(([escenario, extra]) => {
      const mesConIva = (mesActual.totalSinIva + (extra as number)) * IVA;
      const q = trimestres[qActual - 1];
      const anualConIva = (totalSinIva + (extra as number)) * IVA;
      return {
        escenario,
        mesConIva,
        mesPct: mesActual.metaConIva ? (mesConIva / mesActual.metaConIva) * 100 : null,
        trimestrePct: q.metaConIva > 0 ? ((q.totalConIva + (extra as number) * IVA) / q.metaConIva) * 100 : null,
        anualConIva,
        anualPct: (anualConIva / metaAnual) * 100,
      };
    });

  // ----- Alertas de diferencia mensual Monday vs HubSpot -----
  for (const m of meses) {
    if (m.mes >= mesCorte || p.meses_conciliados.includes(m.mes)) continue;
    const dif = m.hubspotSinIva - m.mondaySinIva;
    const rel = m.hubspotSinIva > 0 ? Math.abs(dif) / m.hubspotSinIva : 0;
    if (rel > 0.03 || Math.abs(dif) > 250000) {
      alertas.push({
        tipo: "diferencia_mensual", hubspotId: null, nombre: `${m.etiqueta} ${anio}`, mes: m.mes, fecha: null,
        montoSinIva: dif,
        detalle: `HubSpot ${r2(m.hubspotSinIva)} contra Monday ${r2(m.mondaySinIva)}: falta revisarlo negocio por negocio.`,
        impactoSinIva: 0,
      });
    }
  }

  // ----- Escenarios de pendientes (no cambian el resultado vigente) -----
  const sumaAlertas = (tipos: Alerta["tipo"][]) => alertas.filter((a) => tipos.includes(a.tipo)).reduce((s, a) => s + a.impactoSinIva, 0);
  const escenario = (nombre: string, descripcion: string, delta: number): Escenario => ({
    nombre, descripcion, totalSinIva: totalSinIva + delta, totalConIva: (totalSinIva + delta) * IVA, cumplimientoPct: ((totalSinIva + delta) * IVA / metaAnual) * 100,
  });
  const bajaCanc = sumaAlertas(["pedido_cancelado", "pedido_en_cero"]);
  const subeViat = sumaAlertas(["viaticos_por_validar"]);
  const subeVenta = sumaAlertas(["venta_hubspot_en_cero"]);
  const escenariosPendientes = [
    escenario("Vigente", "Resultado conciliado con los ajustes validados", 0),
    escenario("Si se confirman las cancelaciones", "Se excluyen los negocios con pedido cancelado o en $0 en Odoo", bajaCanc),
    escenario("Si los viáticos por validar no estaban incluidos", "Se suman los viáticos cuya inclusión no se pudo determinar", subeViat),
    escenario("Si se valida la venta con HubSpot en $0", "Se suma la venta confirmada en Odoo de negocios en $0 en HubSpot", subeVenta),
  ];

  return {
    corte: p.corte,
    anio,
    negocios,
    meses,
    trimestres,
    anual: {
      ventaSinViaticos: ventaMes.reduce((a, b) => a + b, 0),
      viaticos: viatMes.reduce((a, b) => a + b, 0),
      totalSinIva,
      totalConIva,
      metaAnualConIva: metaAnual,
      cumplimientoPct: (totalConIva / metaAnual) * 100,
      metaAcumuladaConIva,
      cumplimientoAcumuladoPct: metaAcumuladaConIva > 0 ? (totalConIva / metaAcumuladaConIva) * 100 : 0,
      faltanteConIva: metaAnual - totalConIva,
      hubspotOriginalSinIva: hubspotOriginal,
    },
    puente,
    forecast,
    alertas,
    escenariosPendientes,
    viaticosResumen: vr,
    cobertura: {
      negocios: negocios.length,
      conPedidoOdoo: negocios.filter((n) => n.pedidosOdoo.length > 0).length,
      sinPedidoOdoo: negocios.filter((n) => n.pedidosOdoo.length === 0).length,
      montoSinPedidoOdoo: negocios.filter((n) => n.pedidosOdoo.length === 0).reduce((a, n) => a + n.montoConciliado, 0),
    },
    avisos,
  };
}
