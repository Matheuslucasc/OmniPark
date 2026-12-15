import { useState, useEffect, useRef, useMemo, lazy, Suspense } from 'react';
import { supabase } from '@/lib/supabase';
import { useParking } from '@/hooks/useParking';
import { Sidebar } from '@/components/parking/Sidebar';
import { StatCard } from '@/components/parking/StatCard';
import { PlateDisplay } from '@/components/parking/PlateDisplay';
import { VehicleCard } from '@/components/parking/VehicleCard';
import { EntryDialog } from '@/components/parking/EntryDialog';
import { ExitDialog } from '@/components/parking/ExitDialog';
import { PlateInput } from '@/components/parking/PlateInput';
import { Button } from '@/components/ui/button';
import { formatCurrency, formatPlate, formatTime, isValidPlate, formatTicket } from '@/lib/parking-utils';
import { printEntryTicket, printEntryTickets } from '@/lib/print';
import { PendingPrintQueue } from '@/components/parking/PendingPrintQueue';
import { importarComRecarga } from '@/lib/nova-versao';
import { useToast } from '@/hooks/use-toast';
import { dbLogCorrection } from '@/lib/db';
import { Car, DollarSign, LogIn, LogOut, ParkingCircle, Menu, Clock, Camera, X, Ticket } from 'lucide-react';
import { Vehicle, ParkingSettings, StayFields } from '@/types/parking';

// Telas secundárias carregadas sob demanda (code-splitting) — só baixam
// quando o operador abre a aba, deixando o dashboard inicial mais leve.
const HistoryTable = lazy(() =>
  importarComRecarga(() => import('@/components/parking/HistoryTable')).then(m => ({ default: m.HistoryTable })));
const SettingsPanel = lazy(() =>
  importarComRecarga(() => import('@/components/parking/SettingsPanel')).then(m => ({ default: m.SettingsPanel })));
const ReportsPanel = lazy(() =>
  importarComRecarga(() => import('@/components/parking/ReportsPanel')).then(m => ({ default: m.ReportsPanel })));
const CameraPanel = lazy(() =>
  importarComRecarga(() => import('@/components/parking/CameraPanel')).then(m => ({ default: m.CameraPanel })));
const PriceModulesPanel = lazy(() =>
  importarComRecarga(() => import('@/components/parking/PriceModulesPanel')).then(m => ({ default: m.PriceModulesPanel })));
const StaysPanel = lazy(() =>
  importarComRecarga(() => import('@/components/parking/StaysPanel')).then(m => ({ default: m.StaysPanel })));

interface PlateRead {
  plate: string;
  imageUrl?: string;
  at: Date;
}

// Fila de tickets de entradas feitas em outros aparelhos (por aparelho)
const PENDING_PRINTS_KEY = 'parking_pending_prints';

const pageTitles: Record<string, string> = {
  dashboard: 'Dashboard',
  entry:     'Registrar Entrada',
  exit:      'Registrar Saída',
  reports:   'Relatórios',
  history:   'Histórico',
  pernoites: 'Pernoites e Diárias',
  tarifas:   'Tarifas Especiais',
  cameras:   'Câmeras',
  settings:  'Configurações',
};

const Index = () => {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [entryOpen, setEntryOpen] = useState(false);
  // true quando a entrada foi disparada pelo Enter no dashboard (registra direto)
  const [entryAutoConfirm, setEntryAutoConfirm] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle | null>(null);
  const [lastReadPlate, setLastReadPlate] = useState('');
  const [plateImageUrl, setPlateImageUrl] = useState<string | undefined>();
  const [recentPlates, setRecentPlates] = useState<PlateRead[]>([]);
  // Texto original do OCR (antes de qualquer correção) e câmera de origem —
  // usados para registrar a correção quando a entrada é confirmada.
  const [ocrPlate, setOcrPlate] = useState('');
  const [readCameraId, setReadCameraId] = useState<number | null>(null);

  const pushPlateRead = (plate: string, imageUrl?: string) => {
    const normalized = plate.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (normalized.length < 6) return;
    setRecentPlates(prev => {
      // não duplica se a placa mais recente for a mesma
      if (prev[0]?.plate === normalized) return prev;
      return [{ plate: normalized, imageUrl, at: new Date() }, ...prev].slice(0, 2);
    });
  };

  // Limpa a leitura atual (mantém o histórico de "Últimas placas lidas").
  const limparLeitura = () => {
    setLastReadPlate('');
    setPlateImageUrl(undefined);
    setOcrPlate('');
    setReadCameraId(null);
  };

  // Registra a entrada e, se veio da câmera, grava a correção (OCR x confirmado).
  const registerEntryWithLog = async (plate: string, vehicleName?: string, stay?: StayFields, entryTime?: string) => {
    const vehicle = await registerEntry(plate, vehicleName, stay, entryTime);
    if (ocrPlate) {
      dbLogCorrection(ocrPlate, vehicle.plate, plateImageUrl, readCameraId)
        .catch(e => console.error('[OmniPark] Falha ao registrar correção:', e));
      setOcrPlate('');
    }
    // A leitura do dashboard foi "consumida": limpa o campo para o próximo carro
    // (evita um Enter a mais tentar registrar a mesma placa de novo).
    if (vehicle.plate === lastReadPlate.toUpperCase().replace(/[^A-Z0-9]/g, '')) limparLeitura();
    return vehicle;
  };

  // ── Supabase Realtime — recebe placas do Python em tempo real ────────────
  useEffect(() => {
    if (!supabase) return;
    const client = supabase; // captura para o closure de cleanup (TS narrowing)

    const channel = client
      .channel('plate_reads_live')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'plate_reads' },
        (payload) => {
          const row = payload.new as { plate: string; image_url?: string; camera_id?: number };
          if (!row.plate) return;
          setLastReadPlate(row.plate);
          setOcrPlate(row.plate);               // guarda o original do OCR
          setReadCameraId(row.camera_id ?? null);
          setPlateImageUrl(row.image_url ?? undefined);
          pushPlateRead(row.plate, row.image_url ?? undefined);
        }
      )
      .subscribe();

    return () => { client.removeChannel(channel); };
  }, []);

  // ── Entrada feita em OUTRO aparelho (ex: celular no pátio) ─────────────────
  // Este aparelho imprime o ticket automaticamente (estação de impressão) ou
  // coloca a entrada numa fila de avisos amarelos que se acumulam até serem
  // impressos/dispensados. A fila fica salva neste aparelho (sobrevive a F5).
  const { toast } = useToast();
  const settingsRef = useRef<ParkingSettings | null>(null);
  const [pendingPrints, setPendingPrints] = useState<Vehicle[]>(() => {
    // Aceita só itens válidos: um dado corrompido no aparelho não pode derrubar a tela
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(PENDING_PRINTS_KEY) ?? '[]');
      return Array.isArray(raw)
        ? raw.filter((v): v is Vehicle => !!v && typeof v === 'object' && typeof v.id === 'string' && typeof v.plate === 'string')
        : [];
    } catch { return []; }
  });
  useEffect(() => {
    try { localStorage.setItem(PENDING_PRINTS_KEY, JSON.stringify(pendingPrints)); } catch { /* sem storage */ }
  }, [pendingPrints]);

  const handleRemoteEntry = (v: Vehicle) => {
    const s = settingsRef.current;
    if (!s) return;
    if (s.print.autoPrintRemoteEntries) {
      printEntryTicket(v, s);
      const label = `${v.dailyTicket != null ? `Nº ${formatTicket(v.dailyTicket)} · ` : ''}${formatPlate(v.plate)}`;
      toast({ title: 'Ticket impresso (entrada de outro aparelho)', description: label });
      return;
    }
    setPendingPrints(prev => (prev.some(p => p.id === v.id) ? prev : [v, ...prev]));
  };

  const {
    vehicles,
    parkedVehicles,
    settings,
    stats,
    isLoading,
    registerEntry,
    registerExit,
    findVehicleByPlate,
    getHistory,
    updateSettings,
    updatePricing,
    deleteVehicle,
    updateStay,
  } = useParking({ onRemoteEntry: handleRemoteEntry });
  settingsRef.current = settings;

  // Fila visível: só veículos que ainda estão no pátio, com os dados atuais
  // (se alguém já deu saída ou excluiu, o aviso some sozinho).
  const visiblePendingPrints = useMemo(() => {
    if (isLoading) return [];
    const byId = new Map(parkedVehicles.map(v => [v.id, v]));
    return pendingPrints.map(p => byId.get(p.id)).filter((v): v is Vehicle => !!v);
  }, [pendingPrints, parkedVehicles, isLoading]);

  useEffect(() => {
    if (isLoading) return;
    const ids = new Set(parkedVehicles.map(v => v.id));
    setPendingPrints(prev => (prev.every(p => ids.has(p.id)) ? prev : prev.filter(p => ids.has(p.id))));
  }, [parkedVehicles, isLoading]);

  const removePending = (id: string) => setPendingPrints(prev => prev.filter(p => p.id !== id));

  const handleVehicleExit = (vehicle: Vehicle) => {
    setSelectedVehicle(vehicle);
    setExitOpen(true);
  };

  const renderContent = () => {
    switch (activeTab) {

      case 'dashboard':
        return (
          <div className="space-y-5">
            {/* Aviso de modo evento (valor fixo) */}
            {settings.pricing.chargeMode === 'fixed' && (
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="w-full flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border-2 border-primary/30 bg-primary/5 text-left text-sm hover:border-primary/60 transition-colors"
              >
                <span className="flex items-center gap-2 font-medium">
                  <Ticket className="w-4 h-4 text-primary shrink-0" />
                  Modo evento: valor fixo por veículo
                </span>
                <span className="font-bold text-primary">{formatCurrency(settings.pricing.fixedPrice)}</span>
              </button>
            )}

            {/* Stats grid */}
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
              <StatCard
                title="Estacionados"
                value={stats.occupiedSpots}
                subtitle={stats.parkedStays > 0
                  ? `de ${settings.totalSpots} vagas · ${stats.parkedStays} pernoite/diária`
                  : `de ${settings.totalSpots} vagas`}
                icon={Car}
                variant="primary"
              />
              <StatCard
                title="Disponíveis"
                value={stats.availableSpots}
                icon={ParkingCircle}
                variant="success"
              />
              <StatCard
                title="Faturamento Hoje"
                value={formatCurrency(stats.todayRevenue)}
                subtitle={`${stats.todayExits} ${stats.todayExits === 1 ? 'saída' : 'saídas'} hoje`}
                icon={DollarSign}
                hideable
              />
              <StatCard
                title="Entradas Hoje"
                value={stats.todayEntries}
                subtitle={`${stats.todayEntries - stats.todayEntriesParked} saíram · ${stats.todayEntriesParked} no pátio`}
                icon={Car}
              />
            </div>

            {/* Quick Actions */}
            <div className="flex gap-3">
              <Button size="lg" onClick={() => setEntryOpen(true)} className="flex-1">
                <LogIn className="w-5 h-5 mr-2" />
                <span className="hidden sm:inline">Registrar </span>Entrada
              </Button>
              <Button size="lg" variant="outline" onClick={() => setExitOpen(true)} className="flex-1">
                <LogOut className="w-5 h-5 mr-2" />
                <span className="hidden sm:inline">Registrar </span>Saída
              </Button>
            </div>

            {/* Camera read area */}
            <div className={`p-4 sm:p-6 bg-card rounded-xl border-2 space-y-4 transition-colors ${
              lastReadPlate ? 'border-primary/60 bg-primary/5' : 'border-border'
            }`}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium text-muted-foreground">Leitura de Placa (Câmera)</h3>
                {lastReadPlate && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full font-medium animate-pulse">
                      Nova leitura
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-muted-foreground"
                      onClick={limparLeitura}
                    >
                      <X className="w-4 h-4 mr-1" />
                      Limpar
                    </Button>
                  </div>
                )}
              </div>

              <div className="max-w-md mx-auto flex flex-col items-center gap-4">
                {/* Foto pequena da placa lida (some ao limpar) */}
                {plateImageUrl && (
                  <img
                    src={plateImageUrl}
                    alt="Foto da placa lida"
                    className="max-h-28 w-auto rounded-lg border-2 border-primary/30 shadow-sm object-contain"
                  />
                )}

                <PlateDisplay
                  plate={lastReadPlate || '---'}
                  size="xl"
                  variant={lastReadPlate ? 'highlight' : 'default'}
                />

                {/* Entrada manual / correção — sempre na mesma posição */}
                <div className="w-full">
                  <label className="text-xs text-muted-foreground block mb-1 text-center">
                    {lastReadPlate ? 'Confira e corrija se necessário:' : 'Ou digite a placa manualmente:'}
                  </label>
                  <PlateInput
                    value={lastReadPlate}
                    onChange={(val) => {
                      setLastReadPlate(val);
                      pushPlateRead(val, plateImageUrl);
                    }}
                    placeholder="Digite a placa…"
                    onSubmit={() => {
                      if (!isValidPlate(lastReadPlate)) return;
                      setEntryAutoConfirm(true);
                      setEntryOpen(true);
                    }}
                    enterHint={isValidPlate(lastReadPlate) ? 'Pressione Enter para registrar a entrada' : undefined}
                  />
                </div>

                {lastReadPlate ? (
                  <Button
                    size="lg"
                    className="w-full text-base font-bold shadow-md"
                    onClick={() => setEntryOpen(true)}
                  >
                    <LogIn className="w-5 h-5 mr-2" />
                    Dar Entrada — {lastReadPlate}
                  </Button>
                ) : (
                  <p className="text-xs text-muted-foreground text-center flex items-center gap-2 pt-1">
                    <Camera className="w-4 h-4 opacity-50 shrink-0" />
                    A placa aparece aqui automaticamente quando um veículo passa pela câmera.
                  </p>
                )}
              </div>

              {/* Últimas 2 placas lidas */}
              {recentPlates.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-2">Últimas placas lidas:</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {recentPlates.map((read, i) => (
                      <div
                        key={i}
                        className="flex items-center gap-3 p-3 bg-muted/60 rounded-lg border border-border hover:border-primary/40 transition-colors"
                      >
                        {/* Miniatura da imagem ou ícone */}
                        <div className="w-16 h-10 rounded overflow-hidden bg-background border border-border shrink-0 flex items-center justify-center">
                          {read.imageUrl ? (
                            <img src={read.imageUrl} alt="placa" className="w-full h-full object-contain" />
                          ) : (
                            <Car className="w-5 h-5 text-muted-foreground opacity-50" />
                          )}
                        </div>

                        {/* Placa + horário */}
                        <div className="flex-1 min-w-0">
                          <p className="font-mono font-bold text-base tracking-widest truncate">
                            {formatPlate(read.plate)}
                          </p>
                          <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                            <Clock className="w-3 h-3" />
                            {formatTime(read.at)}
                          </p>
                        </div>

                        {/* Botão rápido */}
                        <Button
                          size="sm"
                          variant="outline"
                          className="shrink-0"
                          onClick={() => {
                            setLastReadPlate(read.plate);
                            setEntryOpen(true);
                          }}
                        >
                          <LogIn className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Parked vehicles */}
            <div>
              <h3 className="text-base sm:text-lg font-semibold mb-3">
                Veículos Estacionados ({parkedVehicles.length})
              </h3>
              {parkedVehicles.length === 0 ? (
                <div className="text-center py-10 text-muted-foreground text-sm border-2 border-dashed rounded-xl">
                  Nenhum veículo estacionado no momento
                </div>
              ) : (
                <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
                  {parkedVehicles.map(vehicle => (
                    <VehicleCard key={vehicle.id} vehicle={vehicle} onExit={handleVehicleExit} onPrint={(v) => { printEntryTicket(v, settings); removePending(v.id); }} />
                  ))}
                </div>
              )}
            </div>
          </div>
        );

      case 'entry':
        return (
          <div className="max-w-md mx-auto">
            <EntryDialog
              open
              onOpenChange={() => setActiveTab('dashboard')}
              onConfirm={registerEntryWithLog}
              lastReadPlate={lastReadPlate}
              plateImageUrl={plateImageUrl}
              settings={settings}
              findVehicleByPlate={findVehicleByPlate}
              onRegisterExit={handleVehicleExit}
            />
          </div>
        );

      case 'exit':
        return (
          <div className="max-w-md mx-auto">
            <ExitDialog
              open
              onOpenChange={() => setActiveTab('dashboard')}
              onConfirm={registerExit}
              findVehicle={findVehicleByPlate}
              pricing={settings.pricing}
              settings={settings}
            />
          </div>
        );

      case 'reports':
        return <ReportsPanel vehicles={vehicles} />;

      case 'history':
        return <HistoryTable getHistory={getHistory} onDelete={deleteVehicle} settings={settings} />;

      case 'pernoites':
        return (
          <StaysPanel
            vehicles={vehicles}
            settings={settings}
            registerEntry={registerEntryWithLog}
            updateStay={updateStay}
            onExit={handleVehicleExit}
          />
        );

      case 'tarifas':
        return <PriceModulesPanel defaultPricing={settings.pricing} />;

      case 'cameras':
        return <CameraPanel />;

      case 'settings':
        return (
          <div className="max-w-2xl">
            <SettingsPanel
              settings={settings}
              onUpdateSettings={updateSettings}
              onUpdatePricing={updatePricing}
            />
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="flex min-h-screen bg-background">
      <Sidebar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        occupiedSpots={stats.occupiedSpots}
        totalSpots={settings.totalSpots}
        mobileOpen={sidebarOpen}
        onMobileClose={() => setSidebarOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile top bar */}
        <header className="md:hidden flex items-center gap-3 px-4 py-3 border-b bg-background sticky top-0 z-40 no-print">
          <button
            type="button"
            className="p-2 rounded-lg hover:bg-muted transition-colors"
            onClick={() => setSidebarOpen(true)}
            aria-label="Abrir menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <h2 className="font-semibold text-base truncate">{pageTitles[activeTab] ?? 'OmniPark'}</h2>
        </header>

        {/* Page content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-auto">
          {/* Desktop page title */}
          <h2 className="hidden md:block text-2xl font-bold mb-6">{pageTitles[activeTab]}</h2>
          {isLoading ? (
            <div className="flex items-center justify-center py-24 text-muted-foreground gap-3">
              <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              Carregando dados do banco…
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="flex items-center justify-center py-24 text-muted-foreground gap-3">
                  <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                  Carregando…
                </div>
              }
            >
              {renderContent()}
            </Suspense>
          )}
        </main>
      </div>

      <PendingPrintQueue
        items={visiblePendingPrints}
        onPrint={(v) => { printEntryTicket(v, settings); removePending(v.id); }}
        onPrintAll={() => {
          // Imprime do mais antigo para o mais novo, num único trabalho
          printEntryTickets([...visiblePendingPrints].reverse(), settings);
          setPendingPrints([]);
        }}
        onDismiss={removePending}
        onDismissAll={() => setPendingPrints([])}
      />

      <EntryDialog
        open={entryOpen}
        onOpenChange={(open) => {
          setEntryOpen(open);
          if (!open) setEntryAutoConfirm(false);
        }}
        autoConfirm={entryAutoConfirm}
        onConfirm={registerEntryWithLog}
        lastReadPlate={lastReadPlate}
        plateImageUrl={plateImageUrl}
        settings={settings}
        findVehicleByPlate={findVehicleByPlate}
        onRegisterExit={handleVehicleExit}
      />
      <ExitDialog
        open={exitOpen}
        onOpenChange={(open) => {
          setExitOpen(open);
          if (!open) setSelectedVehicle(null);
        }}
        onConfirm={registerExit}
        findVehicle={findVehicleByPlate}
        pricing={settings.pricing}
        settings={settings}
        preSelectedVehicle={selectedVehicle}
      />
    </div>
  );
};

export default Index;
