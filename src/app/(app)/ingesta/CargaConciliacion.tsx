"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui";

/** Carga del «paquete de conciliación» (pedidos de Odoo + ajustes validados + parámetros del corte). */
export function CargaConciliacion() {
  const router = useRouter();
  const [cargando, setCargando] = useState(false);
  const [resultado, setResultado] = useState<Record<string, unknown> | null>(null);

  async function subir(e: React.ChangeEvent<HTMLInputElement>) {
    const archivo = e.target.files?.[0];
    if (!archivo) return;
    setCargando(true);
    setResultado(null);
    try {
      const form = new FormData();
      form.append("archivo", archivo);
      const res = await fetch("/api/ingesta/conciliacion", { method: "POST", body: form });
      const json = await res.json();
      setResultado(json);
      if (json.ok) router.refresh();
    } catch {
      setResultado({ error: "No se pudo contactar el servidor." });
    } finally {
      setCargando(false);
      e.target.value = "";
    }
  }

  return (
    <Card className="px-5 py-4">
      <p className="text-[13px] text-ink-soft">
        Sube el archivo <span className="font-medium text-ink">paquete_conciliacion_AAAA-MM-DD.json</span> que genera
        el script de exportación de Odoo (ver <span className="font-medium text-ink">scripts/exportar-paquete-odoo.js</span>).
        Sustituye la foto de pedidos de Odoo y actualiza los ajustes y parámetros del corte. No modifica HubSpot, Monday ni Odoo.
      </p>
      <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded border border-line bg-surface px-3 py-1.5 text-[13px] font-medium text-ink hover:border-line-strong">
        <input type="file" accept=".json" className="hidden" onChange={subir} disabled={cargando} />
        {cargando ? "Cargando…" : "Subir paquete de conciliación"}
      </label>
      {resultado && (
        <pre className="mt-3 max-h-64 overflow-auto rounded bg-surface-sunk p-3 text-[12px] text-ink-soft">
          {JSON.stringify(resultado, null, 2)}
        </pre>
      )}
    </Card>
  );
}
