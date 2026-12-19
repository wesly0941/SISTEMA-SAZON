import React, { useState } from 'react';
import {
  Palette,
  CalendarClock,
  CheckCircle2,
  Eye,
  Sparkles,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import {
  EffectiveTheme,
  THEME_DEFINITIONS,
  THEME_LIST,
  ThemeMode,
  getAutoThemeForDate,
  resolveEffectiveTheme,
} from '../../lib/themes';

interface AparienciaSectionProps {
  themeMode: ThemeMode;
  previewTheme: EffectiveTheme | null;
  onSetPreviewTheme: (theme: EffectiveTheme | null) => void;
  onSaveThemeMode: (mode: ThemeMode) => Promise<boolean>;
}

export const AparienciaSection: React.FC<AparienciaSectionProps> = ({
  themeMode,
  previewTheme,
  onSetPreviewTheme,
  onSaveThemeMode,
}) => {
  const [savingMode, setSavingMode] = useState<ThemeMode | null>(null);

  const autoTodayTheme = getAutoThemeForDate();
  const autoTodayDef = THEME_DEFINITIONS[autoTodayTheme];
  const activeGlobalEffective = resolveEffectiveTheme(themeMode);
  const activeGlobalDef = THEME_DEFINITIONS[activeGlobalEffective];

  const handleApply = async (mode: ThemeMode) => {
    setSavingMode(mode);
    const ok = await onSaveThemeMode(mode);
    setSavingMode(null);
    if (ok) {
      onSetPreviewTheme(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5">
          <Palette className="h-6 w-6 text-[#8B1E3F]" />
          <span>Apariencia y Temas del Sistema</span>
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Personalice el diseño visual global para <strong>Supervisor, Cocina, Portal de Clientes y Pantalla de Acceso</strong>. Los cambios se sincronizan automáticamente en todos los equipos.
        </p>
      </div>

      {/* Preview Mode Alert Bar */}
      {previewTheme && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm">
            <Eye className="h-4 w-4 text-amber-700 shrink-0" />
            <span className="font-medium text-slate-900">
              Vista previa local activa:{' '}
              <strong>
                {THEME_DEFINITIONS[previewTheme].emoji}{' '}
                {THEME_DEFINITIONS[previewTheme].name}
              </strong>{' '}
              (aún no publicado para los demás usuarios).
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSetPreviewTheme(null)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Salir de vista previa</span>
            </button>
            <button
              type="button"
              disabled={savingMode !== null}
              onClick={() => handleApply(previewTheme)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#8B1E3F] px-3.5 text-xs font-semibold text-white hover:bg-[#68132D] disabled:opacity-60"
            >
              {savingMode === previewTheme ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              <span>Publicar para todos</span>
            </button>
          </div>
        </div>
      )}

      {/* Automatic Calendar Mode Hero Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#8B1E3F]">
              <CalendarClock className="h-4 w-4" />
              <span>MODO AUTOMÁTICO POR FECHA</span>
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Cambio Automático según Festividades
            </h2>
            <p className="text-sm text-slate-600 max-w-2xl">
              El sistema activa automáticamente el diseño festivo en fechas especiales y regresa al <strong>Clásico Corporativo</strong> el resto del año. Hoy corresponde:{' '}
              <span className="font-semibold text-slate-900">
                {autoTodayDef.emoji} {autoTodayDef.name}
              </span>
              .
            </p>
          </div>

          <button
            type="button"
            disabled={savingMode !== null || themeMode === 'auto'}
            onClick={() => handleApply('auto')}
            className={`inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap ${
              themeMode === 'auto'
                ? 'border border-emerald-200 bg-emerald-50 text-emerald-700 cursor-default'
                : 'bg-[#8B1E3F] text-white hover:bg-[#68132D] disabled:opacity-60'
            }`}
          >
            {savingMode === 'auto' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : themeMode === 'auto' ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            <span>
              {themeMode === 'auto'
                ? 'Automático Activo'
                : 'Activar Modo Automático'}
            </span>
          </button>
        </div>

        {/* Automatic Holiday Schedule Pills */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-slate-100">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <p className="text-xs font-bold text-slate-900">💝 San Valentín</p>
            <p className="font-mono text-[11px] text-slate-500 mt-0.5">
              7 feb – 16 feb
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <p className="text-xs font-bold text-slate-900">🎃 Halloween</p>
            <p className="font-mono text-[11px] text-slate-500 mt-0.5">
              20 oct – 2 nov
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <p className="text-xs font-bold text-slate-900">🎄 Navidad</p>
            <p className="font-mono text-[11px] text-slate-500 mt-0.5">
              1 dic – 6 ene
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <p className="text-xs font-bold text-slate-900">✨ Clásico Normal</p>
            <p className="font-mono text-[11px] text-slate-500 mt-0.5">
              Resto del año
            </p>
          </div>
        </div>

        <p className="mt-4 text-xs text-slate-500">
          Estado publicado actual:{' '}
          <strong className="text-slate-800">
            {themeMode === 'auto'
              ? `Automático (${activeGlobalDef.emoji} ${activeGlobalDef.name})`
              : `Fijado manualmente (${activeGlobalDef.emoji} ${activeGlobalDef.name})`}
          </strong>
        </p>
      </div>

      {/* Theme Gallery Grid */}
      <div>
        <h2 className="font-display text-base font-bold text-slate-900 mb-3">
          Elegir un Diseño Manualmente (Aplica a Todos los Roles y Clientes)
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {THEME_LIST.map((theme) => {
            const isManualSelected = themeMode === theme.id;
            const isCurrentlyActive = activeGlobalEffective === theme.id;
            const isPreviewing = previewTheme === theme.id;
            const isBusy = savingMode === theme.id;

            return (
              <div
                key={theme.id}
                className={`rounded-2xl border bg-white overflow-hidden flex flex-col justify-between transition-all ${
                  isManualSelected
                    ? 'border-[#8B1E3F] ring-2 ring-[#8B1E3F]/20'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div>
                  {/* Isolated Visual Mockup Preview (inline colors stay true in every theme) */}
                  <div
                    className="p-4 border-b border-slate-200"
                    style={{ backgroundColor: theme.swatches.bg }}
                  >
                    <div
                      className="rounded-xl p-3 shadow-xs space-y-2.5"
                      style={{
                        backgroundColor: theme.swatches.surface,
                        border: `1px solid ${
                          theme.isDark
                            ? 'rgba(255,255,255,0.12)'
                            : 'rgba(15,23,42,0.08)'
                        }`,
                      }}
                    >
                      {/* Mini top bar */}
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="h-3 w-3 rounded-full"
                            style={{ backgroundColor: theme.swatches.primary }}
                          />
                          <span
                            className="h-2 w-16 rounded-full"
                            style={{
                              backgroundColor: theme.isDark
                                ? 'rgba(255,255,255,0.35)'
                                : 'rgba(15,23,42,0.2)',
                            }}
                          />
                        </div>
                        <span
                          className="rounded-md px-2 py-0.5 text-[10px] font-bold"
                          style={{
                            backgroundColor: theme.swatches.primary,
                            color: '#FFFFFF',
                          }}
                        >
                          {theme.emoji} {theme.shortLabel}
                        </span>
                      </div>

                      {/* Mini hero bar */}
                      <div
                        className="h-8 rounded-lg px-2.5 flex items-center justify-between"
                        style={{
                          background: `linear-gradient(135deg, ${theme.swatches.primary}, ${theme.swatches.accent})`,
                        }}
                      >
                        <span className="h-1.5 w-20 rounded-full bg-white/80" />
                        <span className="h-3.5 w-10 rounded bg-white/25" />
                      </div>

                      {/* Mini KPI bars */}
                      <div className="grid grid-cols-3 gap-1.5">
                        {[0, 1, 2].map((bar) => (
                          <div
                            key={bar}
                            className="h-5 rounded-md"
                            style={{
                              backgroundColor: theme.isDark
                                ? 'rgba(255,255,255,0.07)'
                                : 'rgba(15,23,42,0.05)',
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Card Info */}
                  <div className="p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        {theme.emoji} {theme.name}
                      </h3>
                      {isManualSelected ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 shrink-0">
                          Fijado
                        </span>
                      ) : isCurrentlyActive && themeMode === 'auto' ? (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 shrink-0">
                          Auto hoy
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      {theme.description}
                    </p>
                    {theme.autoRange && (
                      <p className="font-mono text-[11px] text-slate-400">
                        Calendario automático: {theme.autoRange}
                      </p>
                    )}
                  </div>
                </div>

                {/* Card Actions */}
                <div className="px-4 pb-4 pt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onSetPreviewTheme(isPreviewing ? null : theme.id)
                    }
                    className={`flex-1 min-h-9 inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                      isPreviewing
                        ? 'border-amber-200 bg-amber-50 text-amber-700'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>{isPreviewing ? 'Probando...' : 'Probar'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingMode !== null || isManualSelected}
                    onClick={() => handleApply(theme.id)}
                    className="flex-1 min-h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#8B1E3F] px-3 text-xs font-semibold text-white hover:bg-[#68132D] transition-colors disabled:opacity-50"
                  >
                    {isBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    <span>{isManualSelected ? 'Aplicado' : 'Aplicar'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
