import Link from "next/link";
import { requiereRol } from "@/lib/auth";
import { cargarConciliacion } from "@/lib/conciliacion/datos";
import { redondearConservandoTotal, type Alerta } from "@/lib/conciliacion/motor";
import { Card, KpiCard, Seccion, Vacio } from "@/components/ui";
import { TablaTrazabilidad } from "./TablaTrazabilidad";

export const dynamic = "force-dynamic";

const mx = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 0 });
const d = (n: number | null | undefined) => (n == null || Number.isNaN(n) ? "—" : `${n < 0 ? "−" : ""}$${mx.format(Math.abs(Math.round(n)))}`);
const p1 = (n: number | null | undefined) => (n == null || Number.isNaN(n) ? "—" : `${n.toFixed(1)}%`);
const fecha = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const color = (pct: number | null) => (pct == null ? undefined : pct >= 100 ? "#006300" : pct >= 80 ? "#8a6100" : "#d03b3b");

const TITULO_ALERTA: Record<Alerta["tipo"], string> = {
  pedido_cancelado: "Ganado en HubSpot con pedido cancelado en Odoo",
  pedido_en_cero: "Ganado en HubSpot con pedido en $0 en Odoo (bonificado)",
  viaticos_por_validar: "Viáticos cuya inclusión en HubSpot no se pudo determinar",
  venta_hubspot_en_cero: "Ganado en HubSpot por $0 con pedido confirmado en Odoo",
  diferencia_mensual: "Diferencia mensual HubSpot vs. Monday sin revisar negocio por negocio",
};

export default async function Conciliacion() {
  await requiereRol("admin", "supervisor");
  const datos = await cargarConciliacion();

  if (!datos) {
    return (
      <>
        <Encabezado />
        <Vacio
          titulo="Todavía no hay un corte de conciliación cargado"
          detalle="Aplica la migración 049 en Supabase y sube el paquete de conciliación desde Ingesta de datos."
        />
      </>
    );
  }

  const { resultado: r, fotoOdoo, pedidosOdoo, ajustes, fotoHubspot } = datos;
  const a = r.anual;
  const base = r.forecast.find((f) => f.escenario === "Base");
  const rango = r.forecast.length ? [Math.min(...r.forecast.map((f) => f.anualPct)), Math.max(...r.forecast.map((f) => f.anualPct))] : null;

  // Redondeo a pesos que conserva el total: los meses suman exactamente el año.
  const rVenta = redondearConservandoTotal(r.meses.map((m) => m.ventaSinViaticos));
  const rViat = redondearConservandoTotal(r.meses.map((m) => m.viaticos));
  const rTotal = redondearConservandoTotal(r.meses.map((m) => m.totalSinIva));
  const rConIva = redondearConservandoTotal(r.meses.map((m) => m.totalConIva));
  const maxBarra = Math.max(...r.meses.map((m) => Math.max(m.totalConIva, m.metaConIva ?? 0)), 1);

  const grupos = (Object.keys(TITULO_ALERTA) as Alerta["tipo"][])
    .map((tipo) => ({ tipo, filas: r.alertas.filter((x) => x.tipo === tipo) }))
    .filter((g) => g.filas.length > 0);

  return (
    <>
      <Encabezado corte={r.corte} fotoOdoo={fotoOdoo} pedidosOdoo={pedidosOdoo} fotoHubspot={fotoHubspot} />

      {r.avisos.length > 0 && (
        <Card className="mb-6 border-[#fab219] px-4 py-3 text-[13px] text-ink">
          {r.avisos.map((x) => <p key={x}>⚑ {x}</p>)}
        </Card>
      )}

      <Seccion titulo="Resultado comercial conciliado" descripcion={`Corte al ${fecha(r.corte)}. Venta + viáticos, sin IVA, ×1.16 contra la meta con IVA.`}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard etiqueta="Meta anual (con IVA)" valor={d(a.metaAnualConIva)} />
          <KpiCard
            etiqueta="Cumplimiento anual"
            valor={p1(a.cumplimientoPct)}
            estado={a.cumplimientoPct >= 100 ? "cumple" : "debajo"}
            lectura={`Venta con IVA ${d(a.totalConIva)}`}
          />
          <KpiCard
            etiqueta="Cumplimiento vs. meta acumulada"
            valor={p1(a.cumplimientoAcumuladoPct)}
            apoyo={`Meta acumulada al ${fecha(r.corte)}: ${d(a.metaAcumuladaConIva)}`}
          />
          <KpiCard etiqueta="Faltante para la meta anual (con IVA)" valor={d(a.faltanteConIva)} />
          <KpiCard etiqueta="Venta sin viáticos (sin IVA)" valor={d(a.ventaSinViaticos)} />
          <KpiCard etiqueta="Viáticos conciliados (sin IVA)" valor={d(a.viaticos)} />
          <KpiCard etiqueta="Venta total (sin IVA)" valor={d(a.totalSinIva)} apoyo={`Con IVA: ${d(a.totalConIva)}`} />
          <KpiCard
            etiqueta="Proyección de cierre (base)"
            valor={p1(base?.anualPct)}
            apoyo={rango ? `Rango ${p1(rango[0])} a ${p1(rango[1])}` : undefined}
          />
        </div>
      </Seccion>

      <Seccion titulo="De la cifra anterior a la conciliada" descripcion="Cada ajuste validado de la bitácora y su efecto sobre el cumplimiento anual.">
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-line text-left text-[10px] uppercase tracking-wide text-ink-muted">
                  <th className="px-3 py-2 font-medium">Paso</th>
                  <th className="px-3 py-2 font-medium">Detalle</th>
                  <th className="px-3 py-2 text-right font-medium">Sin IVA</th>
                  <th className="px-3 py-2 text-right font-medium">Con IVA</th>
                  <th className="px-3 py-2 text-right font-medium">Cumplimiento / efecto</th>
                </tr>
              </thead>
              <tbody>
                {r.puente.map((x, i) => {
                  const extremo = i === 0 || i === r.puente.length - 1;
                  return (
                    <tr key={`${x.paso}-${i}`} className={`border-b border-line/70 last:border-0 ${extremo ? "bg-surface-sunk font-semibold" : ""}`}>
                      <td className="max-w-[280px] truncate px-3 py-2 text-ink" title={x.paso}>{x.paso}</td>
                      <td className="max-w-[420px] px-3 py-2 text-[11px] text-ink-soft">{x.detalle}</td>
                      <td className="px-3 py-2 text-right tabular text-ink">{d(x.sinIva)}</td>
                      <td className="px-3 py-2 text-right tabular text-ink">{d(x.conIva)}</td>
                      <td className="px-3 py-2 text-right tabular text-ink">{extremo ? p1(x.puntos) : `${x.puntos >= 0 ? "+" : "−"}${Math.abs(x.puntos).toFixed(2)} pts`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </Seccion>

      <Seccion titulo="Desglose mensual" descripcion="Cada negocio cuenta en el mes de su fecha comercial (cierre en HubSpot, hora de CDMX). Los meses suman exactamente el total anual.">
        <Card className="mb-3 px-4 py-4">
          <p className="mb-3 text-[12px] font-medium text-ink">Venta conciliada con IVA contra la meta mensual</p>
          <div className="flex h-48 items-end gap-2" role="img" aria-label="Venta mensual conciliada con IVA contra meta mensual">
            {r.meses.map((m) => (
              <div key={m.mes} className="flex h-full flex-1 flex-col items-center justify-end">
                <div className="relative flex w-full flex-1 items-end justify-center">
                  {m.metaConIva != null && (
                    <span className="absolute left-0 right-0 border-t-2 border-dashed border-ink-muted" style={{ bottom: `${(m.metaConIva / maxBarra) * 100}%` }} title={`Meta ${d(m.metaConIva)}`} />
                  )}
                  <div
                    className="w-3/5 rounded-t"
                    style={{ height: `${(m.totalConIva / maxBarra) * 100}%`, backgroundColor: m.parcial ? "#9fc3ec" : "#2a78d6" }}
                    title={`${m.etiqueta}: ${d(m.totalConIva)} (${p1(m.cumplimientoPct)})`}
                  />
                </div>
                <span className="mt-1 text-[11px] text-ink-muted">{m.etiqueta}</span>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-ink-muted">Barra: venta conciliada con IVA (el mes del corte en tono claro, es avance parcial). Línea punteada: meta del mes.</p>
        </Card>
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-line text-left text-[10px] uppercase tracking-wide text-ink-muted">
                  <th className="px-3 py-2 font-medium">Mes</th>
                  <th className="px-3 py-2 text-right font-medium">Venta sin viáticos</th>
                  <th className="px-3 py-2 text-right font-medium">Viáticos</th>
                  <th className="px-3 py-2 text-right font-medium">Total sin IVA</th>
                  <th className="px-3 py-2 text-right font-medium">Total con IVA</th>
                  <th className="px-3 py-2 text-right font-medium">Meta con IVA</th>
                  <th className="px-3 py-2 text-right font-medium">% mes</th>
                  <th className="px-3 py-2 text-right font-medium">Acumulado con IVA</th>
                  <th className="px-3 py-2 text-right font-medium">% acumulado</th>
                  <th className="border-l border-line px-3 py-2 text-right font-medium">HubSpot</th>
                  <th className="px-3 py-2 text-right font-medium">Monday</th>
                  <th className="px-3 py-2 text-right font-medium">Ajustes</th>
                </tr>
              </thead>
              <tbody>
                {r.meses.map((m, i) => (
                  <tr key={m.mes} className="border-b border-line/70 last:border-0">
                    <td className="px-3 py-2 font-medium text-ink">{m.etiqueta}{m.parcial ? " (parcial)" : ""}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-soft">{d(rVenta[i])}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-soft">{d(rViat[i])}</td>
                    <td className="px-3 py-2 text-right tabular text-ink">{d(rTotal[i])}</td>
                    <td className="px-3 py-2 text-right tabular text-ink">{d(rConIva[i])}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-soft">{d(m.metaConIva)}</td>
                    <td className="px-3 py-2 text-right font-medium tabular" style={{ color: color(m.cumplimientoPct) }}>{p1(m.cumplimientoPct)}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-soft">{d(m.acumuladoConIva)}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-soft">{p1(m.cumplimientoAcumuladoPct)}</td>
                    <td className="border-l border-line px-3 py-2 text-right tabular text-ink-muted">{d(m.hubspotSinIva)}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-muted">{d(m.mondaySinIva)}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-muted">{m.ajustesSinIva ? d(m.ajustesSinIva) : "—"}</td>
                  </tr>
                ))}
                <tr className="border-t border-line bg-surface-sunk font-semibold">
                  <td className="px-3 py-2 text-ink">Total</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{d(rVenta.reduce((x, y) => x + y, 0))}</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{d(rViat.reduce((x, y) => x + y, 0))}</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{d(rTotal.reduce((x, y) => x + y, 0))}</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{d(rConIva.reduce((x, y) => x + y, 0))}</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{d(r.meses.reduce((x, m) => x + (m.metaConIva ?? 0), 0))}</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{p1(a.cumplimientoPct)}</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{d(a.totalConIva)}</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{p1(a.cumplimientoAcumuladoPct)}</td>
                  <td className="border-l border-line px-3 py-2 text-right tabular text-ink">{d(a.hubspotOriginalSinIva)}</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{d(r.meses.reduce((x, m) => x + m.mondaySinIva, 0))}</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{d(r.meses.reduce((x, m) => x + m.ajustesSinIva, 0))}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="border-t border-line bg-surface-sunk px-4 py-2.5 text-[11px] text-ink-muted">
            HubSpot y Monday se muestran como referencia (sin IVA). Monday se agrupa por su propia fecha de cierre; HubSpot y el conciliado, por la fecha comercial de HubSpot.
          </p>
        </Card>
      </Seccion>

      <div className="grid gap-6 lg:grid-cols-2">
        <Seccion titulo="Cumplimiento trimestral" descripcion="Con IVA, contra la suma de las metas mensuales del trimestre.">
          <Card className="overflow-hidden">
            <table className="w-full border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-line text-left text-[10px] uppercase tracking-wide text-ink-muted">
                  <th className="px-3 py-2 font-medium">Trimestre</th>
                  <th className="px-3 py-2 text-right font-medium">Venta con IVA</th>
                  <th className="px-3 py-2 text-right font-medium">Meta</th>
                  <th className="px-3 py-2 text-right font-medium">%</th>
                </tr>
              </thead>
              <tbody>
                {r.trimestres.map((q) => (
                  <tr key={q.trimestre} className="border-b border-line/70 last:border-0">
                    <td className="px-3 py-2 font-medium text-ink">Q{q.trimestre}{q.parcial ? " (al corte)" : ""}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-soft">{d(q.totalConIva)}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-soft">{d(q.metaConIva)}</td>
                    <td className="px-3 py-2 text-right font-medium tabular" style={{ color: color(q.cumplimientoPct) }}>{p1(q.cumplimientoPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </Seccion>

        <Seccion titulo="Forecast y proyección de cierre" descripcion="Venta adicional esperada en el mes del corte, por escenario. Las oportunidades abiertas no se cuentan como venta.">
          <Card className="overflow-hidden">
            <table className="w-full border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-line text-left text-[10px] uppercase tracking-wide text-ink-muted">
                  <th className="px-3 py-2 font-medium">Escenario</th>
                  <th className="px-3 py-2 text-right font-medium">Mes con IVA</th>
                  <th className="px-3 py-2 text-right font-medium">% mes</th>
                  <th className="px-3 py-2 text-right font-medium">% trimestre</th>
                  <th className="px-3 py-2 text-right font-medium">Cierre anual</th>
                  <th className="px-3 py-2 text-right font-medium">% meta</th>
                </tr>
              </thead>
              <tbody>
                {r.forecast.map((f) => (
                  <tr key={f.escenario} className="border-b border-line/70 last:border-0">
                    <td className="px-3 py-2 font-medium text-ink">{f.escenario}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-soft">{d(f.mesConIva)}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-soft">{p1(f.mesPct)}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-soft">{p1(f.trimestrePct)}</td>
                    <td className="px-3 py-2 text-right tabular text-ink-soft">{d(f.anualConIva)}</td>
                    <td className="px-3 py-2 text-right font-medium tabular text-ink">{p1(f.anualPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </Seccion>
      </div>

      <Seccion titulo="Viáticos" descripcion="Odoo es la fuente principal; Monday complementa solo cuando Odoo no trae viáticos para ese negocio. Nunca se suman ambos.">
        <Card className="overflow-hidden">
          <table className="w-full border-collapse text-[12px]">
            <tbody>
              {[
                ["Viáticos en pedidos confirmados de Odoo (negocios del periodo)", r.viaticosResumen.odooTotal],
                ["Viáticos en Monday (columna Viáticos)", r.viaticosResumen.mondayTotal],
                ["Monday sustituido por Odoo en los mismos negocios (no se duplica)", r.viaticosResumen.mondaySustituidoPorOdoo],
                ["Odoo en esos mismos negocios", r.viaticosResumen.odooEnMismosNegocios],
                ["Odoo en negocios donde Monday no capturó viáticos", r.viaticosResumen.odooNoCapturadoEnMonday],
                ["Monday conservado (sin línea de viáticos en Odoo)", r.viaticosResumen.mondayConservado],
                ["Excluidos: pedidos bonificados al 100%", -r.viaticosResumen.excluidosBonificados],
                ["Excluidos: pedidos cancelados", -r.viaticosResumen.excluidosCancelados],
              ].map(([t, v]) => (
                <tr key={t as string} className="border-b border-line/70">
                  <td className="px-3 py-2 text-ink-soft">{t}</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{d(v as number)}</td>
                </tr>
              ))}
              <tr className="bg-surface-sunk font-semibold">
                <td className="px-3 py-2 text-ink">
                  Viáticos conciliados ({r.viaticosResumen.negociosIncluidos} negocios ya incluidos en HubSpot, {r.viaticosResumen.negociosAdicionales} adicionales,{" "}
                  {r.viaticosResumen.negociosPorValidar} por validar)
                </td>
                <td className="px-3 py-2 text-right tabular text-ink">{d(r.viaticosResumen.conciliados)}</td>
              </tr>
            </tbody>
          </table>
        </Card>
      </Seccion>

      <Seccion titulo="Alertas de conciliación" descripcion="Casos identificados que NO cambian el resultado vigente hasta que se validen en la bitácora.">
        <p className="mb-3 text-[12px] text-ink-soft">
          Cobertura del cruce: {r.cobertura.conPedidoOdoo} de {r.cobertura.negocios} negocios del periodo tienen pedido en Odoo.{" "}
          {r.cobertura.sinPedidoOdoo} no tienen pedido ligado ({d(r.cobertura.montoSinPedidoOdoo)} sin IVA); no es una alerta por sí sola
          (puede ser un pedido sin ID de HubSpot o aún no capturado), pero es lo siguiente a revisar.
        </p>
        <Card className="mb-3 overflow-hidden">
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-line text-left text-[10px] uppercase tracking-wide text-ink-muted">
                <th className="px-3 py-2 font-medium">Escenario (no es el cumplimiento vigente)</th>
                <th className="px-3 py-2 text-right font-medium">Venta con IVA</th>
                <th className="px-3 py-2 text-right font-medium">Cumplimiento anual</th>
              </tr>
            </thead>
            <tbody>
              {r.escenariosPendientes.map((e, i) => (
                <tr key={e.nombre} className={`border-b border-line/70 last:border-0 ${i === 0 ? "font-semibold" : ""}`}>
                  <td className="px-3 py-2 text-ink">{e.nombre}<span className="block text-[11px] font-normal text-ink-muted">{e.descripcion}</span></td>
                  <td className="px-3 py-2 text-right tabular text-ink">{d(e.totalConIva)}</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{p1(e.cumplimientoPct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        {grupos.map((g) => (
          <details key={g.tipo} className="mb-2" open={g.tipo !== "diferencia_mensual"}>
            <summary className="cursor-pointer text-[13px] font-medium text-ink">
              {TITULO_ALERTA[g.tipo]} · {g.filas.length} · {d(g.filas.reduce((x, f) => x + f.montoSinIva, 0))} sin IVA
            </summary>
            <Card className="mt-2 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-[12px]">
                  <tbody>
                    {g.filas.map((f, i) => (
                      <tr key={`${f.hubspotId ?? f.nombre}-${i}`} className="border-b border-line/70 align-top last:border-0">
                        <td className="px-3 py-2 tabular text-ink-soft">{f.fecha ?? "—"}</td>
                        <td className="max-w-[320px] px-3 py-2">
                          <span className="block truncate text-ink" title={f.nombre}>{f.nombre}</span>
                          {f.hubspotId && <span className="tabular text-[11px] text-ink-muted">{f.hubspotId}</span>}
                        </td>
                        <td className="px-3 py-2 text-right tabular text-ink">{d(f.montoSinIva)}</td>
                        <td className="px-3 py-2 text-[11px] text-ink-soft">{f.detalle}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </details>
        ))}
      </Seccion>

      <Seccion
        titulo="Trazabilidad por negocio"
        descripcion="Cruce individual HubSpot × Monday × Odoo por el ID del negocio de HubSpot que Odoo guarda en cada pedido."
      >
        <TablaTrazabilidad negocios={r.negocios} />
      </Seccion>

      <Seccion titulo="Bitácora de ajustes" descripcion="Solo los ajustes validados cambian el resultado. Se cargan con el paquete de conciliación.">
        <Card className="overflow-hidden">
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-line text-left text-[10px] uppercase tracking-wide text-ink-muted">
                <th className="px-3 py-2 font-medium">Fecha</th>
                <th className="px-3 py-2 font-medium">ID HubSpot</th>
                <th className="px-3 py-2 font-medium">Tipo</th>
                <th className="px-3 py-2 text-right font-medium">Monto sin IVA</th>
                <th className="px-3 py-2 font-medium">Estado</th>
                <th className="px-3 py-2 font-medium">Motivo</th>
              </tr>
            </thead>
            <tbody>
              {ajustes.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-4 text-center text-ink-soft">Sin ajustes cargados.</td></tr>
              )}
              {ajustes.map((x) => (
                <tr key={`${x.hubspot_id}-${x.tipo}`} className="border-b border-line/70 align-top last:border-0">
                  <td className="px-3 py-2 tabular text-ink-soft">{fecha(x.fecha_validacion)}</td>
                  <td className="px-3 py-2 tabular text-ink-soft">{x.hubspot_id}</td>
                  <td className="px-3 py-2 text-ink">{x.tipo.replaceAll("_", " ")}</td>
                  <td className="px-3 py-2 text-right tabular text-ink">{x.monto_sin_iva == null ? "—" : d(x.monto_sin_iva)}</td>
                  <td className="px-3 py-2 text-ink">{x.estado}{x.validado_por ? ` · ${x.validado_por}` : ""}</td>
                  <td className="max-w-[460px] px-3 py-2 text-[11px] text-ink-soft">{x.motivo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </Seccion>

      <Metodologia />
    </>
  );
}

function Encabezado({ corte, fotoOdoo, pedidosOdoo, fotoHubspot }: { corte?: string; fotoOdoo?: string | null; pedidosOdoo?: number; fotoHubspot?: string | null }) {
  return (
    <div className="mb-6">
      <h1 className="text-[20px] font-semibold tracking-tight text-ink">Conciliación comercial</h1>
      <p className="mt-0.5 max-w-[880px] text-[13px] text-ink-soft">
        El resultado comercial se construye cruzando HubSpot (negocios ganados y su fecha comercial), Monday (atribución y viáticos
        capturados) y Odoo (pedidos confirmados, cancelados y viáticos cobrados), ligados por el ID del negocio de HubSpot que Odoo guarda en
        cada pedido. Odoo permite detectar cancelaciones, pedidos en $0 y viáticos que no estaban en las otras plataformas. Es venta comercial:
        no es facturación ni cobranza.
      </p>
      {corte && (
        <p className="mt-1.5 text-[12px] text-ink-muted">
          Corte {fecha(corte)} · HubSpot: foto anual {fotoHubspot ? `del ${fecha(fotoHubspot.slice(0, 10))}` : "pendiente"} · Monday: última sincronización automática · Odoo: foto del {fecha(fotoOdoo ?? null)} ({pedidosOdoo} pedidos), se
          actualiza con el paquete de conciliación en <Link href="/ingesta" className="underline">Ingesta de datos</Link>.
        </p>
      )}
    </div>
  );
}

function Metodologia() {
  const reglas = [
    "Criterio fiscal: HubSpot, Monday y Odoo registran montos sin IVA. Para medir cumplimiento se multiplica por 1.16; la meta anual y las mensuales son con IVA.",
    "Venta base: negocios Ganados del pipeline comercial, con el campo amount de HubSpot (nunca amount in home currency), en el mes de su fecha de cierre en CDMX.",
    "Pedidos de Odoo: cuando los pedidos confirmados de un negocio, sumados y sin viáticos, superan el monto de HubSpot (se subieron más ventas en Odoo y HubSpot y Monday no se actualizaron), se toma el monto de Odoo. Si Odoo es menor no se cambia: queda como alerta hasta que se valide.",
    "Viáticos: cuentan para la meta. Fuente principal, las líneas de viáticos de pedidos confirmados en Odoo; Monday solo complementa. Se excluyen los de pedidos cancelados o bonificados. Si ya estaban dentro del monto de HubSpot se separan sin cambiar el total; si HubSpot está en $0 o hay ajuste validado, se suman; si no se puede determinar, se separan y quedan como alerta.",
    "Cancelaciones: un Ganado con pedido cancelado o en $0 en Odoo no se excluye automáticamente; queda como alerta hasta que Pris lo valida en la bitácora.",
    "Ajustes validados: sustituyen el monto de la fuente para el cumplimiento y se documentan como ajuste comercial, nunca como facturado o cobrado.",
    "Registros originales: HubSpot, Monday y Odoo no se modifican desde el dashboard; las correcciones quedan en la lista de pendientes del CRM.",
    "Cortes: el mes del corte es avance parcial y no se mezcla con los meses consolidados.",
  ];
  return (
    <Seccion titulo="Metodología permanente" descripcion="Validada por Pris el 9/12/2026. Documentada en DOCUMENTACION_MAESTRA.md §8.13.">
      <Card className="px-5 py-4">
        <ol className="list-decimal space-y-1.5 pl-5 text-[13px] text-ink-soft">
          {reglas.map((x) => <li key={x}>{x}</li>)}
        </ol>
      </Card>
    </Seccion>
  );
}
