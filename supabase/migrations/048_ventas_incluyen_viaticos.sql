-- =====================================================================
-- 048_ventas_incluyen_viaticos.sql — La venta del vendedor incluye los
-- viáticos (regla de Pris: venta = monto + viáticos, todo con IVA)
-- =====================================================================
-- Hasta hoy v_deals_operativo.monto_atribuido_con_iva era solo
-- monto_atribuido × 1.16; los viáticos de Monday (columna aparte) no se
-- sumaban a ninguna cifra del dashboard. Ahora:
--
--   monto_atribuido_con_iva = (monto_atribuido + viáticos) × 1.16
--
-- * Sin cambios: monto_atribuido ya es la parte de ESTA fila/vendedor
--   (en un 50/50 cada fila trae su mitad; sin % o con cualquier otro
--   número, la fila cuenta completa). El % de comisión NO se multiplica.
-- * Se asume que los viáticos se capturan SIN IVA, igual que el monto.
-- * Todo el dinero del dashboard lee esta columna, así que se propaga a
--   todos los módulos de una vez.
-- Reversible: volver a la definición de 035_fix_iva_v_deals_operativo.sql.
-- =====================================================================

create or replace view public.v_deals_operativo as
select
  d.hubspot_id,
  d.periodo_id,
  m.vendedor_id,
  ((m.monto_atribuido + coalesce(m.viaticos, 0)) * 1.16)::numeric(14,2) as monto_atribuido_con_iva,
  m.estado_proyecto,
  coalesce(m.tipo_negocio, d.tipo_cliente) as tipo_negocio,
  m.elemento_id as monday_elemento_id,
  m.empresa,
  m.correo_cliente,
  m.como_llego,
  m.herramienta_venta,
  m.area_pixel_factory,
  m.marca_evento,
  m.productos,
  m.num_productos,
  m.num_activaciones,
  m.viaticos,
  m.inicio_evento,
  m.fin_evento,
  m.mes_evento,
  m.semana,
  m.dias_activacion,
  m.link_hubspot,
  d.cerrado_ganado
from public.hubspot_deals d
join public.monday_cierres m on m.hubspot_id = d.hubspot_id

union all

select
  d.hubspot_id,
  d.periodo_id,
  d.vendedor_id,
  d.monto_con_iva as monto_atribuido_con_iva,
  'Individual'::text as estado_proyecto,
  d.tipo_cliente as tipo_negocio,
  null::text as monday_elemento_id,
  null::text as empresa,
  null::text as correo_cliente,
  null::text as como_llego,
  null::text as herramienta_venta,
  null::text as area_pixel_factory,
  null::text as marca_evento,
  null::text as productos,
  null::int as num_productos,
  null::int as num_activaciones,
  null::numeric as viaticos,
  null::date as inicio_evento,
  null::date as fin_evento,
  null::text as mes_evento,
  null::text as semana,
  null::int as dias_activacion,
  null::text as link_hubspot,
  d.cerrado_ganado
from public.hubspot_deals d
where not exists (
  select 1 from public.monday_cierres m where m.hubspot_id = d.hubspot_id
);

alter view public.v_deals_operativo set (security_invoker = on);

comment on view public.v_deals_operativo is
  'Una fila por vendedor por deal. Con match en Monday: (monto de la fila + viáticos) × 1.16 -- el monto ya es la parte de este vendedor, el % de comisión no se vuelve a aplicar. Sin registro en Monday: monto_con_iva de HubSpot.';
