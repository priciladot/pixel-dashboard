-- =====================================================================
-- 050_conciliacion_hubspot.sql — Foto anual de negocios de HubSpot para la
-- conciliación comercial
-- =====================================================================
-- Por qué: hubspot_deals solo tiene los negocios que trajo la sincronización
-- por ventana de KPI (desde finales de julio de 2026) y no se refresca cuando
-- un negocio cambia de etapa o monto después de su ventana. La conciliación
-- necesita TODOS los negocios del año con su estado actual.
--
-- Esta tabla la llena /api/ingesta/conciliacion/hubspot (botón en /ingesta y
-- cron diario): reemplaza la foto completa del año, solo lectura de HubSpot.
-- No toca hubspot_deals, KPIs ni periodos. Sin datos en este archivo.
-- Reversible: drop table.
-- =====================================================================

create table if not exists public.conciliacion_hubspot (
  hubspot_id      text primary key,
  nombre          text,
  monto_sin_iva   numeric(14,2),          -- campo amount (nunca amount_in_home_currency)
  etapa           text,
  pipeline        text,
  cerrado_ganado  boolean,
  fecha_cierre    timestamptz,
  anio            int not null,
  actualizado_en  timestamptz not null default now()
);
create index if not exists idx_conciliacion_hubspot_anio on public.conciliacion_hubspot(anio);

alter table public.conciliacion_hubspot enable row level security;
create policy conciliacion_hubspot_read on public.conciliacion_hubspot for select to authenticated
  using (public.es_direccion());
create policy conciliacion_hubspot_write on public.conciliacion_hubspot for all to authenticated
  using (public.es_admin()) with check (public.es_admin());
