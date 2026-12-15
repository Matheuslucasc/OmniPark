import { PricingSettings, StayType } from '@/types/parking';

export function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

export function isToday(date: Date): boolean {
  const today = new Date();
  return (
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear()
  );
}

/** Completa campos ausentes (dados antigos do localStorage/banco sem modo de cobrança). */
export function normalizePricing(p: Partial<PricingSettings> | undefined, fallback: PricingSettings): PricingSettings {
  const merged = { ...fallback, ...(p ?? {}) };
  return {
    ...merged,
    chargeMode: merged.chargeMode === 'fixed' ? 'fixed' : 'hourly',
    fixedPrice: Number.isFinite(merged.fixedPrice) ? merged.fixedPrice : fallback.fixedPrice,
  };
}

/** Resumo curto da tarifa para exibir em cards (ex: "Valor fixo: R$ 20,00"). */
export function describePricing(p: PricingSettings): string[] {
  if (p.chargeMode === 'fixed') {
    return [`Valor fixo: ${formatCurrency(p.fixedPrice)}`];
  }
  const parts = [
    `1ª hora: ${formatCurrency(p.firstHourPrice)}`,
    `Adic.: ${formatCurrency(p.additionalHourPrice)}`,
    `Máx.: ${formatCurrency(p.dailyMaxPrice)}`,
  ];
  if (p.toleranceMinutes > 0) parts.push(`Tolerância: ${p.toleranceMinutes}min`);
  return parts;
}

/** Formata o número do ticket diário: 1 -> "001". Vazio se não houver número. */
export function formatTicket(n?: number): string {
  return n != null ? String(n).padStart(3, '0') : '';
}

export function calculateParkingFee(
  entryTime: Date,
  exitTime: Date,
  pricing: PricingSettings
): number {
  // Modo evento: valor fixo independente do tempo de permanência
  if (pricing.chargeMode === 'fixed') {
    return Math.max(0, pricing.fixedPrice || 0);
  }

  const diffMinutes = Math.floor((exitTime.getTime() - entryTime.getTime()) / 60000);

  // Dentro da tolerância (ou relógio inconsistente): não cobra
  if (diffMinutes <= pricing.toleranceMinutes) return 0;

  // O "valor máximo diário" vale para CADA período de 24h: cada dia completo
  // custa no máximo uma diária, e o restante é cobrado pela tabela por hora.
  const DIA = 24 * 60;
  const diasCompletos = Math.floor(diffMinutes / DIA);
  const restante = diffMinutes - diasCompletos * DIA;

  const total = diasCompletos > 0
    ? diasCompletos * pricing.dailyMaxPrice + (restante > 0 ? cobrancaPorHora(restante, pricing) : 0)
    : cobrancaPorHora(diffMinutes - pricing.toleranceMinutes, pricing);

  // Valor cheio (sem centavos) — evita cobranças como R$ 10,42.
  return Math.round(total);
}

/**
 * Cobrança por hora de um período de até 24h, já limitada à diária máxima.
 * Regra de arredondamento: o excedente de uma hora só é cobrado como hora cheia
 * a partir de `roundUpMinutes`; abaixo disso, não cobra nada a mais.
 */
function cobrancaPorHora(minutos: number, pricing: PricingSettings): number {
  const horasCheias = Math.floor(minutos / 60);
  const resto = minutos % 60;
  const arredondaParaCima = resto > 0 && resto >= pricing.roundUpMinutes;
  const horas = Math.max(1, arredondaParaCima ? horasCheias + 1 : horasCheias);
  const valor = pricing.firstHourPrice + (horas - 1) * pricing.additionalHourPrice;
  return Math.min(valor, pricing.dailyMaxPrice);
}

export function formatDuration(entryTime: Date, exitTime?: Date): string {
  const end = exitTime || new Date();
  const diffMs = end.getTime() - entryTime.getTime();
  
  const hours = Math.floor(diffMs / (1000 * 60 * 60));
  const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));

  if (hours === 0) {
    return `${minutes}min`;
  }
  
  return `${hours}h ${minutes}min`;
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

export function isValidPlate(plate: string): boolean {
  // Exige os 7 caracteres: formato antigo (ABC1234) ou Mercosul (ABC1D23)
  return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(plate.toUpperCase());
}

export function formatPlate(plate: string): string {
  // Handle both old (AAA-1234) and Mercosul (AAA1A23) formats
  const clean = plate.toUpperCase().replace(/[^A-Z0-9]/g, '');
  
  if (clean.length === 7) {
    // Old format: AAA-1234
    if (/^[A-Z]{3}[0-9]{4}$/.test(clean)) {
      return `${clean.slice(0, 3)}-${clean.slice(3)}`;
    }
    // Mercosul format: AAA1A23
    return clean;
  }
  
  return clean;
}

export function formatDateTime(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(d);
}

export function formatDate(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
  }).format(d);
}

export function formatTime(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('pt-BR', {
    timeStyle: 'short',
  }).format(d);
}

// ── Pernoite e diária ─────────────────────────────────────────────────────────

/**
 * Quantas vezes a estadia passou pelo horário de virada (padrão 00:00).
 * Ex.: entra seg 20h, sai qua 9h com virada 00:00 → passou 2 vezes.
 */
export function contarViradas(entrada: Date, saida: Date, corte = '00:00'): number {
  const [h, m] = corte.split(':').map(n => parseInt(n, 10));
  const hora = Number.isFinite(h) ? h : 0;
  const minuto = Number.isFinite(m) ? m : 0;
  const virada = new Date(entrada);
  virada.setHours(hora, minuto, 0, 0);
  if (virada.getTime() <= entrada.getTime()) virada.setDate(virada.getDate() + 1);
  let n = 0;
  while (virada.getTime() <= saida.getTime()) {
    n++;
    virada.setDate(virada.getDate() + 1);
  }
  return n;
}

/**
 * Unidades cobradas numa estadia especial:
 * - pernoite: 1 noite a cada virada (mínimo 1);
 * - diária: 1 por dia de calendário em que ficou no pátio (viradas + 1).
 */
export function contarUnidades(tipo: StayType, entrada: Date, saida: Date, corte = '00:00'): number {
  const viradas = contarViradas(entrada, saida, corte);
  return tipo === 'diaria' ? viradas + 1 : Math.max(1, viradas);
}

/** Valor de uma estadia especial: unidades × valor unitário do veículo. */
export function calcularEstadia(
  tipo: StayType, entrada: Date, saida: Date, valorUnitario: number, corte = '00:00',
): { unidades: number; total: number } {
  const unidades = contarUnidades(tipo, entrada, saida, corte);
  return { unidades, total: Math.round(unidades * (valorUnitario || 0) * 100) / 100 };
}

export function nomeEstadia(tipo?: StayType): string {
  return tipo === 'pernoite' ? 'Pernoite' : tipo === 'diaria' ? 'Diária' : 'Normal';
}

/** "1 noite", "3 noites", "1 diária", "2 diárias". */
export function descreverUnidades(tipo: StayType | undefined, n: number): string {
  if (tipo === 'diaria') return `${n} ${n === 1 ? 'diária' : 'diárias'}`;
  return `${n} ${n === 1 ? 'noite' : 'noites'}`;
}

const UNIDADES = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'];
const DEZ_A_DEZENOVE = ['dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DEZENAS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CENTENAS = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];

function ate999(n: number): string {
  if (n === 0) return '';
  if (n === 100) return 'cem';
  const c = Math.floor(n / 100), r = n % 100, d = Math.floor(r / 10), u = r % 10;
  const partes: string[] = [];
  if (c) partes.push(CENTENAS[c]);
  if (r >= 10 && r < 20) partes.push(DEZ_A_DEZENOVE[r - 10]);
  else {
    if (d) partes.push(DEZENAS[d]);
    if (u) partes.push(UNIDADES[u]);
  }
  return partes.join(' e ');
}

function inteiroPorExtenso(n: number): string {
  if (n === 0) return 'zero';
  const milhoes = Math.floor(n / 1_000_000), milhares = Math.floor((n % 1_000_000) / 1000), resto = n % 1000;
  const grupos: string[] = [];
  if (milhoes) grupos.push(`${ate999(milhoes)} ${milhoes === 1 ? 'milhão' : 'milhões'}`);
  if (milhares) grupos.push(milhares === 1 ? 'mil' : `${ate999(milhares)} mil`);
  if (resto) grupos.push(ate999(resto));
  // "mil e cinco", "mil e duzentos", mas "mil duzentos e cinquenta"
  if (grupos.length > 1 && resto && (resto < 100 || resto % 100 === 0)) {
    const ultimo = grupos.pop()!;
    return `${grupos.join(' ')} e ${ultimo}`;
  }
  return grupos.join(' ');
}

/** Valor em reais por extenso, para recibos. Ex.: 25.5 → "vinte e cinco reais e cinquenta centavos". */
export function valorPorExtenso(valor: number): string {
  const centavosTotais = Math.round(Math.max(0, valor) * 100);
  const reais = Math.floor(centavosTotais / 100), centavos = centavosTotais % 100;
  const partes: string[] = [];
  if (reais > 0 || centavos === 0) {
    const sufixo = reais === 1 ? 'real' : (reais >= 1_000_000 && reais % 1_000_000 === 0 ? 'de reais' : 'reais');
    partes.push(`${inteiroPorExtenso(reais)} ${sufixo}`);
  }
  if (centavos > 0) partes.push(`${inteiroPorExtenso(centavos)} ${centavos === 1 ? 'centavo' : 'centavos'}`);
  return partes.join(' e ');
}

/**
 * Converte o valor digitado pelo operador em número com centavos.
 * Aceita "25", "25,50", "25.50", "1.234,56" e "R$ 30". Inválido → null.
 */
export function parseValorBR(texto: string): number | null {
  let t = texto.replace(/[^\d,.]/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); // vírgula decimal, ponto de milhar
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100; // mantém os centavos (não arredonda para real cheio)
}

/** ISO → valor de <input type="datetime-local"> no horário local ("2026-12-08T19:30"). */
export function paraDatetimeLocal(iso: string | Date): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Valor de <input type="datetime-local"> (horário local) → ISO. Vazio/inválido → undefined. */
export function deDatetimeLocal(valor: string): string | undefined {
  if (!valor) return undefined;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}
