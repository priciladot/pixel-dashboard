-- =====================================================================
-- 049_conciliacion_comercial.sql — Conciliación comercial HubSpot ×
-- Monday × Odoo (metodología del consolidado anual, validada por Pris el
-- 2026-12-09)
-- =====================================================================
-- Solo estructura. Ningún dato comercial vive en este archivo (el repo es
-- público): los pedidos de Odoo y los ajustes validados se cargan desde
-- /ingesta con sesión de administrador.
--
--   odoo_pedidos            foto de los pedidos de venta de Odoo, con el
--                           ID del negocio de HubSpot que Odoo guarda en
--                           cada pedido (campo hubspot_deal_id) y la suma
--                           de sus líneas de viáticos.
--   conciliacion_ajustes    bitácora de ajustes comerciales: validados por
--                           Pris o pendientes de validar. El motor solo
--                           aplica los que están en estado 'validado'.
--   conciliacion_parametros un renglón por corte: meta anual con IVA,
--                           escenarios de forecast y notas.
--
-- Regla fiscal (no cambia aquí): todo se guarda SIN IVA; la app multiplica
-- por 1.16 para comparar contra la meta anual, que es CON IVA.
-- Reversible: drop de las tres tablas (no toca ninguna tabla existente).
-- =====================================================================

create table if not exists public.odoo_pedidos (
  pedido            text primary key,                 -- S03760
  estado            text not null,                    -- sale | done | cancel | draft | sent
  fecha_pedido      date,                             -- fecha de confirmación (CDMX)
  monto_sin_iva     numeric(14,2) not null default 0, -- amount_untaxed (incluye líneas de viáticos)
  viaticos_sin_iva  numeric(14,2) not null default 0, -- suma de líneas cuyo concepto dice «viático»
  facturado_con_iva numeric(14,2),                    -- amount_invoiced (Odoo lo reporta con IVA)
  hubspot_deal_id   text,                             -- campo «ID del negocio (HS)» del pedido
  cliente           text,
  corte             date not null,                    -- fecha de la exportación que lo cargó
  cargado_en        timestamptz not null default now()
);
create index if not exists idx_odoo_pedidos_deal on public.odoo_pedidos(hubspot_deal_id);

comment on table public.odoo_pedidos is
  'Foto de pedidos de venta de Odoo para la conciliación comercial. No es facturación ni cobranza: facturado_con_iva es informativo.';

create table if not exists public.conciliacion_ajustes (
  id                bigserial primary key,
  hubspot_id        text not null,
  tipo              text not null check (tipo in (
                      'monto_validado',        -- usar `monto_sin_iva` como venta del negocio
                      'exclusion',             -- negocio cancelado: sale del resultado
                      'viaticos_adicionales',  -- viáticos que no estaban en el monto de HubSpot
                      'revision'               -- caso por validar: no cambia el resultado
                    )),
  monto_sin_iva     numeric(14,2),
  estado            text not null default 'pendiente' check (estado in ('validado', 'pendiente', 'descartado')),
  motivo            text not null,
  validado_por      text,
  fecha_validacion  date,
  creado_en         timestamptz not null default now(),
  unique (hubspot_id, tipo)
);

comment on table public.conciliacion_ajustes is
  'Bitácora de ajustes de la conciliación comercial. Solo los de estado validado cambian el resultado; los pendientes se muestran como alertas y escenarios.';

create table if not exists public.conciliacion_parametros (
  corte                     date primary key,
  meta_anual_con_iva        numeric(14,2) not null,
  forecast_conservador_sin_iva numeric(14,2),        -- venta adicional esperada en el mes en curso, por escenario
  forecast_base_sin_iva        numeric(14,2),
  forecast_optimista_sin_iva   numeric(14,2),
  meses_conciliados         int[] not null default '{}', -- meses ya conciliados negocio por negocio (no generan alerta de diferencia mensual)
  notas                     text,
  creado_en                 timestamptz not null default now()
);

alter table public.odoo_pedidos            enable row level security;
alter table public.conciliacion_ajustes    enable row level security;
alter table public.conciliacion_parametros enable row level security;

create policy odoo_pedidos_read on public.odoo_pedidos for select to authenticated
  using (public.es_direccion());
create policy odoo_pedidos_write on public.odoo_pedidos for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

create policy conciliacion_ajustes_read on public.conciliacion_ajustes for select to authenticated
  using (public.es_direccion());
create policy conciliacion_ajustes_write on public.conciliacion_ajustes for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

create policy conciliacion_parametros_read on public.conciliacion_parametros for select to authenticated
  using (public.es_direccion());
create policy conciliacion_parametros_write on public.conciliacion_parametros for all to authenticated
  using (public.es_admin()) with check (public.es_admin());
