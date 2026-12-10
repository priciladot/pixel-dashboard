/**
 * Verificación del motor de conciliación contra un archivo de entrada.
 *
 *   npx tsx scripts/verificar-conciliacion.ts data/entrada/conciliacion/fixture_2026-12-09.json
 *
 * El archivo (gitignored: data/entrada/*) trae { deals, monday, odoo,
 * ajustes, metasMensualesConIva, parametros } con la forma de
 * EntradaConciliacion. Imprime el resultado anual, mensual, trimestral, la
 * tabla puente y las alertas, y revisa que los meses sumen el año.
 */
import { readFileSync } from "node:fs";
import { conciliar, redondearConservandoTotal, type EntradaConciliacion } from "../src/lib/conciliacion/motor";

const ruta = process.argv[2];
if (!ruta) throw new Error("Falta la ruta del archivo de entrada");
const entrada = JSON.parse(readFileSync(ruta, "utf8")) as EntradaConciliacion;
const r = conciliar(entrada);
const f = (n: number) => Math.round(n).toLocaleString("es-MX");

console.log("== Anual ==");
console.log({
  ventaSinViaticos: f(r.anual.ventaSinViaticos),
  viaticos: f(r.anual.viaticos),
  totalSinIva: f(r.anual.totalSinIva),
  totalConIva: f(r.anual.totalConIva),
  cumplimiento: r.anual.cumplimientoPct.toFixed(2),
  metaAcumulada: f(r.anual.metaAcumuladaConIva),
  cumplimientoAcumulado: r.anual.cumplimientoAcumuladoPct.toFixed(2),
  faltante: f(r.anual.faltanteConIva),
  hubspotOriginal: f(r.anual.hubspotOriginalSinIva),
});

console.log("== Meses ==");
const redTotal = redondearConservandoTotal(r.meses.map((m) => m.totalSinIva));
r.meses.forEach((m, i) =>
  console.log(m.etiqueta, f(m.ventaSinViaticos), f(m.viaticos), redTotal[i].toLocaleString("es-MX"), f(m.totalConIva), m.cumplimientoPct?.toFixed(1)),
);
const sumaMeses = redTotal.reduce((a, b) => a + b, 0);
console.log("Suma de meses redondeados:", sumaMeses.toLocaleString("es-MX"), "· Total anual redondeado:", Math.round(r.anual.totalSinIva).toLocaleString("es-MX"),
  sumaMeses === Math.round(r.anual.totalSinIva) ? "OK" : "DIFERENCIA");

console.log("== Trimestres ==");
r.trimestres.forEach((q) => console.log(`Q${q.trimestre}`, f(q.totalConIva), f(q.metaConIva), q.cumplimientoPct?.toFixed(1)));

console.log("== Puente ==");
r.puente.forEach((p) => console.log(p.paso, "|", f(p.sinIva), "|", f(p.conIva), "|", p.puntos.toFixed(2)));

console.log("== Forecast ==");
r.forecast.forEach((x) => console.log(x.escenario, f(x.mesConIva), x.mesPct?.toFixed(1), x.trimestrePct?.toFixed(1), f(x.anualConIva), x.anualPct.toFixed(1)));

console.log("== Viáticos ==");
console.log(Object.fromEntries(Object.entries(r.viaticosResumen).map(([k, v]) => [k, f(v)])));

console.log("== Alertas ==");
const porTipo = new Map<string, { n: number; monto: number; impacto: number }>();
for (const a of r.alertas) {
  const acc = porTipo.get(a.tipo) ?? { n: 0, monto: 0, impacto: 0 };
  acc.n += 1; acc.monto += a.montoSinIva; acc.impacto += a.impactoSinIva;
  porTipo.set(a.tipo, acc);
}
for (const [t, v] of porTipo) console.log(t, v.n, f(v.monto), f(v.impacto));
r.alertas.filter((a) => a.tipo === "viaticos_por_validar" || a.tipo === "diferencia_mensual" || a.tipo === "venta_hubspot_en_cero")
  .forEach((a) => console.log(" ", a.tipo, a.hubspotId, a.nombre.slice(0, 40), f(a.montoSinIva)));

console.log("== Escenarios ==");
r.escenariosPendientes.forEach((e) => console.log(e.nombre, f(e.totalConIva), e.cumplimientoPct.toFixed(1)));
console.log("Avisos:", r.avisos);
