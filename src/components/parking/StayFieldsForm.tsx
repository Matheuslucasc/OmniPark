import { useEffect, useState } from 'react';
import { StayFields, StaySettings, StayType } from '@/types/parking';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { parseValorBR } from '@/lib/parking-utils';
import { Car, Moon, Sun, CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface StayFieldsFormProps {
  value: StayFields;
  onChange: (value: StayFields) => void;
  defaults: StaySettings;
  /** Mostra a opção "Normal" (cobrança por hora/tarifa). Na aba de pernoites, não. */
  allowNormal?: boolean;
  /** Mostra o campo de observação. */
  showNotes?: boolean;
}

const OPCOES: { tipo: StayType; titulo: string; dica: string; Icone: typeof Car }[] = [
  { tipo: 'normal',   titulo: 'Normal',   dica: 'Por hora / tarifa',       Icone: Car },
  { tipo: 'pernoite', titulo: 'Pernoite', dica: 'Cobra por noite',          Icone: Moon },
  { tipo: 'diaria',   titulo: 'Diária',   dica: 'Cobra por dia (comércio)', Icone: Sun },
];

export function precoPadrao(tipo: StayType, defaults: StaySettings): number | undefined {
  return tipo === 'pernoite' ? defaults.overnightPrice : tipo === 'diaria' ? defaults.dailyPrice : undefined;
}

/**
 * Tipo de estadia + valor DESTE veículo (cada um pode ter o seu) + dados do
 * cliente/empresa para o recibo.
 */
export function StayFieldsForm({ value, onChange, defaults, allowNormal = true, showNotes = false }: StayFieldsFormProps) {
  const especial = value.stayType === 'pernoite' || value.stayType === 'diaria';
  const [precoTexto, setPrecoTexto] = useState(value.unitPrice != null ? String(value.unitPrice).replace('.', ',') : '');

  // Mantém o texto do preço em dia quando o tipo muda (preço padrão do tipo)
  useEffect(() => {
    setPrecoTexto(value.unitPrice != null ? String(value.unitPrice).replace('.', ',') : '');
  }, [value.stayType, value.unitPrice]);

  const escolher = (tipo: StayType) => {
    onChange({ ...value, stayType: tipo, unitPrice: tipo === value.stayType ? value.unitPrice : precoPadrao(tipo, defaults) });
  };

  const opcoes = allowNormal ? OPCOES : OPCOES.filter(o => o.tipo !== 'normal');

  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="Tipo de estadia" className={cn('grid gap-2', allowNormal ? 'grid-cols-3' : 'grid-cols-2')}>
        {opcoes.map(({ tipo, titulo, dica, Icone }) => {
          const ativo = value.stayType === tipo;
          return (
            <button
              key={tipo}
              type="button"
              role="radio"
              aria-checked={ativo}
              onClick={() => escolher(tipo)}
              className={cn(
                'relative text-left rounded-lg border-2 p-2 transition-all',
                ativo ? 'border-primary bg-primary/5' : 'border-border bg-card hover:border-primary/40',
              )}
            >
              {ativo && <CheckCircle2 className="absolute top-1.5 right-1.5 w-3.5 h-3.5 text-primary" />}
              <Icone className={cn('w-4 h-4 mb-0.5', ativo ? 'text-primary' : 'text-muted-foreground')} />
              <div className="text-sm font-semibold">{titulo}</div>
              <div className="text-[11px] text-muted-foreground leading-tight">{dica}</div>
            </button>
          );
        })}
      </div>

      {especial && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="stay-price" className="text-xs">
              Valor por {value.stayType === 'pernoite' ? 'noite' : 'dia'} (R$) — deste veículo
            </Label>
            <Input
              id="stay-price"
              type="text"
              inputMode="decimal"
              value={precoTexto}
              onChange={(e) => setPrecoTexto(e.target.value)}
              onBlur={() => {
                const n = parseValorBR(precoTexto);
                onChange({ ...value, unitPrice: n ?? precoPadrao(value.stayType, defaults) });
              }}
              className="font-semibold"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="stay-customer" className="text-xs">Cliente / empresa (para o recibo)</Label>
            <Input
              id="stay-customer"
              value={value.customerName ?? ''}
              onChange={(e) => onChange({ ...value, customerName: e.target.value })}
              placeholder="Opcional"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="stay-doc" className="text-xs">CPF / CNPJ</Label>
            <Input
              id="stay-doc"
              value={value.customerDoc ?? ''}
              onChange={(e) => onChange({ ...value, customerDoc: e.target.value })}
              placeholder="Opcional"
              inputMode="numeric"
            />
          </div>
          {showNotes && (
            <div className="space-y-1">
              <Label htmlFor="stay-notes" className="text-xs">Observação</Label>
              <Input
                id="stay-notes"
                value={value.notes ?? ''}
                onChange={(e) => onChange({ ...value, notes: e.target.value })}
                placeholder="Ex.: hóspede do hotel, quarto 12"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
