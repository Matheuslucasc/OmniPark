import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { PlateInput } from './PlateInput';
import { PlateDisplay } from './PlateDisplay';
import { Vehicle, PricingSettings, ParkingSettings, PriceModule } from '@/types/parking';
import { formatDateTime, formatDuration, formatCurrency, calculateParkingFee, formatTicket, describePricing, parseValorBR, calcularEstadia, descreverUnidades, nomeEstadia, paraDatetimeLocal, deDatetimeLocal } from '@/lib/parking-utils';
import { printHtml, buildExitReceiptHtml, printReceipt } from '@/lib/print';
import { usePriceModules } from '@/hooks/usePriceModules';
import { ReceiptPdfButton } from './ReceiptPdfButton';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useToast } from '@/hooks/use-toast';
import { mensagemDeErro } from '@/lib/db';
import { LogOut, Printer, Check, Clock, DollarSign, Search, Tag, Pencil, AlertTriangle, Moon, Sun, FileText } from 'lucide-react';

interface ExitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (vehicleId: string, customPricing?: PricingSettings, overrideAmount?: number, units?: number, exitTime?: string) => Promise<Vehicle | null> | Vehicle | null;
  findVehicle: (plate: string) => Vehicle | undefined;
  pricing: PricingSettings;
  settings: ParkingSettings;
  preSelectedVehicle?: Vehicle | null;
}

export function ExitDialog({
  open,
  onOpenChange,
  onConfirm,
  findVehicle,
  pricing,
  settings,
  preSelectedVehicle,
}: ExitDialogProps) {
  const [plate, setPlate] = useState('');
  const [foundVehicle, setFoundVehicle] = useState<Vehicle | null>(null);
  const [exitedVehicle, setExitedVehicle] = useState<Vehicle | null>(null);
  const [selectedModule, setSelectedModule] = useState<PriceModule | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [, setTick] = useState(0); // só força re-render para atualizar duração/preço
  const [naoEncontrado, setNaoEncontrado] = useState(false); // feedback da busca
  const [valorManual, setValorManual] = useState<number | null>(null); // valor editado à mão
  const [editandoValor, setEditandoValor] = useState(false);
  // Baixa atrasada (ticket esquecido): saída em outra data/hora. Vazio = agora.
  const [outraSaida, setOutraSaida] = useState(false);
  const [saidaEm, setSaidaEm] = useState('');
  const { modules, reload: reloadModules } = usePriceModules();
  const { toast } = useToast();
  // Lembra a última tarifa escolhida entre saídas ('padrao' ou id do módulo).
  const [lastTariffId, setLastTariffId] = useLocalStorage<string>('parking_last_tariff', 'padrao');

  const handleSelectTariff = (id: string) => {
    const mod = id === 'padrao' ? null : (modules.find(m => m.id === id) ?? null);
    setSelectedModule(mod);
    setLastTariffId(id);
    // Só quando o OPERADOR troca a tarifa o valor é recalculado (descarta a edição)
    setValorManual(null);
    setEditandoValor(false);
  };

  // Tick a cada 30s para atualizar duração e preço
  useEffect(() => {
    if (!foundVehicle) return;
    const id = setInterval(() => setTick(t => t + 1), 30_000);
    return () => clearInterval(id);
  }, [foundVehicle]);

  // Momento da saída: agora, ou a data/hora informada para baixa atrasada
  const saidaIso = outraSaida ? deDatetimeLocal(saidaEm) : undefined;
  const momentoSaida = saidaIso ? new Date(saidaIso) : new Date();
  const saidaInvalida = outraSaida && (
    !saidaIso
    || momentoSaida.getTime() > Date.now() + 60_000
    || (!!foundVehicle && momentoSaida.getTime() < new Date(foundVehicle.entryTime).getTime())
  );

  // Preço e duração calculados sempre frescos — reagem a qualquer mudança
  const activePricing = selectedModule?.pricing ?? pricing;
  // Pernoite/diária: noites/diárias × valor DESTE veículo (não usa a tabela por hora)
  const estadia = foundVehicle && (foundVehicle.stayType === 'pernoite' || foundVehicle.stayType === 'diaria')
    ? calcularEstadia(
        foundVehicle.stayType, new Date(foundVehicle.entryTime), momentoSaida,
        foundVehicle.unitPrice ?? (foundVehicle.stayType === 'pernoite' ? settings.stays.overnightPrice : settings.stays.dailyPrice),
        settings.stays.cutoff,
      )
    : null;
  const feeCalculado = !foundVehicle
    ? 0
    : estadia
      ? estadia.total
      : calculateParkingFee(new Date(foundVehicle.entryTime), momentoSaida, activePricing);
  // Valor a cobrar: o editado à mão, se houver; senão o calculado.
  const fee = valorManual ?? feeCalculado;
  const duration = foundVehicle
    ? formatDuration(new Date(foundVehicle.entryTime), momentoSaida)
    : '';

  // Libera a busca por placa completa (6+) OU por número de ticket (1 a 4 dígitos).
  const podeBuscar = plate.length >= 6 || /^\d{1,4}$/.test(plate);

  // Sempre que a tela de saída abre, busca as tarifas atuais no banco
  // (podem ter sido criadas/alteradas em outro aparelho).
  useEffect(() => {
    if (open) void reloadModules();
  }, [open, reloadModules]);

  useEffect(() => {
    if (open && preSelectedVehicle) {
      setPlate(preSelectedVehicle.plate);
      setFoundVehicle(preSelectedVehicle);
    }
    if (!open) {
      setSelectedModule(null);
      setPlate('');
      setFoundVehicle(null);
      setExitedVehicle(null);
      setNaoEncontrado(false);
      setValorManual(null);
      setEditandoValor(false);
      setOutraSaida(false);
      setSaidaEm('');
    }
  }, [open, preSelectedVehicle]);

  // Ao abrir com um veículo (ou quando os módulos carregam), aplica a última
  // tarifa que o operador usou.
  useEffect(() => {
    if (!open || !foundVehicle) return;
    const mod = lastTariffId === 'padrao'
      ? null
      : (modules.find(m => m.id === lastTariffId) ?? null);
    setSelectedModule(mod);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, foundVehicle, modules]);

  const handleSearch = () => {
    const v = findVehicle(plate);
    setFoundVehicle(v ?? null);
    setNaoEncontrado(!v);
    setValorManual(null);
    setEditandoValor(false);
  };

  const handleConfirm = async () => {
    if (!foundVehicle) return;
    if (saidaInvalida) {
      toast({ title: 'Data/hora de saída inválida', description: 'A saída precisa ser depois da entrada e não pode ser no futuro.', variant: 'destructive' });
      return;
    }
    setSubmitting(true);
    try {
      // Grava exatamente o valor exibido ao operador (calculado ou editado).
      const exited = await onConfirm(foundVehicle.id, estadia ? undefined : selectedModule?.pricing, fee, estadia?.unidades, saidaIso);
      if (exited) setExitedVehicle(exited);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[OmniPark] Erro ao registrar saída:', msg);
      toast({
        title: 'Não foi possível registrar a saída',
        description: mensagemDeErro(err),
        variant: 'destructive',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrint = () => {
    if (!exitedVehicle) return;
    printHtml(
      buildExitReceiptHtml({
        plate:             exitedVehicle.plate,
        vehicleName:       exitedVehicle.vehicleName,
        entryTime:         formatDateTime(exitedVehicle.entryTime),
        exitTime:          formatDateTime(exitedVehicle.exitTime!),
        duration:          formatDuration(new Date(exitedVehicle.entryTime), new Date(exitedVehicle.exitTime!)),
        amountPaid:        exitedVehicle.amountPaid ?? 0,
        id:                exitedVehicle.id,
        ticketNumber:      formatTicket(exitedVehicle.dailyTicket),
        parkingName:       settings.parkingName,
        parkingAddress:    settings.parkingAddress,
        parkingPhone:      settings.parkingPhone,
        ticketObservation: settings.ticketObservation,
      }),
      settings.print,
    );
  };

  return (
    <Dialog open={open} onOpenChange={() => onOpenChange(false)}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <LogOut className="w-5 h-5 text-primary" />
            Registrar Saída
          </DialogTitle>
        </DialogHeader>

        {!exitedVehicle ? (
          <div className="space-y-4">
            {/* ── Busca de placa ── */}
            {!foundVehicle ? (
              <>
                <div>
                  <label className="text-sm font-medium mb-2 block">Buscar por placa ou nº do ticket</label>
                  <PlateInput
                    value={plate}
                    onChange={val => { setPlate(val); setFoundVehicle(null); setNaoEncontrado(false); }}
                    onSubmit={() => { if (podeBuscar) handleSearch(); }}
                    submitMinLength={1}
                    autoFocus
                  />
                </div>
                {naoEncontrado && (
                  <div className="flex items-center gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-sm text-destructive">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    Nenhum veículo estacionado com essa placa/número.
                  </div>
                )}
                <Button className="w-full" onClick={handleSearch} disabled={!podeBuscar}>
                  <Search className="w-4 h-4 mr-2" />
                  Buscar Veículo
                </Button>
                {podeBuscar && (
                  <p className="text-xs text-muted-foreground text-center">
                    Pressione Enter ou clique em Buscar
                  </p>
                )}
                {foundVehicle === null && plate.length > 0 && !podeBuscar && (
                  <p className="text-xs text-muted-foreground text-center">
                    Digite a placa completa ou o nº do ticket
                  </p>
                )}
              </>
            ) : (
              <div className="space-y-4">
                {/* ── Info do veículo ── */}
                <div className="p-4 bg-secondary rounded-xl">
                  {foundVehicle.dailyTicket != null && (
                    <p className="text-center text-sm font-semibold text-muted-foreground mb-1">
                      Ticket Nº {formatTicket(foundVehicle.dailyTicket)}
                    </p>
                  )}
                  <PlateDisplay plate={foundVehicle.plate} size="lg" className="w-full justify-center" />
                  {foundVehicle.vehicleName && (
                    <p className="text-center text-lg font-bold text-primary mt-1 uppercase tracking-wide break-words">{foundVehicle.vehicleName}</p>
                  )}
                  <div className="mt-3 space-y-1.5 text-sm">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" /> Entrada
                      </span>
                      <span className="font-medium">{formatDateTime(foundVehicle.entryTime)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Permanência</span>
                      <span className="font-medium">{duration}</span>
                    </div>
                  </div>
                </div>

                {/* ── Baixa atrasada: saída em outra data/hora ── */}
                {!outraSaida ? (
                  <button
                    type="button"
                    className="text-xs text-primary underline underline-offset-2"
                    onClick={() => { setOutraSaida(true); setSaidaEm(paraDatetimeLocal(new Date())); }}
                  >
                    Saiu em outra data/hora? (baixa de ticket esquecido)
                  </button>
                ) : (
                  <div className="space-y-1 p-3 rounded-lg border bg-secondary/40">
                    <label htmlFor="exit-when" className="text-sm font-medium block">Saída em</label>
                    <div className="flex gap-2">
                      <Input
                        id="exit-when"
                        type="datetime-local"
                        value={saidaEm}
                        min={paraDatetimeLocal(foundVehicle.entryTime)}
                        max={paraDatetimeLocal(new Date())}
                        onChange={(e) => setSaidaEm(e.target.value)}
                      />
                      <Button type="button" variant="ghost" size="sm" onClick={() => { setOutraSaida(false); setSaidaEm(''); }}>
                        Agora
                      </Button>
                    </div>
                    <p className={saidaInvalida ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                      {saidaInvalida
                        ? 'A saída precisa ser depois da entrada e não pode ser no futuro.'
                        : `Cobrança calculada até ${formatDateTime(momentoSaida)}. A saída entra no relatório desse dia.`}
                    </p>
                  </div>
                )}

                {estadia && foundVehicle ? (
                  <div className="p-3 rounded-xl border-2 border-primary/30 bg-primary/5 text-sm space-y-1">
                    <div className="flex items-center gap-2 font-semibold">
                      {foundVehicle.stayType === 'pernoite' ? <Moon className="w-4 h-4 text-primary" /> : <Sun className="w-4 h-4 text-primary" />}
                      {nomeEstadia(foundVehicle.stayType)}
                      {foundVehicle.customerName && <span className="font-normal text-muted-foreground">· {foundVehicle.customerName}</span>}
                    </div>
                    <div className="text-muted-foreground">
                      <strong className="text-foreground">{descreverUnidades(foundVehicle.stayType, estadia.unidades)}</strong>
                      {' × '}{formatCurrency(foundVehicle.unitPrice ?? 0)}
                      {' = '}<strong className="text-foreground">{formatCurrency(estadia.total)}</strong>
                    </div>
                  </div>
                ) : (
                <>
                {/* ── Seletor de tabela de preços ── */}
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5 mb-2">
                    <Tag className="w-3.5 h-3.5" />
                    Tabela de Preços
                  </label>
                  <Select value={selectedModule?.id ?? 'padrao'} onValueChange={handleSelectTariff}>
                    <SelectTrigger className="h-11">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="padrao">Tarifa Padrão{pricing.chargeMode === 'fixed' ? ` (fixo ${formatCurrency(pricing.fixedPrice)})` : ''}</SelectItem>
                      {modules.map(m => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.name}{m.pricing.chargeMode === 'fixed' ? ` (fixo ${formatCurrency(m.pricing.fixedPrice)})` : ''}{m.description ? ` — ${m.description}` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {/* Resumo compacto da tarifa selecionada */}
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-2 text-xs text-muted-foreground">
                    {describePricing(activePricing).map(part => {
                      const [k, v] = part.split(': ');
                      return <span key={part}>{k}: <strong className="text-foreground">{v}</strong></span>;
                    })}
                  </div>
                </div>

                </>
                )}

                {/* ── Valor a cobrar (com opção de editar) ── */}
                <div className="p-4 bg-primary/10 rounded-xl border-2 border-primary/20">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-muted-foreground text-sm">
                        <DollarSign className="w-4 h-4" />
                        Valor a Cobrar
                      </div>
                      {valorManual != null ? (
                        <p className="text-xs text-amber-600 mt-0.5">Valor ajustado manualmente</p>
                      ) : (selectedModule || activePricing.chargeMode === 'fixed') && (
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {selectedModule ? `Tarifa: ${selectedModule.name}` : 'Tarifa Padrão'}
                          {activePricing.chargeMode === 'fixed' && ' · valor fixo'}
                        </p>
                      )}
                    </div>

                    {editandoValor ? (
                      <div className="flex items-center gap-1">
                        <span className="text-lg font-bold text-primary">R$</span>
                        <Input
                          // texto + teclado numérico: aceita vírgula ("25,50"), que
                          // o campo do tipo número descartava em silêncio
                          type="text"
                          inputMode="decimal"
                          autoFocus
                          aria-label="Valor recebido"
                          defaultValue={String(fee).replace('.', ',')}
                          onFocus={(e) => e.target.select()}
                          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                          onBlur={(e) => {
                            const n = parseValorBR(e.target.value);
                            // Campo vazio/inválido mantém o valor anterior (não vira R$ 0)
                            if (n != null) setValorManual(n);
                            setEditandoValor(false);
                          }}
                          className="w-28 h-10 text-right text-xl font-bold"
                        />
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setEditandoValor(true)}
                        className="flex items-center gap-2 group"
                        title="Editar valor"
                      >
                        <span className="text-3xl font-bold text-primary">{formatCurrency(fee)}</span>
                        <Pencil className="w-4 h-4 text-muted-foreground group-hover:text-primary" />
                      </button>
                    )}
                  </div>
                  {valorManual != null && !editandoValor && (
                    <button
                      type="button"
                      onClick={() => setValorManual(null)}
                      className="text-xs text-muted-foreground underline mt-2"
                    >
                      Voltar ao valor calculado ({formatCurrency(feeCalculado)})
                    </button>
                  )}
                </div>

                {/* ── Ações ── */}
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => { setFoundVehicle(null); setPlate(''); }}
                  >
                    Cancelar
                  </Button>
                  <Button className="flex-1" onClick={handleConfirm} disabled={submitting || saidaInvalida}>
                    <LogOut className="w-4 h-4 mr-2" />
                    {submitting ? 'Registrando…' : 'Confirmar Saída'}
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* ── Confirmação ── */
          <div className="space-y-4 text-center">
            <div className="p-4 bg-success/10 rounded-xl border-2 border-success/20">
              <Check className="w-12 h-12 text-success mx-auto mb-2" />
              <p className="font-medium text-success">Saída Registrada!</p>
            </div>
            <PlateDisplay plate={exitedVehicle.plate} size="lg" />
            <div className="p-4 bg-secondary rounded-xl space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Permanência:</span>
                <span className="font-medium">
                  {formatDuration(new Date(exitedVehicle.entryTime), new Date(exitedVehicle.exitTime!))}
                </span>
              </div>
              <div className="flex justify-between text-lg">
                <span className="font-medium">Total Cobrado:</span>
                <span className="font-bold text-primary">
                  {formatCurrency(exitedVehicle.amountPaid || 0)}
                </span>
              </div>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => printReceipt(exitedVehicle, settings, 'termica')} title="Recibo para empresa (térmica)">
                <FileText className="w-4 h-4 mr-1.5" />
                Recibo
              </Button>
              <Button variant="outline" className="shrink-0" onClick={() => printReceipt(exitedVehicle, settings, 'a4')} title="Recibo em folha A4">
                A4
              </Button>
              <ReceiptPdfButton vehicle={exitedVehicle} settings={settings} size="default" className="shrink-0" prepare />
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={handlePrint}>
                <Printer className="w-4 h-4 mr-2" />
                Imprimir
              </Button>
              <Button className="flex-1" onClick={() => onOpenChange(false)}>
                Concluir
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
