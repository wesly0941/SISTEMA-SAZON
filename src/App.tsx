import { useState, useEffect, useCallback, useRef } from 'react';
import { ApiError, apiGet, apiPost } from './lib/api';
import { clearDishPhotoCache, getCachedDishPhoto } from './lib/dishPhotos';
import {
  EffectiveTheme,
  ThemeMode,
  isValidThemeMode,
  resolveEffectiveTheme,
} from './lib/themes';
import {
  ActiveSection,
  AttendanceRecord,
  Client,
  ClientAsset,
  CurrentUser,
  DailyConsumption,
  Employee,
  InventoryItem,
  PayrollPayment,
  ServedDish,
  SystemUser,
  UserRole,
} from './types';
import { formatBs, formatUSD } from './utils/format';
import { ToastContainer, ToastItem } from './components/ui/Toast';
import { ConfirmModal } from './components/ui/ConfirmModal';
import { ImageModal } from './components/ui/ImageModal';
import { LoginView } from './components/LoginView';
import { AppShell } from './components/layout/AppShell';
import { ComidasSection } from './components/kitchen/ComidasSection';
import { InsumosSection } from './components/kitchen/InsumosSection';
import { DiarioVisualSection } from './components/kitchen/DiarioVisualSection';
import { AsistenciaCocinaSection } from './components/kitchen/AsistenciaCocinaSection';
import { DashboardSection } from './components/supervisor/DashboardSection';
import { UsuariosSection } from './components/supervisor/UsuariosSection';
import { ClientesSection } from './components/supervisor/ClientesSection';
import { BienesSection } from './components/supervisor/BienesSection';
import { InventarioSection } from './components/supervisor/InventarioSection';
import { PreciosSection } from './components/supervisor/PreciosSection';
import { ReportesCocinaSection } from './components/supervisor/ReportesCocinaSection';
import { PdfReportesSection } from './components/supervisor/PdfReportesSection';
import { NominaSection } from './components/supervisor/NominaSection';
import { AparienciaSection } from './components/supervisor/AparienciaSection';
import { PortalDeudaSection } from './components/client/PortalDeudaSection';
import { PortalBienesSection } from './components/client/PortalBienesSection';
import { ThemeAtmosphere } from './components/ui/ThemeAtmosphere';

const DEFAULT_PRICES: Record<string, number> = {
  Ejecutivo: 3.5,
  Especial: 5.0,
  Sopa: 2.0,
  Postre: 1.5,
};

const AUTO_SYNC_INTERVAL_MS = 30_000;

const ROLE_ALLOWED_SECTIONS: Record<UserRole, ActiveSection[]> = {
  cocina: [
    'secComidas',
    'secInsumosCocina',
    'secDiarioCocina',
    'secNominaCocina',
  ],
  supervisor: [
    'secDashboardSup',
    'secReportesCocina',
    'secInventarioSup',
    'secNominaSup',
    'secPdfReportes',
    'secClientesSup',
    'secBienesSup',
    'secPreciosPlatos',
    'secUsuariosSup',
    'secAparienciaSup',
  ],
  cliente: ['secPortalClienteDeuda', 'secPortalClienteBienes'],
};

function defaultSectionForRole(role: UserRole): ActiveSection {
  if (role === 'cocina') return 'secComidas';
  if (role === 'supervisor') return 'secDashboardSup';
  return 'secPortalClienteDeuda';
}

function getCurrentTimeLabel(): string {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

interface DataPayload {
  usuarios?: SystemUser[];
  clientes?: Client[];
  bienesClientes?: ClientAsset[];
  inventario?: InventoryItem[];
  preciosPlatos?: Record<string, number>;
  nomina?: Employee[];
  asistencias?: AttendanceRecord[];
  pagosNomina?: Record<string, PayrollPayment>;
  registroComidas?: ServedDish[];
  consumosDiarios?: DailyConsumption[];
  tasaCambio?: number;
  themeMode?: ThemeMode;
}

interface ConfirmState {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  variant?: 'danger' | 'primary';
  action: (() => Promise<void> | void) | null;
}

export default function App() {
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [activeSection, setActiveSection] =
    useState<ActiveSection>('secComidas');
  const [tasaCambio, setTasaCambio] = useState<number>(36.5);
  const [themeMode, setThemeMode] = useState<ThemeMode>('auto');
  const [previewTheme, setPreviewTheme] = useState<EffectiveTheme | null>(null);

  const [loadingInitial, setLoadingInitial] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoSyncing, setAutoSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');

  const syncInFlightRef = useRef(false);
  const lastSyncTimestampRef = useRef(0);
  const lastHashRef = useRef<Record<string, string>>({});

  const [usuariosSistema, setUsuariosSistema] = useState<SystemUser[]>([]);
  const [clientes, setClientes] = useState<Client[]>([]);
  const [bienesClientes, setBienesClientes] = useState<ClientAsset[]>([]);
  const [inventario, setInventario] = useState<InventoryItem[]>([]);
  const [preciosPlatos, setPreciosPlatos] =
    useState<Record<string, number>>(DEFAULT_PRICES);
  const [registroComidas, setRegistroComidas] = useState<ServedDish[]>([]);
  const [consumosDiarios, setConsumosDiarios] = useState<DailyConsumption[]>(
    []
  );
  const [nomina, setNomina] = useState<Employee[]>([]);
  const [asistencias, setAsistencias] = useState<AttendanceRecord[]>([]);
  const [pagosNomina, setPagosNomina] = useState<
    Record<string, PayrollPayment>
  >({});

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>({
    open: false,
    title: '',
    description: '',
    action: null,
  });

  const notify = useCallback(
    (message: string, type: 'success' | 'error' | 'info' = 'info') => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, message, type }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const requestConfirm = (opts: Omit<ConfirmState, 'open'>) => {
    setConfirmState({ ...opts, open: true });
  };

  const closeConfirm = () => {
    setConfirmState((prev) => ({ ...prev, open: false, action: null }));
  };

  const clearPrivateState = useCallback(() => {
    lastHashRef.current = {};
    clearDishPhotoCache();
    setUsuariosSistema([]);
    setBienesClientes([]);
    setInventario([]);
    setRegistroComidas([]);
    setConsumosDiarios([]);
    setNomina([]);
    setAsistencias([]);
    setPagosNomina({});
    setPreciosPlatos(DEFAULT_PRICES);
  }, []);

  const handleSessionExpired = useCallback(() => {
    clearPrivateState();
    setCurrentUser(null);
    notify('Tu sesión expiró. Inicia sesión nuevamente.', 'info');
  }, [clearPrivateState, notify]);

  const applyIfChanged = useCallback(
    <T,>(key: string, value: T, setter: (next: T) => void) => {
      const signature = JSON.stringify(value);
      if (lastHashRef.current[key] !== signature) {
        lastHashRef.current[key] = signature;
        setter(value);
      }
    },
    []
  );

  const applyServerPayload = useCallback(
    (data: DataPayload) => {
      if (data.usuarios) {
        applyIfChanged('usuarios', data.usuarios, setUsuariosSistema);
      }
      if (data.clientes) {
        applyIfChanged('clientes', data.clientes, setClientes);
      }
      if (data.bienesClientes) {
        applyIfChanged('bienesClientes', data.bienesClientes, setBienesClientes);
      }
      if (data.inventario) {
        applyIfChanged('inventario', data.inventario, setInventario);
      }
      if (data.preciosPlatos) {
        applyIfChanged('preciosPlatos', data.preciosPlatos, setPreciosPlatos);
      }
      if (data.nomina) {
        applyIfChanged('nomina', data.nomina, setNomina);
      }
      if (data.asistencias) {
        applyIfChanged('asistencias', data.asistencias, setAsistencias);
      }
      if (data.pagosNomina) {
        applyIfChanged('pagosNomina', data.pagosNomina, setPagosNomina);
      }
      if (data.consumosDiarios) {
        applyIfChanged('consumosDiarios', data.consumosDiarios, setConsumosDiarios);
      }
      if (data.registroComidas) {
        const sig = JSON.stringify(data.registroComidas);
        if (lastHashRef.current.registroComidas !== sig) {
          lastHashRef.current.registroComidas = sig;
          setRegistroComidas(
            data.registroComidas.map((item) => ({
              ...item,
              foto_url: getCachedDishPhoto(item.id) || '',
            }))
          );
        }
      }
      if (typeof data.tasaCambio === 'number' && data.tasaCambio > 0) {
        setTasaCambio(data.tasaCambio);
      }
      if (isValidThemeMode(data.themeMode)) {
        setThemeMode(data.themeMode);
      }
    },
    [applyIfChanged]
  );

  // =========================================================================
  // SERVER DATA LOADERS (COOKIE-AUTHENTICATED /api/data)
  // =========================================================================
  const syncData = useCallback(
    async (
      scope: 'full' | 'section',
      section?: ActiveSection,
      opts?: { silent?: boolean; force?: boolean; showAutoIndicator?: boolean }
    ) => {
      if (syncInFlightRef.current && !opts?.force) return;
      syncInFlightRef.current = true;
      if (opts?.showAutoIndicator) setAutoSyncing(true);

      try {
        const params =
          scope === 'section' && section
            ? `?scope=section&section=${encodeURIComponent(section)}`
            : '?scope=full';
        const data = await apiGet<DataPayload>(`/api/data${params}`);
        applyServerPayload(data);
        lastSyncTimestampRef.current = Date.now();
        setLastSyncedAt(getCurrentTimeLabel());
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        if (!opts?.silent) {
          notify(
            err instanceof Error
              ? err.message
              : 'No se pudo sincronizar con el servidor.',
            'error'
          );
        }
      } finally {
        syncInFlightRef.current = false;
        if (opts?.showAutoIndicator) setAutoSyncing(false);
      }
    },
    [applyServerPayload, handleSessionExpired, notify]
  );

  // Check active HttpOnly session on startup
  useEffect(() => {
    let active = true;
    // Remove legacy insecure sessionStorage/localStorage keys if present
    try {
      sessionStorage.removeItem('sh_current_user');
      localStorage.removeItem('sh_tasa_cambio');
    } catch {
      // ignore
    }

    (async () => {
      try {
        const res = await apiGet<{
          user: CurrentUser | null;
          clients: Client[];
          themeMode?: ThemeMode;
        }>('/api/auth');
        if (!active) return;
        setClientes(res.clients || []);
        if (isValidThemeMode(res.themeMode)) {
          setThemeMode(res.themeMode);
        }
        if (res.user) {
          setCurrentUser(res.user);
          setActiveSection(defaultSectionForRole(res.user.role));
        }
      } catch (err) {
        if (!active) return;
        notify(
          err instanceof Error
            ? err.message
            : 'No se pudo conectar con el servidor.',
          'error'
        );
      } finally {
        if (active) setLoadingInitial(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [notify]);

  // Load role-scoped data once authenticated
  useEffect(() => {
    if (!currentUser) return;
    void syncData('full', undefined, { force: true });
  }, [currentUser, syncData]);

  // Automatic 30-second background sync (pauses when tab is hidden)
  useEffect(() => {
    if (!currentUser) return;

    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncData('section', activeSection, {
          silent: true,
          showAutoIndicator: true,
        });
      }
    }, AUTO_SYNC_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - lastSyncTimestampRef.current >= AUTO_SYNC_INTERVAL_MS
      ) {
        void syncData('section', activeSection, {
          silent: true,
          showAutoIndicator: true,
        });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [currentUser, activeSection, syncData]);

  // Apply global effective theme (or local supervisor preview) to <html>
  const effectiveTheme = resolveEffectiveTheme(themeMode);
  const displayTheme: EffectiveTheme = previewTheme || effectiveTheme;

  useEffect(() => {
    document.documentElement.dataset.theme = displayTheme;
  }, [displayTheme]);

  // Clear temporary local preview if supervisor leaves the Theme Studio
  useEffect(() => {
    if (activeSection !== 'secAparienciaSup' && previewTheme !== null) {
      setPreviewTheme(null);
    }
  }, [activeSection, previewTheme]);

  const handleSelectSection = useCallback(
    (section: ActiveSection) => {
      if (!currentUser) return;
      if (!ROLE_ALLOWED_SECTIONS[currentUser.role].includes(section)) {
        notify('No tiene permisos para acceder a esta sección.', 'error');
        return;
      }
      setActiveSection(section);
    },
    [currentUser, notify]
  );

  const handleRefresh = async () => {
    if (!currentUser) return;
    setRefreshing(true);
    await syncData('full', undefined, { force: true });
    setRefreshing(false);
    notify('Datos sincronizados con el servidor.', 'info');
  };

  // Helper to run server-validated mutations
  const runAction = useCallback(
    async <T = { ok: boolean }>(
      action: string,
      payload: Record<string, unknown>
    ): Promise<T | null> => {
      try {
        return await apiPost<T>('/api/actions', { action, payload });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return null;
        }
        notify(
          err instanceof Error ? err.message : 'Error al ejecutar la operación.',
          'error'
        );
        return null;
      }
    },
    [handleSessionExpired, notify]
  );

  const handleSaveThemeMode = async (mode: ThemeMode): Promise<boolean> => {
    const res = await runAction<{ ok: boolean; themeMode: ThemeMode }>(
      'update_theme',
      { themeMode: mode }
    );
    if (!res) return false;
    setThemeMode(res.themeMode);
    setPreviewTheme(null);
    notify(
      mode === 'auto'
        ? 'Modo automático por calendario activado para todo el sistema.'
        : 'Diseño aplicado globalmente para Supervisor, Cocina y Clientes.',
      'success'
    );
    return true;
  };

  // =========================================================================
  // AUTH HANDLERS (SERVER-SIDE VERIFIED + HTTPONLY COOKIE)
  // =========================================================================
  const handleLoginInternal = async (username: string, password: string) => {
    try {
      const res = await apiPost<{ user: CurrentUser }>('/api/auth', {
        action: 'login_internal',
        usuario: username,
        password,
      });
      clearPrivateState();
      setCurrentUser(res.user);
      setActiveSection(defaultSectionForRole(res.user.role));
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Usuario o contraseña incorrectos.',
        'error'
      );
    }
  };

  const handleLoginClient = async (clientName: string, accessKey: string) => {
    try {
      const res = await apiPost<{ user: CurrentUser }>('/api/auth', {
        action: 'login_client',
        cliente: clientName,
        clave: accessKey,
      });
      clearPrivateState();
      setCurrentUser(res.user);
      setActiveSection('secPortalClienteDeuda');
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Clave de acceso incorrecta para este cliente.',
        'error'
      );
    }
  };

  const handleLogout = async () => {
    try {
      await apiPost('/api/auth', { action: 'logout' });
    } catch {
      // ignore logout network error
    }
    setPreviewTheme(null);
    clearPrivateState();
    setCurrentUser(null);
    try {
      const res = await apiGet<{ clients: Client[] }>('/api/auth');
      setClientes(res.clients || []);
    } catch {
      // ignore
    }
  };

  // =========================================================================
  // KITCHEN & MEAL MUTATIONS
  // =========================================================================
  const handleSaveDish = async (payload: {
    fecha_full: string;
    hora: string;
    tipo: string;
    nombre: string;
    cliente: string;
    cantidad: number;
    foto_url: string;
  }): Promise<boolean> => {
    const res = await runAction('save_dish', payload);
    if (!res) return false;
    notify(
      `Plato registrado correctamente para el ${payload.fecha_full}.`,
      'success'
    );
    await syncData('section', 'secComidas', { force: true, silent: true });
    return true;
  };

  const handleDeductSupply = async (
    item: InventoryItem,
    cantidad: number
  ): Promise<boolean> => {
    const res = await runAction('deduct_supply', {
      productId: item.id,
      cantidad,
    });
    if (!res) return false;
    notify(
      `Descontadas ${cantidad} ${item.unidad || 'unidades'} de ${item.producto}.`,
      'success'
    );
    await syncData('section', 'secInsumosCocina', { force: true, silent: true });
    return true;
  };

  // =========================================================================
  // SUPERVISOR MUTATIONS
  // =========================================================================
  const handleCreateUser = async (payload: {
    usuario: string;
    password: string;
    rol: 'cocina' | 'supervisor';
  }): Promise<boolean> => {
    const res = await runAction('create_user', payload);
    if (!res) return false;
    notify('Usuario creado con contraseña cifrada exitosamente.', 'success');
    await syncData('section', 'secUsuariosSup', { force: true, silent: true });
    return true;
  };

  const handleDeleteUser = (id: number, nombre: string) => {
    requestConfirm({
      title: 'Eliminar usuario',
      description: `¿Desea eliminar el acceso del usuario "${nombre}"?`,
      confirmLabel: 'Eliminar',
      variant: 'danger',
      action: async () => {
        const res = await runAction('delete_user', { id });
        if (res) {
          notify('Usuario eliminado.', 'success');
          await syncData('section', 'secUsuariosSup', {
            force: true,
            silent: true,
          });
        }
      },
    });
  };

  const handleSaveClient = async (
    nombre: string,
    clave_portal: string
  ): Promise<boolean> => {
    const res = await runAction('save_client', { nombre, clave_portal });
    if (!res) return false;
    notify('Cliente y clave cifrada de portal guardados exitosamente.', 'success');
    await syncData('section', 'secClientesSup', { force: true, silent: true });
    return true;
  };

  const handleDeleteClient = (id: number, nombre: string) => {
    requestConfirm({
      title: 'Eliminar cliente',
      description: `¿Desea eliminar al cliente "${nombre}"?`,
      confirmLabel: 'Eliminar',
      variant: 'danger',
      action: async () => {
        const res = await runAction('delete_client', { id });
        if (res) {
          notify('Cliente eliminado.', 'success');
          await syncData('section', 'secClientesSup', {
            force: true,
            silent: true,
          });
        }
      },
    });
  };

  const handleSaveAsset = async (payload: {
    cliente: string;
    nombre_bien: string;
    codigo_serial: string;
    cantidad: number;
    estado: string;
    observacion: string;
    fecha_asignacion: string;
  }): Promise<boolean> => {
    const res = await runAction('save_asset', payload);
    if (!res) return false;
    notify('Bien asignado al cliente correctamente.', 'success');
    await syncData('section', 'secBienesSup', { force: true, silent: true });
    return true;
  };

  const handleDeleteAsset = (id: number, nombreBien: string) => {
    requestConfirm({
      title: 'Eliminar bien asignado',
      description: `¿Desea eliminar "${nombreBien}" del listado del cliente?`,
      confirmLabel: 'Eliminar',
      variant: 'danger',
      action: async () => {
        const res = await runAction('delete_asset', { id });
        if (res) {
          notify('Bien eliminado del registro.', 'success');
          await syncData('section', 'secBienesSup', {
            force: true,
            silent: true,
          });
        }
      },
    });
  };

  const handleAddOrUpdateProduct = async (payload: {
    rubro: string;
    producto: string;
    unidad: string;
    stock: number;
    stockMin: number;
  }): Promise<boolean> => {
    const res = await runAction<{
      ok: boolean;
      updated?: boolean;
      nuevoStock?: number;
      unidad?: string;
    }>('upsert_product', payload);
    if (!res) return false;
    if (res.updated) {
      notify(
        `Stock actualizado a ${res.nuevoStock} ${res.unidad || payload.unidad}.`,
        'success'
      );
    } else {
      notify(`Producto "${payload.producto}" guardado.`, 'success');
    }
    await syncData('section', 'secInventarioSup', { force: true, silent: true });
    return true;
  };

  const handleBulkImportExcel = async (
    items: Array<{
      rubro: string;
      nombre: string;
      unidad: string;
      stock: number;
      stock_min: number;
    }>,
    skipped: number
  ) => {
    if (items.length === 0) {
      notify(
        'No se encontraron filas válidas con los rubros fijos en el archivo Excel.',
        'error'
      );
      return;
    }

    const res = await runAction<{ ok: boolean; count: number }>(
      'bulk_import_products',
      { items }
    );
    if (!res) return;
    notify(
      `Se cargaron ${res.count} productos${
        skipped > 0 ? ` (${skipped} filas omitidas)` : ''
      }.`,
      'success'
    );
    await syncData('section', 'secInventarioSup', { force: true, silent: true });
  };

  const handleDeleteProduct = (id: number, nombre: string) => {
    requestConfirm({
      title: 'Eliminar producto del inventario',
      description: `¿Desea eliminar "${nombre}" del inventario?`,
      confirmLabel: 'Eliminar',
      variant: 'danger',
      action: async () => {
        const res = await runAction('delete_product', { id });
        if (res) {
          notify('Producto eliminado.', 'success');
          await syncData('section', 'secInventarioSup', {
            force: true,
            silent: true,
          });
        }
      },
    });
  };

  const handleCreateDishType = async (
    nombre: string,
    precio: number
  ): Promise<boolean> => {
    const res = await runAction('create_dish_type', { nombre, precio });
    if (!res) return false;
    notify(`Tipo de plato "${nombre}" guardado.`, 'success');
    await syncData('section', 'secPreciosPlatos', { force: true, silent: true });
    return true;
  };

  const handleUpdatePrice = async (
    nombre: string,
    precio: number
  ): Promise<boolean> => {
    const res = await runAction('update_price', { nombre, precio });
    if (!res) return false;
    setPreciosPlatos((prev) => ({ ...prev, [nombre]: precio }));
    notify(`Precio de "${nombre}" actualizado.`, 'success');
    return true;
  };

  const handleDeleteDishType = (nombre: string) => {
    requestConfirm({
      title: 'Eliminar categoría de plato',
      description: `¿Desea eliminar la categoría "${nombre}" del catálogo de precios?`,
      confirmLabel: 'Eliminar',
      variant: 'danger',
      action: async () => {
        const res = await runAction('delete_dish_type', { nombre });
        if (res) {
          notify(`Categoría "${nombre}" eliminada.`, 'success');
          await syncData('section', 'secPreciosPlatos', {
            force: true,
            silent: true,
          });
        }
      },
    });
  };

  const handleTogglePagoComida = async (dish: ServedDish) => {
    const res = await runAction<{ ok: boolean; pagado: boolean }>(
      'toggle_pago_comida',
      { id: dish.id }
    );
    if (res) {
      await syncData('section', 'secReportesCocina', {
        force: true,
        silent: true,
      });
      notify(
        `Registro marcado como ${res.pagado ? 'Pagado' : 'Pendiente'}.`,
        'success'
      );
    }
  };

  const handleUpdateComida = async (
    id: number,
    payload: {
      fecha_full: string;
      tipo: string;
      nombre: string;
      cliente: string;
      cantidad: number;
    }
  ): Promise<boolean> => {
    const res = await runAction('update_comida', { id, ...payload });
    if (!res) return false;
    notify('Registro de plato actualizado correctamente.', 'success');
    await syncData('section', 'secReportesCocina', { force: true, silent: true });
    return true;
  };

  const handleDeleteComida = (dish: ServedDish) => {
    requestConfirm({
      title: 'Eliminar registro de plato',
      description: `¿Desea eliminar el registro "${dish.nombre}" (${dish.cantidad} raciones) de ${dish.cliente}?`,
      confirmLabel: 'Eliminar',
      variant: 'danger',
      action: async () => {
        const res = await runAction('delete_comida', { id: dish.id });
        if (res) {
          notify('Registro eliminado.', 'success');
          await syncData('section', 'secReportesCocina', {
            force: true,
            silent: true,
          });
        }
      },
    });
  };

  const handleUpdateGasto = async (
    gastoAntiguo: DailyConsumption,
    nuevoRubro: string,
    nuevoProdObj: InventoryItem,
    nuevaCant: number
  ): Promise<boolean> => {
    const res = await runAction('update_gasto', {
      gastoId: gastoAntiguo.id,
      nuevoRubro,
      nuevoProdId: nuevoProdObj.id,
      nuevaCant,
    });
    if (!res) return false;
    notify(
      'Gasto de insumo actualizado y stock recalculado en el servidor.',
      'success'
    );
    await syncData('section', 'secReportesCocina', { force: true, silent: true });
    return true;
  };

  const handleDeleteGasto = (gasto: DailyConsumption) => {
    requestConfirm({
      title: 'Eliminar gasto de insumo',
      description: `¿Desea eliminar el gasto de ${gasto.cantidad} ${
        gasto.unidad || 'Unid'
      } de "${gasto.producto}"? La cantidad será devuelta al inventario actual.`,
      confirmLabel: 'Eliminar y Devolver',
      variant: 'danger',
      action: async () => {
        const res = await runAction('delete_gasto', { gastoId: gasto.id });
        if (res) {
          notify('Gasto eliminado y stock restaurado.', 'success');
          await syncData('section', 'secReportesCocina', {
            force: true,
            silent: true,
          });
        }
      },
    });
  };

  // =========================================================================
  // PAYROLL & ATTENDANCE MUTATIONS (SERVER-VERIFIED)
  // =========================================================================
  const handleUpdateTasa = async (newTasa: number) => {
    const res = await runAction<{ ok: boolean; tasa: number }>('update_tasa', {
      tasa: newTasa,
    });
    if (res) {
      setTasaCambio(res.tasa);
      notify(
        `Tasa de cambio guardada en el servidor: ${res.tasa.toFixed(2)} Bs/$.`,
        'success'
      );
    }
  };

  const handleSaveEmployee = async (
    payload: Omit<Employee, 'id'>,
    editId: number | null
  ): Promise<boolean> => {
    const res = await runAction('save_employee', { ...payload, editId });
    if (!res) return false;
    notify(
      editId ? 'Empleado actualizado.' : 'Empleado registrado correctamente.',
      'success'
    );
    await syncData('section', 'secNominaSup', { force: true, silent: true });
    return true;
  };

  const handleDeleteEmployee = (emp: Employee) => {
    requestConfirm({
      title: 'Eliminar trabajador',
      description: `¿Desea eliminar a "${emp.nombre}" (${emp.cedula}) de la nómina?`,
      confirmLabel: 'Eliminar',
      variant: 'danger',
      action: async () => {
        const res = await runAction('delete_employee', { id: emp.id });
        if (res) {
          notify('Trabajador eliminado.', 'success');
          await syncData('section', 'secNominaSup', {
            force: true,
            silent: true,
          });
        }
      },
    });
  };

  const handleToggleAttendance = async (fecha: string, cedula: string) => {
    const res = await runAction('toggle_attendance', { fecha, cedula });
    if (res) {
      await syncData(
        'section',
        currentUser?.role === 'cocina' ? 'secNominaCocina' : 'secNominaSup',
        { force: true, silent: true }
      );
    }
  };

  const handlePayPeriod = (payload: {
    clavePago: string;
    cedula: string;
    mes: string;
    quincena: string;
    diasPagados: number;
    montoUSD: number;
    montoBS: number;
    nombreEmpleado: string;
  }) => {
    if (payload.diasPagados <= 0) {
      notify(
        'Este trabajador tiene 0 días trabajados en este periodo.',
        'error'
      );
      return;
    }

    const etiquetaQuincena =
      payload.quincena === 'Q1'
        ? '1ra Quincena (01 al 15)'
        : payload.quincena === 'Q2'
        ? '2da Quincena (16 al 31)'
        : 'Corte Semanal / Acumulado del Mes';

    requestConfirm({
      title: `Confirmar pago a ${payload.nombreEmpleado}`,
      description: `Corte: ${etiquetaQuincena} (${payload.mes})\nDías pendientes a pagar: ${
        payload.diasPagados
      }\nMonto estimado: ${formatUSD(payload.montoUSD)} / ${formatBs(
        payload.montoBS
      )}\nTasa activa: ${tasaCambio.toFixed(
        2
      )} Bs/$\n\nEste pago se guardará en el Control de Pagos y el contador de días pendientes volverá a 0.`,
      confirmLabel: 'Confirmar y Reiniciar a 0',
      variant: 'primary',
      action: async () => {
        // Only send identifiers; server recalculates pending days, USD, and Bs from DB truth
        const res = await runAction('pay_period', {
          cedula: payload.cedula,
          mes: payload.mes,
          quincena: payload.quincena,
        });
        if (res) {
          notify(
            'Pago guardado en el control y contador reiniciado a 0.',
            'success'
          );
          await syncData('section', 'secNominaSup', {
            force: true,
            silent: true,
          });
        }
      },
    });
  };

  const handleRevertPayment = (clavePago: string) => {
    requestConfirm({
      title: 'Anular registro de pago',
      description:
        '¿Desea anular este registro de pago para volver a calcular los días pendientes?',
      confirmLabel: 'Anular Pago',
      variant: 'danger',
      action: async () => {
        const res = await runAction('revert_payment', { clavePago });
        if (res) {
          notify('Registro de pago anulado.', 'info');
          await syncData('section', 'secNominaSup', {
            force: true,
            silent: true,
          });
        }
      },
    });
  };

  // =========================================================================
  // RENDER (ROLE-GUARDED VIEWS)
  // =========================================================================
  return (
    <>
      <ThemeAtmosphere theme={displayTheme} />
      {!currentUser ? (
        <LoginView
          clients={clientes}
          loadingData={loadingInitial}
          activeTheme={displayTheme}
          onLoginInternal={handleLoginInternal}
          onLoginClient={handleLoginClient}
        />
      ) : (
        <AppShell
          currentUser={currentUser}
          activeSection={activeSection}
          onSelectSection={handleSelectSection}
          onLogout={handleLogout}
          onRefresh={handleRefresh}
          refreshing={refreshing}
          autoSyncing={autoSyncing}
          lastSyncedAt={lastSyncedAt}
          activeTheme={displayTheme}
        >
          {/* Kitchen Sections */}
          {currentUser.role === 'cocina' && activeSection === 'secComidas' && (
            <ComidasSection
              clients={clientes}
              preciosPlatos={preciosPlatos}
              registroComidas={registroComidas}
              onSaveDish={handleSaveDish}
              onPreviewPhoto={setPreviewImageUrl}
              onNotify={notify}
            />
          )}

          {currentUser.role === 'cocina' &&
            activeSection === 'secInsumosCocina' && (
              <InsumosSection
                inventario={inventario}
                consumosDiarios={consumosDiarios}
                onDeductSupply={handleDeductSupply}
                onNotify={notify}
              />
            )}

          {currentUser.role === 'cocina' &&
            activeSection === 'secDiarioCocina' && (
              <DiarioVisualSection
                registroComidas={registroComidas}
                onPreviewPhoto={setPreviewImageUrl}
                onNotify={notify}
              />
            )}

          {currentUser.role === 'cocina' &&
            activeSection === 'secNominaCocina' && (
              <AsistenciaCocinaSection
                nomina={nomina}
                asistencias={asistencias}
                onToggleAttendance={handleToggleAttendance}
              />
            )}

          {/* Supervisor Sections */}
          {currentUser.role === 'supervisor' &&
            activeSection === 'secDashboardSup' && (
              <DashboardSection
                registroComidas={registroComidas}
                inventario={inventario}
                preciosPlatos={preciosPlatos}
                clientes={clientes}
                nomina={nomina}
                asistencias={asistencias}
                consumosDiarios={consumosDiarios}
                tasaCambio={tasaCambio}
                onNavigate={handleSelectSection}
                onPreviewPhoto={setPreviewImageUrl}
              />
            )}

          {currentUser.role === 'supervisor' &&
            activeSection === 'secUsuariosSup' && (
              <UsuariosSection
                usuarios={usuariosSistema}
                onCreateUser={handleCreateUser}
                onDeleteUser={handleDeleteUser}
              />
            )}

          {currentUser.role === 'supervisor' &&
            activeSection === 'secClientesSup' && (
              <ClientesSection
                clients={clientes}
                onSaveClient={handleSaveClient}
                onDeleteClient={handleDeleteClient}
              />
            )}

          {currentUser.role === 'supervisor' &&
            activeSection === 'secBienesSup' && (
              <BienesSection
                clients={clientes}
                bienesClientes={bienesClientes}
                onSaveAsset={handleSaveAsset}
                onDeleteAsset={handleDeleteAsset}
              />
            )}

          {currentUser.role === 'supervisor' &&
            activeSection === 'secInventarioSup' && (
              <InventarioSection
                inventario={inventario}
                onAddOrUpdateProduct={handleAddOrUpdateProduct}
                onBulkImportExcel={handleBulkImportExcel}
                onDeleteProduct={handleDeleteProduct}
                onNotify={notify}
              />
            )}

          {currentUser.role === 'supervisor' &&
            activeSection === 'secPreciosPlatos' && (
              <PreciosSection
                preciosPlatos={preciosPlatos}
                onCreateDishType={handleCreateDishType}
                onUpdatePrice={handleUpdatePrice}
                onDeleteDishType={handleDeleteDishType}
              />
            )}

          {currentUser.role === 'supervisor' &&
            activeSection === 'secReportesCocina' && (
              <ReportesCocinaSection
                clients={clientes}
                preciosPlatos={preciosPlatos}
                registroComidas={registroComidas}
                consumosDiarios={consumosDiarios}
                inventario={inventario}
                onTogglePagoComida={handleTogglePagoComida}
                onUpdateComida={handleUpdateComida}
                onDeleteComida={handleDeleteComida}
                onUpdateGasto={handleUpdateGasto}
                onDeleteGasto={handleDeleteGasto}
                onPreviewPhoto={setPreviewImageUrl}
                onNotify={notify}
              />
            )}

          {currentUser.role === 'supervisor' &&
            activeSection === 'secPdfReportes' && (
              <PdfReportesSection
                clients={clientes}
                preciosPlatos={preciosPlatos}
                registroComidas={registroComidas}
                consumosDiarios={consumosDiarios}
                onNotify={notify}
              />
            )}

          {currentUser.role === 'supervisor' &&
            activeSection === 'secNominaSup' && (
              <NominaSection
                tasaCambio={tasaCambio}
                onUpdateTasa={handleUpdateTasa}
                nomina={nomina}
                asistencias={asistencias}
                pagosNomina={pagosNomina}
                onSaveEmployee={handleSaveEmployee}
                onDeleteEmployee={handleDeleteEmployee}
                onToggleAttendance={handleToggleAttendance}
                onPayPeriod={handlePayPeriod}
                onRevertPayment={handleRevertPayment}
                onNotify={notify}
              />
            )}

          {currentUser.role === 'supervisor' &&
            activeSection === 'secAparienciaSup' && (
              <AparienciaSection
                themeMode={themeMode}
                previewTheme={previewTheme}
                onSetPreviewTheme={setPreviewTheme}
                onSaveThemeMode={handleSaveThemeMode}
              />
            )}

          {/* Client Portal Sections */}
          {currentUser.role === 'cliente' &&
            activeSection === 'secPortalClienteDeuda' && (
              <PortalDeudaSection
                clienteNombre={currentUser.nombre}
                registroComidas={registroComidas}
                preciosPlatos={preciosPlatos}
                onPreviewPhoto={setPreviewImageUrl}
                onNotify={notify}
              />
            )}

          {currentUser.role === 'cliente' &&
            activeSection === 'secPortalClienteBienes' && (
              <PortalBienesSection
                clienteNombre={currentUser.nombre}
                bienesClientes={bienesClientes}
              />
            )}
        </AppShell>
      )}

      <ImageModal
        imageUrl={previewImageUrl}
        onClose={() => setPreviewImageUrl(null)}
      />

      <ConfirmModal
        open={confirmState.open}
        title={confirmState.title}
        description={confirmState.description}
        confirmLabel={confirmState.confirmLabel}
        variant={confirmState.variant}
        onCancel={closeConfirm}
        onConfirm={async () => {
          const fn = confirmState.action;
          closeConfirm();
          if (fn) await fn();
        }}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) =>
          setToasts((prev) => prev.filter((t) => t.id !== id))
        }
      />
    </>
  );
}
