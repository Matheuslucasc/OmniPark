import { useEffect, useMemo, useState } from 'react';
import { Vehicle, ParkingSettings, StayFields, VehiclePatch } from '@/types/parking';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { PlateInput } from './PlateInput';
import { StayFieldsForm, precoPadrao } from './StayFieldsForm';
import { ReceiptPdfButton } from './ReceiptPdfButton';
import {
  calcularEstadia, descreverUnidades, formatCurrency, formatDateTime, formatPlate,
  formatTicket, isValidPlate, nomeEstadia, paraDatetimeLocal, deDatetimeLocal,
} from '@/lib/parking-utils';
import { printEntryTicket, printReceipt } from '@/lib/print';
import { useToast } from '@/hooks/use-toast';
import { mensagemDeErro } from '@/lib/db';
import { Moon, Sun, Plus, Pencil, Printer, LogOut, FileText, Car, Info } from 'lucide-react';

interface StaysPanelProps {
  vehicles: Vehicle[];
  settings: ParkingSettings;
  registerEntry: (plate: string, vehicleName?: string, stay?: StayFields, entryTime?: string) => Promise<Vehicle> | Vehicle;
  updateStay: (vehicleId: string, patch: VehiclePatch) => Promise<Vehicle>;
  onExit: (vehicle: Vehicle) => void;
}

const ehEspecial = (v: Vehicle) => v.stayType === 'pernoite' || v.stayType === 'diaria';

function valorAtual(v: Vehicle, s: ParkingSettings) {
  const preco = v.unitPrice ?? precoPadrao(v.stayType!, s.stays) ?? 0;
  return { ...calcularEstadia(v.stayType!, new Date(v.entryTime), new Date(), preco, s.stays.cutoff), preco };
}

/** Aba de pernoites e diárias: cada veículo com contagem e valor próprios. */
export function StaysPanel({ vehicles, settings, registerEntry, updateStay, onExit }: StaysPanelProps) {
  const { toast } = useToast();
  const [, setTick] = useState(0);
  useEffect(() => { const id = setInterval(() => setTick(t => t + 1), 60_000); return () => clearInterval(id); }, []);

  const noPatio = useMemo(() => vehicles.filter(v => v.status === 'parked'), [vehicles]);
  const ativos = useMemo(() => noPatio.filter(ehEspecial), [noPatio]);
  const encerrados = useMemo(() => {
    const limite = Date.now() - 30 * 24 * 3600e3;
    return vehicles
      .filter(v => v.status === 'exited' && ehEspecial(v) && v.exitTime && new Date(v.exitTime).getTime() >= limite)
      .sort((a, b) => new Date(b.exitTime!).getTime() - new Date(a.exitTime!).getTime());
  }, [vehicles]);
  const previsto = ativos.reduce((soma, v) => soma + valorAtual(v, settings).total, 0);

  // ── Diálogo de nova estadia / edição ──
  const [aberto, setAberto] = useState(false);
  const [editando, setEditando] = useState<Vehicle | null>(null);
  const [placa, setPlaca] = useState('');
  const [nomeVeiculo, setNomeVeiculo] = useState('');
  const [stay, setStay] = useState<StayFields>({ stayType: 'pernoite', unitPrice: settings.stays.overnightPrice });
  const [salvando, setSalvando] = useState(false);
  // Data/hora da entrada (permite retroativo: carro no pátio desde a semana passada)
  const [entradaEm, setEntradaEm] = useState(paraDatetimeLocal(new Date()));

  const placaNorm = placa.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const jaNoPatio = !editando ? noPatio.find(v => v.plate === placaNorm) : undefined;

  // Carro que já está no pátio: o campo de entrada assume a entrada dele
  useEffect(() => {
    if (jaNoPatio) setEntradaEm(paraDatetimeLocal(jaNoPatio.entryTime));
  }, [jaNoPatio?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const entradaIso = deDatetimeLocal(entradaEm);
  const entradaFutura = !!entradaIso && new Date(entradaIso).getTime() > Date.now() + 60_000;
  const previa = entradaIso && !entradaFutura && (stay.stayType === 'pernoite' || stay.stayType === 'diaria')
    ? calcularEstadia(stay.stayType, new Date(entradaIso), new Date(), stay.unitPrice ?? 0, settings.stays.cutoff)
    : null;
  const entradaOriginal = editando ?? jaNoPatio;
  const entradaMudou = !!entradaOriginal && !!entradaIso
    && Math.abs(new Date(entradaIso).getTime() - new Date(entradaOriginal.entryTime).getTime()) >= 60_000;

  const abrirNova = () => {
    setEditando(null); setPlaca(''); setNomeVeiculo('');
    setStay({ stayType: 'pernoite', unitPrice: settings.stays.overnightPrice });
    setEntradaEm(paraDatetimeLocal(new Date()));
    setAberto(true);
  };
  const abrirEdicao = (v: Vehicle) => {
    setEditando(v); setPlaca(v.plate); setNomeVeiculo(v.vehicleName ?? '');
    setStay({ stayType: v.stayType!, unitPrice: v.unitPrice, customerName: v.customerName, customerDoc: v.customerDoc, notes: v.notes });
    setEntradaEm(paraDatetimeLocal(v.entryTime));
    setAberto(true);
  };

  const salvar = async () => {
    if (!entradaIso || entradaFutura) {
      toast({ title: 'Data/hora de entrada inválida', description: 'A entrada não pode ser no futuro.', variant: 'destructive' });
      return;
    }
    setSalvando(true);
    try {
      if (editando) {
        await updateStay(editando.id, { ...stay, ...(entradaMudou ? { entryTime: entradaIso } : {}) });
        toast({ title: stay.stayType === 'normal' ? 'Voltou para cobrança normal' : `${nomeEstadia(stay.stayType)} atualizado` });
      } else if (jaNoPatio) {
        // Carro que já estava no pátio vira pernoite/diária, contando desde a entrada
        await updateStay(jaNoPatio.id, { ...stay, ...(entradaMudou ? { entryTime: entradaIso } : {}) });
        toast({ title: `${formatPlate(jaNoPatio.plate)} agora é ${nomeEstadia(stay.stayType).toLowerCase()}`, description: `Contando desde ${formatDateTime(entradaIso)}.` });
      } else {
        if (!isValidPlate(placaNorm)) { toast({ title: 'Placa inválida', variant: 'destructive' }); return; }
        const v = await registerEntry(placaNorm, nomeVeiculo, stay, entradaIso);
        toast({ title: `${nomeEstadia(stay.stayType)} registrado`, description: `Ticket Nº ${formatTicket(v.dailyTicket)} — use "Ticket" para imprimir.` });
      }
      setAberto(false);
    } catch (e) {
      toast({ title: 'Não foi possível salvar', description: mensagemDeErro(e), variant: 'destructive' });
    } finally {
      setSalvando(false);
    }
  };

  const podeSalvar = !!(editando || jaNoPatio || isValidPlate(placaNorm)) && !entradaFutura;

  return (
    <div className="space-y-5">
      {/* Resumo */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Resumo titulo="Pernoites no pátio" valor={String(ativos.filter(v => v.stayType === 'pernoite').length)} Icone={Moon} />
        <Resumo titulo="Diárias no pátio" valor={String(ativos.filter(v => v.stayType === 'diaria').length)} Icone={Sun} />
        <Resumo titulo="A receber (até agora)" valor={formatCurrency(previsto)} Icone={FileText} />
        <Resumo titulo="Vagas ocupadas" valor={`${noPatio.length} / ${settings.totalSpots}`} Icone={Car} sub={`${Math.max(0, settings.totalSpots - noPatio.length)} disponíveis`} />
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          Pernoite: 1 noite a cada virada das {settings.stays.cutoff} (mínimo 1). Diária: 1 por dia no pátio.
          Cada veículo pode ter o próprio valor.
        </p>
        <Button onClick={abrirNova} className="shrink-0">
          <Plus className="w-4 h-4 mr-1.5" /> Nova estadia
        </Button>
      </div>

      {/* No pátio */}
      {ativos.length === 0 ? (
        <div className="text-center py-10 text-muted-foreground text-sm border-2 border-dashed rounded-xl">
          Nenhum veículo em pernoite ou diária no momento
        </div>
      ) : (
        <div className="grid gap-3 grid-cols-1 md:grid-cols-2 2xl:grid-cols-3">
          {ativos.map(v => {
            const atual = valorAtual(v, settings);
            return (
              <div key={v.id} className="p-4 bg-card rounded-xl border-2 border-border space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-primary">Nº {formatTicket(v.dailyTicket)}</div>
                    <div className="font-mono font-bold text-2xl tracking-wider">{formatPlate(v.plate)}</div>
                    {v.vehicleName && <div className="text-sm font-semibold text-primary truncate">{v.vehicleName}</div>}
                  </div>
                  <Badge className="shrink-0 gap-1">
                    {v.stayType === 'pernoite' ? <Moon className="w-3 h-3" /> : <Sun className="w-3 h-3" />}
                    {nomeEstadia(v.stayType)}
                  </Badge>
                </div>
                {(v.customerName || v.customerDoc) && (
                  <div className="text-sm">
                    <span className="font-medium">{v.customerName}</span>
                    {v.customerDoc && <span className="text-muted-foreground"> · {v.customerDoc}</span>}
                  </div>
                )}
                <div className="text-sm space-y-1">
                  <div className="flex justify-between"><span className="text-muted-foreground">Entrada</span><span className="font-medium">{formatDateTime(v.entryTime)}</span></div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Até agora</span>
                    <span className="font-medium">{descreverUnidades(v.stayType, atual.unidades)} × {formatCurrency(atual.preco)}</span>
                  </div>
                  <div className="flex justify-between text-base">
                    <span className="text-muted-foreground">Total</span>
                    <span className="font-bold text-primary">{formatCurrency(atual.total)}</span>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Button variant="outline" size="sm" className="px-2" onClick={() => abrirEdicao(v)}><Pencil className="w-3.5 h-3.5 mr-1 shrink-0" />Editar</Button>
                  <Button variant="outline" size="sm" className="px-2" onClick={() => printEntryTicket(v, settings)}><Printer className="w-3.5 h-3.5 mr-1 shrink-0" />Ticket</Button>
                  <Button size="sm" className="px-2" onClick={() => onExit(v)}><LogOut className="w-3.5 h-3.5 mr-1 shrink-0" />Saída</Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Encerrados (recibos) */}
      {encerrados.length > 0 && (
        <div>
          <h3 className="text-base font-semibold mb-2">Encerrados nos últimos 30 dias</h3>
          <div className="rounded-lg border divide-y">
            {encerrados.map(v => (
              <div key={v.id} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 p-3 text-sm">
                <div className="flex items-start justify-between gap-3 min-w-0 flex-1">
                  <div className="min-w-0">
                    <div className="font-mono font-bold">{formatPlate(v.plate)} <span className="font-sans font-normal text-muted-foreground">· {nomeEstadia(v.stayType)}</span></div>
                    <div className="text-xs text-muted-foreground break-words">
                      {v.customerName ? `${v.customerName} · ` : ''}saída {formatDateTime(v.exitTime!)}
                      {v.units != null && ` · ${descreverUnidades(v.stayType, v.units)}`}
                    </div>
                  </div>
                  <div className="font-bold whitespace-nowrap">{formatCurrency(v.amountPaid ?? 0)}</div>
                </div>
                <div className="flex gap-1 shrink-0">
                  <Button variant="outline" size="sm" onClick={() => printReceipt(v, settings, 'termica')}><FileText className="w-3.5 h-3.5 mr-1" />Recibo</Button>
                  <Button variant="outline" size="sm" onClick={() => printReceipt(v, settings, 'a4')}>A4</Button>
                  <ReceiptPdfButton vehicle={v} settings={settings} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editando ? `Editar ${formatPlate(editando.plate)}` : 'Nova estadia (pernoite / diária)'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {!editando && (
              <>
                <div>
                  <label className="text-sm font-medium mb-2 block">Placa</label>
                  <PlateInput value={placa} onChange={setPlaca} autoFocus />
                  {jaNoPatio && (
                    <p className="mt-2 text-xs rounded-md bg-primary/10 text-primary p-2">
                      Este carro já está no pátio desde {formatDateTime(jaNoPatio.entryTime)}
                      {ehEspecial(jaNoPatio) ? ` (${nomeEstadia(jaNoPatio.stayType)})` : ''}. Ele será
                      transformado em estadia especial, contando desde a entrada.
                    </p>
                  )}
                </div>
                {!jaNoPatio && (
                  <div>
                    <label className="text-sm font-medium mb-2 block">Veículo (opcional)</label>
                    <Input value={nomeVeiculo} onChange={e => setNomeVeiculo(e.target.value)} placeholder="Ex: Civic Preto" />
                  </div>
                )}
              </>
            )}
            <StayFieldsForm value={stay} onChange={setStay} defaults={settings.stays} allowNormal={!!editando} showNotes />
            <div className="space-y-1">
              <label htmlFor="stay-entry" className="text-sm font-medium block">Entrada em</label>
              <Input
                id="stay-entry"
                type="datetime-local"
                value={entradaEm}
                max={paraDatetimeLocal(new Date())}
                onChange={(e) => setEntradaEm(e.target.value)}
              />
              <p className={entradaFutura ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                {entradaFutura
                  ? 'A entrada não pode ser no futuro.'
                  : previa
                    ? `Desde ${formatDateTime(entradaIso!)}: ${descreverUnidades(stay.stayType, previa.unidades)} × ${formatCurrency(stay.unitPrice ?? 0)} = ${formatCurrency(previa.total)} até agora.`
                    : 'Pode ser uma data passada (ex.: carro no pátio desde a semana passada).'}
              </p>
            </div>
            <Button className="w-full" onClick={salvar} disabled={!podeSalvar || salvando}>
              {salvando ? 'Salvando…' : editando ? 'Salvar alterações' : jaNoPatio ? 'Transformar em estadia especial' : 'Registrar entrada'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Resumo({ titulo, valor, Icone, sub }: { titulo: string; valor: string; Icone: typeof Moon; sub?: string }) {
  return (
    <div className="p-4 rounded-xl border-2 bg-card">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs sm:text-sm text-muted-foreground font-medium truncate">{titulo}</p>
        <Icone className="w-4 h-4 text-muted-foreground shrink-0" />
      </div>
      <p className="mt-1 text-xl sm:text-2xl font-bold tabular-nums whitespace-nowrap">{valor}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}
