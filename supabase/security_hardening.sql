-- =============================================================================
-- EL SAZÓN DE HELEM C.A. - ENDURECIMIENTO DE SEGURIDAD EN SUPABASE
-- Ejecutar una vez en: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- Este script es seguro de ejecutar varias veces (idempotente).
-- =============================================================================

-- 1. Habilitar pgcrypto para cifrado bcrypt de contraseñas existentes
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- 2. Tabla de configuración del servidor (ej. tasa de cambio compartida)
CREATE TABLE IF NOT EXISTS public.app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.app_config (key, value)
VALUES ('tasa_cambio', '36.50')
ON CONFLICT (key) DO NOTHING;

-- 3. Tabla persistente para límite de peticiones e intentos de inicio de sesión
CREATE TABLE IF NOT EXISTS public.app_rate_limits (
  rate_key TEXT PRIMARY KEY,
  hits INTEGER NOT NULL DEFAULT 0,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_until TIMESTAMPTZ
);

-- 4. Migrar contraseñas existentes en texto plano a hash bcrypt seguro (costo 12)
UPDATE public.usuarios
SET password = extensions.crypt(password, extensions.gen_salt('bf', 12))
WHERE password IS NOT NULL
  AND password <> ''
  AND password NOT LIKE '$2a$%'
  AND password NOT LIKE '$2b$%'
  AND password NOT LIKE 'scrypt$%';

UPDATE public.clientes
SET clave_portal = extensions.crypt(clave_portal, extensions.gen_salt('bf', 12))
WHERE clave_portal IS NOT NULL
  AND clave_portal <> ''
  AND clave_portal NOT LIKE '$2a$%'
  AND clave_portal NOT LIKE '$2b$%'
  AND clave_portal NOT LIKE 'scrypt$%';

-- 5. Función privada (solo service_role) para verificar hashes bcrypt durante transición a scrypt
CREATE OR REPLACE FUNCTION public.verify_bcrypt_password(
  plain_text TEXT,
  hashed_text TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF plain_text IS NULL OR hashed_text IS NULL THEN
    RETURN FALSE;
  END IF;
  RETURN extensions.crypt(plain_text, hashed_text) = hashed_text;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_bcrypt_password(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.verify_bcrypt_password(TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.verify_bcrypt_password(TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.verify_bcrypt_password(TEXT, TEXT) TO service_role;

-- 6. Activar Row Level Security (RLS) en TODAS las tablas y revocar acceso público directo.
--    Toda lectura y escritura pasa únicamente por el servidor privado en Vercel (/api/*).
DO $$
DECLARE
  tbl TEXT;
  pol RECORD;
  tables_list TEXT[] := ARRAY[
    'usuarios',
    'clientes',
    'bienes_clientes',
    'productos',
    'precios_platos',
    'empleados',
    'asistencias',
    'pagos_nomina',
    'comidas_servidas',
    'consumos_diarios',
    'app_config',
    'app_rate_limits'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables_list LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      -- Eliminar políticas permisivas previas si existieran
      FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol.policyname, tbl);
      END LOOP;

      -- Activar y forzar RLS
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', tbl);

      -- Política explícita de denegación total para anon y authenticated
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);',
        'deny_direct_public_access',
        tbl
      );

      -- Defensa en profundidad: revocar permisos directos del esquema público
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated;', tbl);
    END IF;
  END LOOP;
END;
$$;

-- 7. Verificar que RLS está activo en todas las tablas del esquema public
SELECT
  tablename AS tabla,
  rowsecurity AS rls_activo
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;
