"use client";

import { useMemo, useState } from "react";
import { Card } from "@/components/ui";
import type { NegocioConciliado } from "@/lib/conciliacion/motor";

const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const mx = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 0 });
const d = (n: number | null | undefined) => (n == null ? "—" : `$${mx.format(Math.round(n))}`);

const ESTADO: Record<NegocioConciliado["estado"], { texto: string; color: string }> = {
  conciliado: { texto: "Conciliado", color: "#006300" },
  ajuste_validado: { texto: "Ajuste validado", color: "#2a78d6" },
  excluido: { texto: "Excluido (validado)", color: "#52514e" },
  por_validar: { texto: "Por validar", color: "#8a6100" },
};
const INCLUSION: Record<NegocioConciliado["inclusionViaticos"], string> = {
  sin_viaticos: "—",
  incluidos: "Incluidos en HubSpot",
  adicionales: "Adicionales",
  por_validar: "Por validar",
};

export function TablaTrazabilidad({ negocios }: { negocios: NegocioConciliado[] }) {
  const [mes, setMes] = useState<number | 0>(0);
  const [vista, setVista] = useState<"todos" | "ajustes" | "alertas" | "viaticos">("ajustes");
  const [texto, setTexto] = useState("");

  const filas = useMemo(() => {
    const t = texto.trim().toLowerCase();
    return negocios
      .filter((n) => !mes || n.mes === mes)
      .filter((n) =>
        vista === "todos" ? true
        : vista === "ajustes" ? n.estado !== "conciliado" || n.viaticosAdicionales > 0
        : vista === "alertas" ? n.alertas.length > 0
        : n.viaticos > 0 || n.viaticosOdoo > 0 || n.viaticosMonday > 0,
      )
      .filter((n) => !t || n.nombre.toLowerCase().includes(t) || n.hubspotId.includes(t) || n.pedidosOdoo.some((p) => p.toLowerCase().includes(t)))
      .sort((a, b) => a.fechaComercial.localeCompare(b.fechaComercial));
  }, [negocios, mes, vista, texto]);

  const suma = (f: (n: NegocioConciliado) => number) => filas.reduce((a, n) => a + f(n), 0);
  const clase = "rounded border border-line bg-surface px-2.5 py-1.5 text-[13px] text-ink focus:border-serie-1 focus:outline-none";

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <select className={clase} value={vista} onChange={(e) => setVista(e.target.value as typeof vista)} aria-label="Qué negocios mostrar">
          <option value="ajustes">Con ajuste o exclusión</option>
          <option value="alertas">Con alerta pendiente</option>
          <option value="viaticos">Con viáticos</option>
          <option value="todos">Todos los negocios</option>
        </select>
        <select className={clase} value={mes} onChange={(e) => setMes(Number(e.target.value))} aria-label="Mes comercial">
          <option value={0}>Todos los meses</option>
          {MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <input className={`${clase} min-w-[220px]`} placeholder="Buscar negocio, ID de HubSpot o pedido" value={texto} onChange={(e) => setTexto(e.target.value)} />
        <span className="ml-auto text-[12px] text-ink-muted">{filas.length} negocios</span>
      </div>
      <div className="max-h-[560px] overflow-auto">
        <table className="w-full min-w-[1400px] border-collapse text-[12px]">
          <thead className="sticky top-0 bg-surface">
            <tr className="border-b border-line text-left text-[10px] uppercase tracking-wide text-ink-muted">
              <th className="px-3 py-2 font-medium">Fecha comercial</th>
              <th className="px-3 py-2 font-medium">Negocio · ID HubSpot</th>
              <th className="px-3 py-2 font-medium">Pedidos Odoo</th>
              <th className="px-3 py-2 text-right font-medium">HubSpot</th>
              <th className="px-3 py-2 text-right font-medium">Monday</th>
              <th className="px-3 py-2 text-right font-medium">Odoo confirmado</th>
              <th className="px-3 py-2 text-right font-medium">Viáticos</th>
              <th className="px-3 py-2 font-medium">Viáticos: tratamiento</th>
              <th className="px-3 py-2 text-right font-medium">Ajuste</th>
              <th className="px-3 py-2 text-right font-medium">Conciliado</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              <th className="px-3 py-2 font-medium">Motivo</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((n) => (
              <tr key={n.hubspotId} className="border-b border-line/70 align-top last:border-0">
                <td className="px-3 py-2 tabular text-ink-soft">{n.fechaComercial}</td>
                <td className="max-w-[260px] px-3 py-2">
                  <span className="block truncate text-ink" title={n.nombre}>{n.nombre}</span>
                  <span className="tabular text-[11px] text-ink-muted">{n.hubspotId}</span>
                </td>
                <td className="px-3 py-2 text-[11px] text-ink-soft">{n.pedidosOdoo.length ? n.pedidosOdoo.join(", ") : "Sin pedido"}</td>
                <td className="px-3 py-2 text-right tabular text-ink-soft">{d(n.montoHubspot)}</td>
                <td className="px-3 py-2 text-right tabular text-ink-soft">
                  {n.montoMonday == null ? "No existe" : d(n.montoMonday)}
                  {n.viaticosMonday > 0 && <span className="block text-[11px] text-ink-muted">+ {d(n.viaticosMonday)} viát.</span>}
                </td>
                <td className="px-3 py-2 text-right tabular text-ink-soft">
                  {n.pedidosOdoo.length ? d(n.montoOdooConfirmado) : "—"}
                  {n.viaticosOdoo > 0 && <span className="block text-[11px] text-ink-muted">incl. {d(n.viaticosOdoo)} viát.</span>}
                  {n.montoOdooCancelado > 0 && <span className="block text-[11px] text-ink-muted">cancelado {d(n.montoOdooCancelado)}</span>}
                </td>
                <td className="px-3 py-2 text-right tabular text-ink-soft">
                  {n.viaticos > 0 ? d(n.viaticos) : "—"}
                  {n.fuenteViaticos && <span className="block text-[11px] text-ink-muted">{n.fuenteViaticos}</span>}
                </td>
                <td className="px-3 py-2 text-ink-soft">{INCLUSION[n.inclusionViaticos]}</td>
                <td className="px-3 py-2 text-right tabular" style={{ color: n.ajusteMonto + n.viaticosAdicionales < 0 ? "#d03b3b" : n.ajusteMonto + n.viaticosAdicionales > 0 ? "#006300" : undefined }}>
                  {n.ajusteMonto + n.viaticosAdicionales !== 0 ? d(n.ajusteMonto + n.viaticosAdicionales) : "—"}
                </td>
                <td className="px-3 py-2 text-right font-medium tabular text-ink">{d(n.montoConciliado)}</td>
                <td className="px-3 py-2 font-medium" style={{ color: ESTADO[n.estado].color }}>{ESTADO[n.estado].texto}</td>
                <td className="max-w-[320px] px-3 py-2 text-[11px] text-ink-soft">{n.motivo ?? "—"}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="sticky bottom-0 bg-surface-sunk">
            <tr className="border-t border-line font-semibold">
              <td className="px-3 py-2 text-ink" colSpan={3}>Total de la selección (sin IVA)</td>
              <td className="px-3 py-2 text-right tabular text-ink">{d(suma((n) => n.montoHubspot))}</td>
              <td className="px-3 py-2 text-right tabular text-ink">{d(suma((n) => n.montoMonday ?? 0))}</td>
              <td className="px-3 py-2 text-right tabular text-ink">{d(suma((n) => n.montoOdooConfirmado))}</td>
              <td className="px-3 py-2 text-right tabular text-ink">{d(suma((n) => n.viaticos))}</td>
              <td />
              <td className="px-3 py-2 text-right tabular text-ink">{d(suma((n) => n.ajusteMonto + n.viaticosAdicionales))}</td>
              <td className="px-3 py-2 text-right tabular text-ink">{d(suma((n) => n.montoConciliado))}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="border-t border-line bg-surface-sunk px-4 py-2.5 text-[11px] text-ink-muted">
        «Odoo confirmado» es el monto de los pedidos de venta confirmados ligados al negocio por el ID de HubSpot que Odoo guarda en cada pedido.
        No es facturación ni cobranza. Montos sin IVA.
      </p>
    </Card>
  );
}
