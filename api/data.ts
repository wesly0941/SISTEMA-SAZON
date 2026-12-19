import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import {
  type ApiRequest,
  type ApiResponse,
  applySecurityHeaders,
  checkRateLimit,
  getClientIp,
  requireSession,
} from './_lib/security.js';

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (!applySecurityHeaders(req, res)) return;

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  const ip = getClientIp(req);
  const rl = await checkRateLimit(`api_data:${ip}`, 120, 60, true);
  if (!rl.allowed) {
    res.status(429).json({ error: 'Límite de peticiones alcanzado. Intente en unos segundos.' });
    return;
  }

  const session = requireSession(req, res);
  if (!session) return;

  try {
    const admin = getSupabaseAdmin();
    const scope =
      typeof req.query?.scope === 'string' ? req.query.scope : 'full';
    const section =
      typeof req.query?.section === 'string' ? req.query.section : '';

    const want = (tables: string[]): Set<string> => new Set(tables);
    let requestedTables: Set<string>;

    if (session.role === 'cliente') {
      if (scope === 'section' && section === 'secPortalClienteBienes') {
        requestedTables = want(['bienes_clientes']);
      } else if (scope === 'section' && section === 'secPortalClienteDeuda') {
        requestedTables = want(['comidas_servidas', 'precios_platos']);
      } else {
        requestedTables = want([
          'comidas_servidas',
          'precios_platos',
          'bienes_clientes',
        ]);
      }
    } else if (session.role === 'cocina') {
      if (scope === 'section') {
        switch (section) {
          case 'secComidas':
          case 'secDiarioCocina':
            requestedTables = want([
              'comidas_servidas',
              'clientes',
              'precios_platos',
            ]);
            break;
          case 'secInsumosCocina':
            requestedTables = want(['productos', 'consumos_diarios']);
            break;
          case 'secNominaCocina':
            requestedTables = want(['empleados', 'asistencias']);
            break;
          default:
            requestedTables = want(['comidas_servidas']);
            break;
        }
      } else {
        requestedTables = want([
          'clientes',
          'precios_platos',
          'comidas_servidas',
          'productos',
          'consumos_diarios',
          'empleados',
          'asistencias',
        ]);
      }
    } else {
      // Supervisor
      if (scope === 'section') {
        switch (section) {
          case 'secDashboardSup':
            requestedTables = want([
              'comidas_servidas',
              'productos',
              'consumos_diarios',
              'asistencias',
              'empleados',
              'clientes',
              'precios_platos',
              'app_config',
            ]);
            break;
          case 'secReportesCocina':
          case 'secPdfReportes':
            requestedTables = want([
              'comidas_servidas',
              'consumos_diarios',
              'productos',
              'precios_platos',
              'clientes',
            ]);
            break;
          case 'secInventarioSup':
            requestedTables = want(['productos']);
            break;
          case 'secNominaSup':
            requestedTables = want([
              'empleados',
              'asistencias',
              'pagos_nomina',
              'app_config',
            ]);
            break;
          case 'secClientesSup':
            requestedTables = want(['clientes']);
            break;
          case 'secBienesSup':
            requestedTables = want(['bienes_clientes', 'clientes']);
            break;
          case 'secPreciosPlatos':
            requestedTables = want(['precios_platos']);
            break;
          case 'secUsuariosSup':
            requestedTables = want(['usuarios']);
            break;
          default:
            requestedTables = want(['comidas_servidas', 'app_config']);
            break;
        }
      } else {
        requestedTables = want([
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
        ]);
      }
    }

    const payload: Record<string, unknown> = {};
    const tasks: Array<Promise<void>> = [];

    if (requestedTables.has('usuarios') && session.role === 'supervisor') {
      tasks.push(
        (async () => {
          // NEVER return password or hash
          const { data, error } = await admin
            .from('usuarios')
            .select('id, usuario, rol')
            .order('id', { ascending: true });
          if (!error && data) payload.usuarios = data;
        })()
      );
    }

    if (requestedTables.has('clientes') && session.role !== 'cliente') {
      tasks.push(
        (async () => {
          const { data, error } = await admin
            .from('clientes')
            .select('id, nombre, clave_portal')
            .order('nombre', { ascending: true });
          if (!error && data) {
            // NEVER send clave_portal or hash to browser
            payload.clientes = data.map((c) => ({
              id: c.id,
              nombre: c.nombre,
              clave_asignada: Boolean(c.clave_portal),
            }));
          }
        })()
      );
    }

    if (requestedTables.has('bienes_clientes')) {
      tasks.push(
        (async () => {
          let q = admin
            .from('bienes_clientes')
            .select(
              'id, cliente, nombre_bien, codigo_serial, cantidad, estado, observacion, fecha_asignacion'
            )
            .order('id', { ascending: false });
          if (session.role === 'cliente') {
            q = q.eq('cliente', session.nombre);
          }
          const { data, error } = await q;
          if (!error && data) payload.bienesClientes = data;
        })()
      );
    }

    if (requestedTables.has('productos') && session.role !== 'cliente') {
      tasks.push(
        (async () => {
          const { data, error } = await admin
            .from('productos')
            .select('id, rubro, nombre, unidad, stock, stock_min')
            .order('nombre', { ascending: true });
          if (!error && data) {
            payload.inventario = data.map((i) => ({
              id: i.id,
              rubro: i.rubro,
              producto: i.nombre,
              unidad: i.unidad,
              stock: parseFloat(i.stock),
              stockMin: parseFloat(i.stock_min),
            }));
          }
        })()
      );
    }

    if (requestedTables.has('precios_platos')) {
      tasks.push(
        (async () => {
          const { data, error } = await admin
            .from('precios_platos')
            .select('nombre, precio');
          if (!error && data && data.length > 0) {
            const prices: Record<string, number> = {};
            data.forEach((p) => {
              prices[p.nombre] = parseFloat(p.precio);
            });
            payload.preciosPlatos = prices;
          }
        })()
      );
    }

    if (requestedTables.has('empleados') && session.role !== 'cliente') {
      tasks.push(
        (async () => {
          if (session.role === 'supervisor') {
            const { data, error } = await admin
              .from('empleados')
              .select('id, cedula, nombre, cargo, sueldo_mensual, banco, telefono')
              .order('nombre', { ascending: true });
            if (!error && data) {
              payload.nomina = data.map((e) => ({
                id: e.id,
                cedula: e.cedula,
                nombre: e.nombre,
                cargo: e.cargo,
                sueldoMensual: parseFloat(e.sueldo_mensual),
                banco: e.banco,
                telefono: e.telefono,
              }));
            }
          } else {
            // Kitchen role only needs attendance roster — no salary, bank, or phone PII
            const { data, error } = await admin
              .from('empleados')
              .select('id, cedula, nombre, cargo')
              .order('nombre', { ascending: true });
            if (!error && data) {
              payload.nomina = data.map((e) => ({
                id: e.id,
                cedula: e.cedula,
                nombre: e.nombre,
                cargo: e.cargo,
                sueldoMensual: 0,
                banco: '',
                telefono: '',
              }));
            }
          }
        })()
      );
    }

    if (requestedTables.has('asistencias') && session.role !== 'cliente') {
      tasks.push(
        (async () => {
          const { data, error } = await admin
            .from('asistencias')
            .select('id, cedula, fecha, presente')
            .limit(5000);
          if (!error && data) payload.asistencias = data;
        })()
      );
    }

    if (requestedTables.has('pagos_nomina') && session.role === 'supervisor') {
      tasks.push(
        (async () => {
          const { data, error } = await admin
            .from('pagos_nomina')
            .select(
              'id, clave_pago, cedula, mes, quincena, pagado, monto_usd, monto_bs, tasa_cambio, dias_pagados, fecha_pago'
            )
            .order('id', { ascending: false });
          if (!error && data) {
            const next: Record<string, unknown> = {};
            data.forEach((p) => {
              next[p.clave_pago] = {
                id: p.id,
                clave_pago: p.clave_pago,
                cedula: p.cedula,
                mes: p.mes,
                quincena: p.quincena,
                pagado: p.pagado,
                montoUSD: parseFloat(p.monto_usd || 0),
                montoBS: parseFloat(p.monto_bs || 0),
                tasaCambio: parseFloat(p.tasa_cambio || 0),
                diasPagados: parseInt(p.dias_pagados || 0, 10),
                fecha_pago: p.fecha_pago
                  ? String(p.fecha_pago).substring(0, 10)
                  : '',
              };
            });
            payload.pagosNomina = next;
          }
        })()
      );
    }

    if (requestedTables.has('comidas_servidas')) {
      tasks.push(
        (async () => {
          let q = admin
            .from('comidas_servidas')
            .select(
              'id, fecha_full, hora, tipo, nombre, cliente, cantidad, pagado'
            )
            .order('fecha_full', { ascending: false })
            .order('id', { ascending: false })
            .limit(2000);
          if (session.role === 'cliente') {
            q = q.eq('cliente', session.nombre);
          }
          const { data, error } = await q;
          if (!error && data) {
            payload.registroComidas = data.map((item) => ({
              ...item,
              fecha_limpia: item.fecha_full
                ? String(item.fecha_full).substring(0, 10)
                : '',
            }));
          }
        })()
      );
    }

    if (requestedTables.has('consumos_diarios') && session.role !== 'cliente') {
      tasks.push(
        (async () => {
          const { data, error } = await admin
            .from('consumos_diarios')
            .select('id, fecha, producto, rubro, cantidad, unidad')
            .order('fecha', { ascending: false })
            .limit(3000);
          if (!error && data) {
            payload.consumosDiarios = data.map((c) => ({
              ...c,
              fecha_limpia: c.fecha ? String(c.fecha).substring(0, 10) : '',
            }));
          }
        })()
      );
    }

    // Always sync global UI theme for all roles (propagates Supervisor theme changes within 30s)
    tasks.push(
      (async () => {
        const keys =
          requestedTables.has('app_config') && session.role === 'supervisor'
            ? ['app_theme', 'tasa_cambio']
            : ['app_theme'];
        const { data, error } = await admin
          .from('app_config')
          .select('key, value')
          .in('key', keys);
        if (!error && data) {
          const allowedThemes = [
            'auto',
            'normal',
            'dark',
            'navidad',
            'halloween',
            'san_valentin',
            'carnaval',
          ];
          for (const row of data) {
            if (row.key === 'app_theme' && allowedThemes.includes(row.value)) {
              payload.themeMode = row.value;
            }
            if (
              row.key === 'tasa_cambio' &&
              session.role === 'supervisor' &&
              row.value
            ) {
              const parsed = parseFloat(row.value);
              if (Number.isFinite(parsed) && parsed > 0) {
                payload.tasaCambio = parsed;
              }
            }
          }
        }
      })()
    );

    await Promise.allSettled(tasks);
    res.status(200).json(payload);
  } catch {
    res.status(500).json({ error: 'No se pudieron cargar los datos del servidor.' });
  }
}
