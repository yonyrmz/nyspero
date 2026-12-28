-- 0047_rls_unscoped_service.sql -- Aislamiento por tenant cuando hay contexto, acceso de servicio cuando no lo hay.
-- Cuando app.business_id está fijado (toda petición de un negocio), RLS confina
-- estrictamente SELECT/INSERT/UPDATE/DELETE a ese business_id.
-- Cuando no está fijado (apex: superadmin, resolución de dominios, reservas por /slug,
-- webhooks, sweeps multi-tenant), las políticas permiten el acceso de servicio;
-- la autorización de esos endpoints la decide la aplicación.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'api_keys', 'appointments', 'automations', 'booking_links', 'business_images',
    'business_members', 'calendar_targets', 'cash_movements', 'closures', 'customers',
    'deposits', 'domains', 'gift_cards', 'holiday_overrides', 'invitations',
    'locations', 'notifications', 'online_payments', 'payment_connections',
    'product_attributes', 'products', 'resources', 'sales', 'services',
    'stock_movements', 'subscriptions', 'surveys', 'usage_counters',
    'weekly_hours', 'subscription_webhook_events'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_tenant', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (coalesce(current_setting(''app.business_id'', true), '''') = '''' OR business_id = current_setting(''app.business_id'', true)) WITH CHECK (coalesce(current_setting(''app.business_id'', true), '''') = '''' OR business_id = current_setting(''app.business_id'', true))',
      'rls_' || t || '_tenant', t
    );
  END LOOP;
END $$;
