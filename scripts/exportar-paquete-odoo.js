/**
 * Exporta la foto de pedidos de Odoo para la conciliación comercial.
 *
 * Cómo se usa (no requiere claves ni conexión nueva):
 *   1. Entra a Odoo (odoo.pixelplay.mx) con tu usuario.
 *   2. Abre la consola del navegador (F12 → Consola), pega este archivo
 *      completo y presiona Enter.
 *   3. Se descarga paquete_conciliacion_odoo_AAAA-MM-DD.json.
 *   4. En el dashboard: Ingesta de datos → Conciliación comercial → sube el
 *      archivo. Sustituye la foto anterior de pedidos.
 *
 * Solo LEE pedidos de venta (sale.order) y sus líneas de viáticos con la
 * sesión de quien lo corre. No modifica nada en Odoo.
 *
 * Por qué así: Odoo no tiene conexión automática con el dashboard (no hay
 * conector ni usuario de API). Cuando exista un usuario de solo lectura con
 * clave de API, este mismo cálculo puede moverse a un cron del servidor.
 */
(async () => {
  const DESDE = "2025-11-01 00:00:00"; // pedidos que pueden ligarse a cierres del año
  const call = (model, method, args, kwargs) =>
    fetch("/web/dataset/call_kw", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "call", params: { model, method, args, kwargs } }),
    }).then((r) => r.json()).then((r) => {
      if (r.error) throw new Error(r.error.data?.message ?? r.error.message);
      return r.result;
    });

  const pedidos = await call("sale.order", "search_read", [[["date_order", ">=", DESDE], ["state", "in", ["sale", "done", "cancel"]]]], {
    fields: ["name", "state", "date_order", "amount_untaxed", "amount_invoiced", "hubspot_deal_id", "partner_id"],
    limit: 20000,
  });
  const lineas = await call("sale.order.line", "search_read", [[["order_id", "in", pedidos.map((p) => p.id)], ["name", "ilike", "vi_tico"]]], {
    fields: ["order_id", "price_subtotal"],
    limit: 20000,
  });
  const viaticos = {};
  for (const l of lineas) viaticos[l.order_id[0]] = (viaticos[l.order_id[0]] ?? 0) + l.price_subtotal;

  // date_order viene en UTC: se convierte a fecha calendario de CDMX (UTC-6)
  const fechaCDMX = (utc) => {
    const d = new Date(utc.replace(" ", "T") + "Z");
    d.setUTCHours(d.getUTCHours() - 6);
    return d.toISOString().slice(0, 10);
  };
  const hoy = fechaCDMX(new Date().toISOString().slice(0, 19).replace("T", " "));

  const paquete = {
    tipo: "paquete_conciliacion",
    corte: hoy,
    odoo: pedidos.map((p) => ({
      pedido: p.name,
      estado: p.state,
      fecha_pedido: p.date_order ? fechaCDMX(p.date_order) : null,
      monto_sin_iva: Math.round(p.amount_untaxed * 100) / 100,
      viaticos_sin_iva: Math.round((viaticos[p.id] ?? 0) * 100) / 100,
      facturado_con_iva: Math.round(p.amount_invoiced * 100) / 100,
      hubspot_deal_id: p.hubspot_deal_id || null,
      cliente: p.partner_id ? p.partner_id[1] : null,
    })),
  };

  const blob = new Blob([JSON.stringify(paquete)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `paquete_conciliacion_odoo_${hoy}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  console.log(`Paquete generado: ${paquete.odoo.length} pedidos, ${lineas.length} líneas de viáticos.`);
})();
