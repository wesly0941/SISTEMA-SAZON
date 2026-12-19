import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import {
  type ApiRequest,
  type ApiResponse,
  applySecurityHeaders,
  checkRateLimit,
  getClientIp,
  hashPassword,
  parseJsonBody,
  requireSession,
  verifyCsrf,
} from './_lib/security.js';
import {
  ALLOWED_ASSET_STATES,
  ALLOWED_UNITS,
  cleanText,
  isValidISODate,
  isValidISOMonth,
  isValidRubro,
  parseNumberInRange,
  parsePositiveInt,
  validateDishImage,
} from './_lib/validators.js';

const KITCHEN_ACTIONS = new Set([
  'save_dish',
  'deduct_supply',
  'toggle_attendance',
]);

const SUPERVISOR_ONLY_ACTIONS = new Set([
  'create_user',
  'delete_user',
  'save_client',
  'delete_client',
  'save_asset',
  'delete_asset',
  'upsert_product',
  'bulk_import_products',
  'delete_product',
  'create_dish_type',
  'update_price',
  'delete_dish_type',
  'toggle_pago_comida',
  'update_comida',
  'delete_comida',
  'update_gasto',
  'delete_gasto',
  'update_tasa',
  'update_theme',
  'save_employee',
  'delete_employee',
  'pay_period',
  'revert_payment',
]);

function getTodayISO(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (!applySecurityHeaders(req, res)) return;

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  if (!verifyCsrf(req, res)) return;

  const ip = getClientIp(req);
  const rl = await checkRateLimit(`api_actions:${ip}`, 90, 60, true);
  if (!rl.allowed) {
    res.status(429).json({
      error: 'Demasiadas operaciones en poco tiempo. Espere unos segundos.',
    });
    return;
  }

  const session = requireSession(req, res, ['supervisor', 'cocina']);
  if (!session) return;

  const body = parseJsonBody(req);
  const action = typeof body.action === 'string' ? body.action : '';
  const payload =
    body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
      ? (body.payload as Record<string, unknown>)
      : {};

  if (!KITCHEN_ACTIONS.has(action) && !SUPERVISOR_ONLY_ACTIONS.has(action)) {
    res.status(400).json({ error: 'Operación no reconocida.' });
    return;
  }

  if (SUPERVISOR_ONLY_ACTIONS.has(action) && session.role !== 'supervisor') {
    res.status(403).json({
      error: 'Esta acción requiere permisos de Supervisor General.',
    });
    return;
  }

  try {
    const admin = getSupabaseAdmin();

    // =====================================================================
    // KITCHEN & SUPERVISOR ACTIONS
    // =====================================================================
    if (action === 'save_dish') {
      const fecha_full = isValidISODate(payload.fecha_full)
        ? payload.fecha_full
        : null;
      const hora = cleanText(payload.hora ?? '', 0, 20) ?? '';
      const tipo = cleanText(payload.tipo, 1, 80);
      const nombre = cleanText(payload.nombre, 2, 300);
      const cliente = cleanText(payload.cliente, 1, 120);
      const cantidad = parsePositiveInt(payload.cantidad, 10_000);
      const foto_url = validateDishImage(payload.foto_url);

      if (!fecha_full || !tipo || !nombre || !cliente || !cantidad) {
        res.status(400).json({ error: 'Datos del plato incompletos o inválidos.' });
        return;
      }
      if (!foto_url) {
        res.status(400).json({
          error: 'Imagen inválida. Solo se permiten JPG, PNG o WebP de hasta 600 KB.',
        });
        return;
      }

      // Validate client and dish category exist on the server
      const [clientCheck, priceCheck] = await Promise.all([
        admin.from('clientes').select('id').eq('nombre', cliente).maybeSingle(),
        admin.from('precios_platos').select('nombre').eq('nombre', tipo).maybeSingle(),
      ]);

      if (!clientCheck.data) {
        res.status(400).json({ error: 'El cliente seleccionado no está registrado.' });
        return;
      }
      if (!priceCheck.data) {
        res.status(400).json({ error: 'El tipo de plato seleccionado no existe en el catálogo.' });
        return;
      }

      const { error } = await admin.from('comidas_servidas').insert([
        {
          fecha_full,
          hora,
          tipo,
          nombre,
          cliente,
          cantidad,
          foto_url,
          pagado: false,
        },
      ]);

      if (error) {
        res.status(500).json({ error: 'No se pudo guardar el registro del plato.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'deduct_supply') {
      const productId = parsePositiveInt(payload.productId);
      const cantidad = parseNumberInRange(payload.cantidad, 0.001, 100_000);
      if (!productId || !cantidad) {
        res.status(400).json({ error: 'Producto o cantidad inválida.' });
        return;
      }

      const { data: item, error: fetchErr } = await admin
        .from('productos')
        .select('id, rubro, nombre, unidad, stock')
        .eq('id', productId)
        .maybeSingle();

      if (fetchErr || !item) {
        res.status(404).json({ error: 'Producto no encontrado en inventario.' });
        return;
      }

      const currentStock = parseFloat(item.stock);
      if (cantidad > currentStock) {
        res.status(400).json({
          error: 'La cantidad solicitada supera el stock disponible en almacén.',
        });
        return;
      }

      const nuevoStock = Number((currentStock - cantidad).toFixed(3));
      const { error: updErr } = await admin
        .from('productos')
        .update({ stock: nuevoStock })
        .eq('id', item.id);

      if (updErr) {
        res.status(500).json({ error: 'No se pudo actualizar el inventario.' });
        return;
      }

      const { error: insErr } = await admin.from('consumos_diarios').insert([
        {
          fecha: getTodayISO(),
          producto: item.nombre,
          rubro: item.rubro,
          cantidad,
          unidad: item.unidad || 'Unid',
        },
      ]);

      if (insErr) {
        res.status(500).json({ error: 'No se pudo registrar el consumo diario.' });
        return;
      }

      res.status(200).json({ ok: true, nuevoStock });
      return;
    }

    if (action === 'toggle_attendance') {
      const fecha = isValidISODate(payload.fecha) ? payload.fecha : null;
      const cedula = cleanText(payload.cedula, 3, 30);
      if (!fecha || !cedula) {
        res.status(400).json({ error: 'Fecha o cédula inválida.' });
        return;
      }

      const { data: emp } = await admin
        .from('empleados')
        .select('id')
        .eq('cedula', cedula)
        .maybeSingle();

      if (!emp) {
        res.status(404).json({ error: 'Trabajador no encontrado.' });
        return;
      }

      const { data: existing } = await admin
        .from('asistencias')
        .select('presente')
        .eq('cedula', cedula)
        .eq('fecha', fecha)
        .maybeSingle();

      const nuevoEstado = existing ? !existing.presente : true;

      const { error } = await admin
        .from('asistencias')
        .upsert([{ cedula, fecha, presente: nuevoEstado }], {
          onConflict: 'cedula,fecha',
        });

      if (error) {
        res.status(500).json({ error: 'No se pudo actualizar la asistencia.' });
        return;
      }
      res.status(200).json({ ok: true, presente: nuevoEstado });
      return;
    }

    // =====================================================================
    // SUPERVISOR-ONLY ACTIONS
    // =====================================================================
    if (action === 'create_user') {
      const usuario = cleanText(payload.usuario, 3, 40);
      const password =
        typeof payload.password === 'string' ? payload.password.trim() : '';
      const rol =
        payload.rol === 'supervisor' || payload.rol === 'cocina'
          ? payload.rol
          : null;

      if (!usuario || !/^[A-Za-z0-9._-]+$/.test(usuario)) {
        res.status(400).json({
          error:
            'El nombre de usuario debe tener entre 3 y 40 caracteres (letras, números, punto, guion o guion bajo).',
        });
        return;
      }
      if (password.length < 8 || password.length > 128) {
        res.status(400).json({
          error: 'La contraseña debe tener al menos 8 caracteres.',
        });
        return;
      }
      if (!rol) {
        res.status(400).json({ error: 'Rol de usuario inválido.' });
        return;
      }

      const passwordHash = hashPassword(password);
      const { error } = await admin
        .from('usuarios')
        .insert([{ usuario, password: passwordHash, rol }]);

      if (error) {
        res.status(400).json({
          error: 'No se pudo crear el usuario (verifique que no esté duplicado).',
        });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'delete_user') {
      const id = parsePositiveInt(payload.id);
      if (!id) {
        res.status(400).json({ error: 'ID de usuario inválido.' });
        return;
      }
      if (session.sub === `user:${id}`) {
        res.status(400).json({ error: 'No puede eliminar su propio usuario activo.' });
        return;
      }

      const { data: target } = await admin
        .from('usuarios')
        .select('rol')
        .eq('id', id)
        .maybeSingle();

      if (target?.rol === 'supervisor') {
        const { count } = await admin
          .from('usuarios')
          .select('id', { count: 'exact', head: true })
          .eq('rol', 'supervisor');
        if ((count || 0) <= 1) {
          res.status(400).json({
            error: 'No se puede eliminar al último supervisor del sistema.',
          });
          return;
        }
      }

      const { error } = await admin.from('usuarios').delete().eq('id', id);
      if (error) {
        res.status(500).json({ error: 'No se pudo eliminar el usuario.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'save_client') {
      const nombre = cleanText(payload.nombre, 2, 120);
      const clavePortal =
        typeof payload.clave_portal === 'string'
          ? payload.clave_portal.trim()
          : '';

      if (!nombre) {
        res.status(400).json({ error: 'Nombre de cliente inválido.' });
        return;
      }
      if (clavePortal.length < 6 || clavePortal.length > 128) {
        res.status(400).json({
          error: 'La clave del portal debe tener al menos 6 caracteres.',
        });
        return;
      }

      const hashedKey = hashPassword(clavePortal);
      const { error } = await admin
        .from('clientes')
        .upsert([{ nombre, clave_portal: hashedKey }], { onConflict: 'nombre' });

      if (error) {
        res.status(500).json({ error: 'No se pudo guardar el cliente.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'delete_client') {
      const id = parsePositiveInt(payload.id);
      if (!id) {
        res.status(400).json({ error: 'ID de cliente inválido.' });
        return;
      }
      const { error } = await admin.from('clientes').delete().eq('id', id);
      if (error) {
        res.status(500).json({ error: 'No se pudo eliminar el cliente.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'save_asset') {
      const cliente = cleanText(payload.cliente, 1, 120);
      const nombre_bien = cleanText(payload.nombre_bien, 2, 160);
      const codigo_serial = cleanText(payload.codigo_serial ?? 'S/N', 1, 60) || 'S/N';
      const cantidad = parsePositiveInt(payload.cantidad, 10_000);
      const estado =
        typeof payload.estado === 'string' &&
        (ALLOWED_ASSET_STATES as readonly string[]).includes(payload.estado)
          ? payload.estado
          : null;
      const observacion = cleanText(payload.observacion ?? '', 0, 300) ?? '';
      const fecha_asignacion = isValidISODate(payload.fecha_asignacion)
        ? payload.fecha_asignacion
        : getTodayISO();

      if (!cliente || !nombre_bien || !cantidad || !estado) {
        res.status(400).json({ error: 'Datos del bien inválidos.' });
        return;
      }

      const { error } = await admin.from('bienes_clientes').insert([
        {
          cliente,
          nombre_bien,
          codigo_serial,
          cantidad,
          estado,
          observacion,
          fecha_asignacion,
        },
      ]);

      if (error) {
        res.status(500).json({ error: 'No se pudo registrar el bien asignado.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'delete_asset') {
      const id = parsePositiveInt(payload.id);
      if (!id) {
        res.status(400).json({ error: 'ID de bien inválido.' });
        return;
      }
      const { error } = await admin.from('bienes_clientes').delete().eq('id', id);
      if (error) {
        res.status(500).json({ error: 'No se pudo eliminar el bien.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'upsert_product') {
      const rubro = isValidRubro(payload.rubro) ? payload.rubro : null;
      const producto = cleanText(payload.producto, 1, 120);
      const unidad =
        typeof payload.unidad === 'string' &&
        (ALLOWED_UNITS as readonly string[]).includes(payload.unidad)
          ? payload.unidad
          : 'Unid';
      const stock = parseNumberInRange(payload.stock, 0, 1_000_000);
      const stockMin = parseNumberInRange(payload.stockMin, 0, 1_000_000);

      if (!rubro || !producto || stock === null || stockMin === null) {
        res.status(400).json({ error: 'Datos del producto inválidos.' });
        return;
      }

      // Check existing product on server
      const { data: existingList } = await admin
        .from('productos')
        .select('id, nombre, stock')
        .eq('rubro', rubro);

      const exist = (existingList || []).find(
        (i) => String(i.nombre).toLowerCase() === producto.toLowerCase()
      );

      if (exist) {
        const nuevoStock = Number((parseFloat(exist.stock) + stock).toFixed(3));
        const { error } = await admin
          .from('productos')
          .update({ stock: nuevoStock, stock_min: stockMin, unidad })
          .eq('id', exist.id);

        if (error) {
          res.status(500).json({ error: 'No se pudo actualizar el stock.' });
          return;
        }
        res.status(200).json({ ok: true, updated: true, nuevoStock, unidad });
        return;
      }

      const { error } = await admin.from('productos').insert([
        {
          rubro,
          nombre: producto,
          unidad,
          stock,
          stock_min: stockMin,
        },
      ]);

      if (error) {
        res.status(500).json({ error: 'No se pudo registrar el producto.' });
        return;
      }
      res.status(200).json({ ok: true, updated: false });
      return;
    }

    if (action === 'bulk_import_products') {
      const rawItems = Array.isArray(payload.items) ? payload.items : null;
      if (!rawItems || rawItems.length === 0 || rawItems.length > 1000) {
        res.status(400).json({
          error: 'El archivo debe contener entre 1 y 1000 productos válidos.',
        });
        return;
      }

      const validated: Array<{
        rubro: string;
        nombre: string;
        unidad: string;
        stock: number;
        stock_min: number;
      }> = [];

      for (const row of rawItems) {
        if (!row || typeof row !== 'object') continue;
        const r = row as Record<string, unknown>;
        const rubro = isValidRubro(r.rubro) ? r.rubro : null;
        const nombre = cleanText(r.nombre, 1, 120);
        const unidad = cleanText(r.unidad ?? 'Unid', 1, 30) || 'Unid';
        const stock = parseNumberInRange(r.stock, 0, 1_000_000);
        const stock_min = parseNumberInRange(r.stock_min, 0, 1_000_000);
        if (rubro && nombre && stock !== null && stock_min !== null) {
          validated.push({ rubro, nombre, unidad, stock, stock_min });
        }
      }

      if (validated.length === 0) {
        res.status(400).json({ error: 'No se encontraron productos válidos.' });
        return;
      }

      const { error } = await admin.from('productos').insert(validated);
      if (error) {
        res.status(500).json({ error: 'No se pudieron importar los productos.' });
        return;
      }
      res.status(200).json({ ok: true, count: validated.length });
      return;
    }

    if (action === 'delete_product') {
      const id = parsePositiveInt(payload.id);
      if (!id) {
        res.status(400).json({ error: 'ID de producto inválido.' });
        return;
      }
      const { error } = await admin.from('productos').delete().eq('id', id);
      if (error) {
        res.status(500).json({ error: 'No se pudo eliminar el producto.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'create_dish_type' || action === 'update_price') {
      const nombre = cleanText(payload.nombre, 1, 80);
      const precio = parseNumberInRange(payload.precio, 0, 10_000);
      if (!nombre || precio === null) {
        res.status(400).json({ error: 'Nombre de plato o precio inválido.' });
        return;
      }

      const { error } =
        action === 'create_dish_type'
          ? await admin
              .from('precios_platos')
              .upsert([{ nombre, precio }], { onConflict: 'nombre' })
          : await admin
              .from('precios_platos')
              .update({ precio })
              .eq('nombre', nombre);

      if (error) {
        res.status(500).json({ error: 'No se pudo guardar el precio del plato.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'delete_dish_type') {
      const nombre = cleanText(payload.nombre, 1, 80);
      if (!nombre) {
        res.status(400).json({ error: 'Categoría inválida.' });
        return;
      }
      const { error } = await admin
        .from('precios_platos')
        .delete()
        .eq('nombre', nombre);
      if (error) {
        res.status(500).json({ error: 'No se pudo eliminar la categoría.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'toggle_pago_comida') {
      const id = parsePositiveInt(payload.id);
      if (!id) {
        res.status(400).json({ error: 'ID de registro inválido.' });
        return;
      }

      const { data: current, error: getErr } = await admin
        .from('comidas_servidas')
        .select('pagado')
        .eq('id', id)
        .maybeSingle();

      if (getErr || !current) {
        res.status(404).json({ error: 'Registro no encontrado.' });
        return;
      }

      const nextPagado = !current.pagado;
      const { error } = await admin
        .from('comidas_servidas')
        .update({ pagado: nextPagado })
        .eq('id', id);

      if (error) {
        res.status(500).json({ error: 'No se pudo actualizar el estatus de pago.' });
        return;
      }
      res.status(200).json({ ok: true, pagado: nextPagado });
      return;
    }

    if (action === 'update_comida') {
      const id = parsePositiveInt(payload.id);
      const fecha_full = isValidISODate(payload.fecha_full)
        ? payload.fecha_full
        : null;
      const tipo = cleanText(payload.tipo, 1, 80);
      const nombre = cleanText(payload.nombre, 2, 300);
      const cliente = cleanText(payload.cliente, 1, 120);
      const cantidad = parsePositiveInt(payload.cantidad, 10_000);

      if (!id || !fecha_full || !tipo || !nombre || !cliente || !cantidad) {
        res.status(400).json({ error: 'Datos de actualización inválidos.' });
        return;
      }

      const { error } = await admin
        .from('comidas_servidas')
        .update({ fecha_full, tipo, nombre, cliente, cantidad })
        .eq('id', id);

      if (error) {
        res.status(500).json({ error: 'No se pudo actualizar el plato.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'delete_comida') {
      const id = parsePositiveInt(payload.id);
      if (!id) {
        res.status(400).json({ error: 'ID de plato inválido.' });
        return;
      }
      const { error } = await admin
        .from('comidas_servidas')
        .delete()
        .eq('id', id);
      if (error) {
        res.status(500).json({ error: 'No se pudo eliminar el registro.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'update_gasto') {
      const gastoId = parsePositiveInt(payload.gastoId);
      const nuevoRubro = isValidRubro(payload.nuevoRubro)
        ? payload.nuevoRubro
        : null;
      const nuevoProdId = parsePositiveInt(payload.nuevoProdId);
      const nuevaCant = parseNumberInRange(payload.nuevaCant, 0.001, 100_000);

      if (!gastoId || !nuevoRubro || !nuevoProdId || !nuevaCant) {
        res.status(400).json({ error: 'Datos del gasto inválidos.' });
        return;
      }

      const [{ data: oldGasto }, { data: newProd }] = await Promise.all([
        admin
          .from('consumos_diarios')
          .select('id, producto, rubro, cantidad')
          .eq('id', gastoId)
          .maybeSingle(),
        admin
          .from('productos')
          .select('id, rubro, nombre, unidad, stock')
          .eq('id', nuevoProdId)
          .maybeSingle(),
      ]);

      if (!oldGasto || !newProd) {
        res.status(404).json({ error: 'Registro de gasto o producto no encontrado.' });
        return;
      }

      const { data: oldProdCandidates } = await admin
        .from('productos')
        .select('id, nombre, stock')
        .eq('rubro', oldGasto.rubro);

      const oldProd = (oldProdCandidates || []).find(
        (p) =>
          String(p.nombre).toLowerCase() === String(oldGasto.producto).toLowerCase()
      );

      if (oldProd && oldProd.id === newProd.id) {
        const stockDisponible =
          parseFloat(newProd.stock) + Number(oldGasto.cantidad);
        if (nuevaCant > stockDisponible) {
          res.status(400).json({
            error: 'La cantidad gastada supera el stock disponible en inventario.',
          });
          return;
        }
        const stockFinal = Number((stockDisponible - nuevaCant).toFixed(3));
        await admin
          .from('productos')
          .update({ stock: stockFinal })
          .eq('id', newProd.id);
      } else {
        if (nuevaCant > parseFloat(newProd.stock)) {
          res.status(400).json({
            error: 'La cantidad gastada supera el stock disponible en inventario.',
          });
          return;
        }
        if (oldProd) {
          const stockDevuelto = Number(
            (parseFloat(oldProd.stock) + Number(oldGasto.cantidad)).toFixed(3)
          );
          await admin
            .from('productos')
            .update({ stock: stockDevuelto })
            .eq('id', oldProd.id);
        }
        const stockFinal = Number(
          (parseFloat(newProd.stock) - nuevaCant).toFixed(3)
        );
        await admin
          .from('productos')
          .update({ stock: stockFinal })
          .eq('id', newProd.id);
      }

      const { error } = await admin
        .from('consumos_diarios')
        .update({
          rubro: nuevoRubro,
          producto: newProd.nombre,
          cantidad: nuevaCant,
          unidad: newProd.unidad || 'Unid',
        })
        .eq('id', oldGasto.id);

      if (error) {
        res.status(500).json({ error: 'No se pudo actualizar el gasto.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'delete_gasto') {
      const gastoId = parsePositiveInt(payload.gastoId);
      if (!gastoId) {
        res.status(400).json({ error: 'ID de gasto inválido.' });
        return;
      }

      const { data: gasto } = await admin
        .from('consumos_diarios')
        .select('id, producto, rubro, cantidad')
        .eq('id', gastoId)
        .maybeSingle();

      if (!gasto) {
        res.status(404).json({ error: 'Gasto no encontrado.' });
        return;
      }

      const { data: candidates } = await admin
        .from('productos')
        .select('id, nombre, stock')
        .eq('rubro', gasto.rubro);

      const prodInv = (candidates || []).find(
        (p) =>
          String(p.nombre).toLowerCase() === String(gasto.producto).toLowerCase()
      );

      if (prodInv) {
        const nuevoStock = Number(
          (parseFloat(prodInv.stock) + Number(gasto.cantidad)).toFixed(3)
        );
        await admin
          .from('productos')
          .update({ stock: nuevoStock })
          .eq('id', prodInv.id);
      }

      const { error } = await admin
        .from('consumos_diarios')
        .delete()
        .eq('id', gasto.id);

      if (error) {
        res.status(500).json({ error: 'No se pudo eliminar el gasto.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'update_tasa') {
      const tasa = parseNumberInRange(payload.tasa, 0.01, 1_000_000);
      if (tasa === null) {
        res.status(400).json({ error: 'Ingrese una tasa de cambio válida.' });
        return;
      }

      const { error } = await admin.from('app_config').upsert(
        [
          {
            key: 'tasa_cambio',
            value: String(tasa),
            updated_at: new Date().toISOString(),
          },
        ],
        { onConflict: 'key' }
      );

      if (error) {
        res.status(500).json({ error: 'No se pudo guardar la tasa de cambio.' });
        return;
      }
      res.status(200).json({ ok: true, tasa });
      return;
    }

    if (action === 'update_theme') {
      const allowedThemes = [
        'auto',
        'normal',
        'dark',
        'navidad',
        'halloween',
        'san_valentin',
        'carnaval',
      ];
      const themeMode =
        typeof payload.themeMode === 'string' &&
        allowedThemes.includes(payload.themeMode)
          ? payload.themeMode
          : null;

      if (!themeMode) {
        res.status(400).json({ error: 'Tema visual no válido.' });
        return;
      }

      const { error } = await admin.from('app_config').upsert(
        [
          {
            key: 'app_theme',
            value: themeMode,
            updated_at: new Date().toISOString(),
          },
        ],
        { onConflict: 'key' }
      );

      if (error) {
        res.status(500).json({ error: 'No se pudo guardar el tema visual.' });
        return;
      }
      res.status(200).json({ ok: true, themeMode });
      return;
    }

    if (action === 'save_employee') {
      const editId =
        payload.editId !== null && payload.editId !== undefined
          ? parsePositiveInt(payload.editId)
          : null;
      const cedula = cleanText(payload.cedula, 3, 30);
      const nombre = cleanText(payload.nombre, 2, 120);
      const cargo = cleanText(payload.cargo, 2, 80);
      const sueldoMensual = parseNumberInRange(payload.sueldoMensual, 0, 100_000);
      const banco = cleanText(payload.banco, 1, 60);
      const telefono = cleanText(payload.telefono, 4, 30);

      if (!cedula || !nombre || !cargo || sueldoMensual === null || !banco || !telefono) {
        res.status(400).json({ error: 'Datos del trabajador inválidos.' });
        return;
      }

      const dbRow = {
        cedula,
        nombre,
        cargo,
        sueldo_mensual: sueldoMensual,
        banco,
        telefono,
      };

      const { error } = editId
        ? await admin.from('empleados').update(dbRow).eq('id', editId)
        : await admin.from('empleados').insert([dbRow]);

      if (error) {
        res.status(500).json({ error: 'No se pudo guardar el trabajador.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'delete_employee') {
      const id = parsePositiveInt(payload.id);
      if (!id) {
        res.status(400).json({ error: 'ID de trabajador inválido.' });
        return;
      }
      const { error } = await admin.from('empleados').delete().eq('id', id);
      if (error) {
        res.status(500).json({ error: 'No se pudo eliminar el trabajador.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'pay_period') {
      // SERVER-SIDE CALCULATION WITH CUMULATIVE RESET:
      // Pending days = attended days in period - already paid days in period.
      // Each payout saves a unique control receipt and resets pending days to 0.
      const cedula = cleanText(payload.cedula, 3, 30);
      const mes = isValidISOMonth(payload.mes) ? payload.mes : null;
      const quincena =
        payload.quincena === 'Q1' ||
        payload.quincena === 'Q2' ||
        payload.quincena === 'MES'
          ? payload.quincena
          : null;

      if (!cedula || !mes || !quincena) {
        res.status(400).json({ error: 'Datos de liquidación inválidos.' });
        return;
      }

      const [
        { data: emp },
        { data: asistRows },
        { data: existingPayments },
        { data: configRow },
      ] = await Promise.all([
        admin
          .from('empleados')
          .select('cedula, sueldo_mensual')
          .eq('cedula', cedula)
          .maybeSingle(),
        admin
          .from('asistencias')
          .select('fecha, presente')
          .eq('cedula', cedula)
          .eq('presente', true)
          .like('fecha', `${mes}-%`),
        admin
          .from('pagos_nomina')
          .select('quincena, dias_pagados, pagado')
          .eq('cedula', cedula)
          .eq('mes', mes)
          .eq('pagado', true),
        admin
          .from('app_config')
          .select('value')
          .eq('key', 'tasa_cambio')
          .maybeSingle(),
      ]);

      if (!emp) {
        res.status(404).json({ error: 'Trabajador no encontrado.' });
        return;
      }

      const diasAsistidos = (asistRows || []).filter((a) => {
        const dia = parseInt(String(a.fecha).split('-')[2], 10);
        if (quincena === 'Q1') return dia >= 1 && dia <= 15;
        if (quincena === 'Q2') return dia >= 16 && dia <= 31;
        return dia >= 1 && dia <= 31;
      }).length;

      const diasYaPagados = (existingPayments || [])
        .filter((p) => {
          if (quincena === 'MES') return true;
          return p.quincena === quincena;
        })
        .reduce((acc, p) => acc + (parseInt(String(p.dias_pagados || 0), 10) || 0), 0);

      const diasPendientes = Math.max(0, diasAsistidos - diasYaPagados);

      if (diasPendientes <= 0) {
        res.status(400).json({
          error: 'Este trabajador tiene 0 días pendientes por pagar en este periodo.',
        });
        return;
      }

      const tasaRaw = configRow?.value ? parseFloat(configRow.value) : 36.5;
      const tasaCambio = Number.isFinite(tasaRaw) && tasaRaw > 0 ? tasaRaw : 36.5;
      const sueldoMensual = parseFloat(emp.sueldo_mensual) || 0;
      const montoUSD = Number(((sueldoMensual / 20) * diasPendientes).toFixed(2));
      const montoBS = Number((montoUSD * tasaCambio).toFixed(2));
      // Unique key per payment receipt so multiple weekly/partial payouts are saved in history
      const clavePago = `${mes}_${quincena}_${cedula}_${Date.now()}`;

      const { error } = await admin.from('pagos_nomina').insert([
        {
          clave_pago: clavePago,
          cedula,
          mes,
          quincena,
          dias_pagados: diasPendientes,
          monto_usd: montoUSD,
          monto_bs: montoBS,
          tasa_cambio: tasaCambio,
          pagado: true,
          fecha_pago: getTodayISO(),
        },
      ]);

      if (error) {
        res.status(500).json({ error: 'No se pudo registrar el pago en el control.' });
        return;
      }

      res.status(200).json({
        ok: true,
        payment: {
          clavePago,
          diasPagados: diasPendientes,
          montoUSD,
          montoBS,
          tasaCambio,
        },
      });
      return;
    }

    if (action === 'revert_payment') {
      const clavePago = cleanText(payload.clavePago, 5, 80);
      if (!clavePago) {
        res.status(400).json({ error: 'Clave de pago inválida.' });
        return;
      }
      const { error } = await admin
        .from('pagos_nomina')
        .delete()
        .eq('clave_pago', clavePago);
      if (error) {
        res.status(500).json({ error: 'No se pudo anular el registro de pago.' });
        return;
      }
      res.status(200).json({ ok: true });
      return;
    }

    res.status(400).json({ error: 'Acción no soportada.' });
  } catch {
    res.status(500).json({ error: 'Error interno al procesar la solicitud.' });
  }
}
