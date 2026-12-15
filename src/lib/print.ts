import type { PrintSettings, PaperSize, PrintContrast, Vehicle, ParkingSettings } from '@/types/parking';
import { formatDateTime, formatTicket, formatPlate, formatCurrency, valorPorExtenso, descreverUnidades, nomeEstadia, contarUnidades } from '@/lib/parking-utils';

const paperCss: Record<PaperSize, string> = {
  a4:         '@page { size: A4; margin: 15mm; }',
  thermal80:  '@page { size: 80mm auto; margin: 3mm; }',
  thermal58:  '@page { size: 58mm auto; margin: 2mm; }',
};

const paperWidth: Record<PaperSize, string> = {
  a4:        '190mm',
  thermal80: '72mm',
  thermal58: '52mm',
};

// Espessura do texto. A impressora térmica não tem tons de cinza: traço fino
// ou cinza sai fraco/pontilhado. "forte" engrossa o traço com negrito + contorno.
const contrastCss: Record<PrintContrast, string> = {
  normal: 'font-weight: 400;',
  forte:  'font-weight: 700; -webkit-text-stroke: 0.25px #000;',
  extra:  'font-weight: 900; -webkit-text-stroke: 0.6px #000;',
};

/**
 * Celular/tablet: os navegadores móveis (Chrome Android, Safari iOS) ignoram o
 * print() de um iframe escondido — clicar em imprimir não fazia nada.
 */
export function ehCelular(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/**
 * No celular, abre o ticket/recibo numa aba própria que chama a impressão do
 * aparelho (dá para imprimir, salvar em PDF ou compartilhar). A aba tem botões
 * "Imprimir" e "Fechar" caso a janela de impressão não abra sozinha.
 * Retorna false se o navegador bloquear a aba nova.
 */
function imprimirEmNovaAba(fullHtml: string): boolean {
  const barra = `
  <style>
    @media screen {
      html { background: #e5e7eb; }
      body { margin: 0 auto !important; padding: 12px; background: #fff; box-shadow: 0 1px 6px rgba(0,0,0,.2); }
      .omni-barra { position: sticky; top: 0; display: flex; gap: 8px; padding: 8px 0 12px; background: #fff; }
      .omni-barra button { flex: 1; font: 700 16px Arial, sans-serif; padding: 12px; border-radius: 8px; border: 2px solid #000; background: #fff; }
      .omni-barra button.principal { background: #000; color: #fff !important; }
    }
      .omni-barra-dica { font: 12px Arial, sans-serif; margin: 0 0 10px; color: #333 !important; }
    @media print { .omni-barra, .omni-barra-dica { display: none !important; } }
  </style>`;
  const script = `<script>
    function imprimir() { try { window.print(); } catch (e) {} }
    window.addEventListener('load', function () { setTimeout(imprimir, 400); });
  </script>`;
  const doc = fullHtml
    .replace('</head>', `<meta name="viewport" content="width=device-width, initial-scale=1" />${barra}</head>`)
    .replace('<body>', `<body><div class="omni-barra"><button class="principal" onclick="imprimir()">Imprimir</button><button onclick="window.close(); history.back();">Fechar</button></div><p class="omni-barra-dica">Para enviar ao cliente, volte ao sistema e use o botão <b>PDF</b> (compartilhar daqui envia só um link).</p>`)
    .replace('</body>', `${script}</body>`);
  const url = URL.createObjectURL(new Blob([doc], { type: 'text/html;charset=utf-8' }));
  const aba = window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
  return !!aba;
}

export function printHtml(html: string, printSettings: PrintSettings): void {
  const { paperSize, fontSize } = printSettings;
  const contrast = printSettings.contrast ?? 'forte';

  const fullHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    ${paperCss[paperSize]}
    * { box-sizing: border-box; margin: 0; padding: 0; color: #000;
        -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body {
      /* Fonte sem serifa de traço grosso (Courier New era fina demais na térmica) */
      font-family: Arial, Helvetica, 'Liberation Sans', sans-serif;
      font-size: ${fontSize}pt;
      line-height: 1.25;
      width: ${paperWidth[paperSize]};
      background: #fff;
      ${contrastCss[contrast]}
    }
    .center  { text-align: center; }
    .bold    { font-weight: bold; }
    .large   { font-size: ${fontSize + 4}pt; }
    .xlarge  { font-size: ${fontSize + 10}pt; letter-spacing: 3px; font-weight: 900; }
    .divider { border-top: 2px dashed #000; margin: 6px 0; }
    .row     { display: flex; justify-content: space-between; margin: 3px 0; }
    /* Texto menor também em PRETO (cinza sai pontilhado/fraco na térmica) */
    .small   { font-size: ${Math.max(fontSize - 2, 8)}pt; }
    /* Total com borda grossa: antes era letra branca em fundo preto, que some
       se o navegador não imprimir fundos */
    .total   { font-size: ${fontSize + 6}pt; font-weight: 900; text-align: center;
               margin: 8px 0; padding: 6px; border: 3px solid #000; }
    /* Nome/modelo do veículo em destaque (logo abaixo da placa) */
    .vehicle { font-size: ${fontSize + 6}pt; font-weight: bold; text-align: center;
               text-transform: uppercase; border: 2px solid #000; border-radius: 4px;
               padding: 4px 6px; margin: 6px 0 2px; word-break: break-word; }
    /* Vários tickets num só trabalho de impressão: um por página (corte) */
    .ticket-break { break-after: page; page-break-after: always; }
  </style>
</head>
<body>${html}</body>
</html>`;

  // Celular: aba própria (o print() de iframe escondido não funciona lá)
  if (ehCelular() && imprimirEmNovaAba(fullHtml)) return;

  // Computador: iframe invisível para não abrir nova aba.
  // IMPORTANTE: o iframe precisa ter a LARGURA REAL do papel. Se ficar com 1px,
  // o Chrome renderiza o conteúdo espremido e a impressora recebe um job em
  // branco (o papel é cortado mas nada é escrito). Mantemos visualmente oculto
  // jogando para fora da tela, mas com largura/altura reais.
  const iframe = document.createElement('iframe');
  iframe.style.cssText =
    'position:fixed;right:0;bottom:0;width:80mm;height:200mm;border:0;opacity:0;pointer-events:none;z-index:-1;';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
  if (!doc) { document.body.removeChild(iframe); return; }

  doc.open();
  doc.write(fullHtml);
  doc.close();

  const win = iframe.contentWindow;
  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    setTimeout(() => { try { document.body.removeChild(iframe); } catch { /* já removido */ } }, 500);
  };

  const doprint = () => {
    // Espera o layout/fontes estabilizarem antes de imprimir, senão o job
    // pode sair em branco.
    win?.requestAnimationFrame(() => {
      setTimeout(() => {
        try {
          win.onafterprint = cleanup;
          win.focus();
          win.print();
        } finally {
          // Fallback caso onafterprint não dispare (alguns drivers/navegadores)
          setTimeout(cleanup, 3000);
        }
      }, 150);
    });
  };

  if (doc.readyState === 'complete') {
    doprint();
  } else {
    iframe.onload = doprint;
  }
}

// ── Templates de ticket ───────────────────────────────────────────────────────

/** Escapa texto digitado pelo operador antes de colocar no HTML do ticket. */
function esc(v: string | undefined): string {
  return (v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

export interface EntryTicketData {
  plate: string;
  vehicleName?: string;
  entryTime: string;
  id: string;
  ticketNumber?: string; // nº diário formatado (ex.: "001")
  parkingName: string;
  parkingAddress?: string;
  parkingPhone?: string;
  ticketObservation?: string;
  /** Quando definido (modo valor fixo), imprime o valor a pagar na saída. */
  fixedPrice?: number;
  /** Pernoite/diária: ex. "PERNOITE · R$ 40,00 por noite" e o cliente. */
  stayLine?: string;
  customerName?: string;
}

export interface ExitReceiptData extends EntryTicketData {
  exitTime: string;
  duration: string;
  amountPaid: number;
}

export function buildEntryTicketHtml(d: EntryTicketData): string {
  return `
    <div class="center bold large">${esc(d.parkingName)}</div>
    ${d.parkingAddress ? `<div class="center small">${esc(d.parkingAddress)}</div>` : ''}
    ${d.parkingPhone   ? `<div class="center small">Tel: ${esc(d.parkingPhone)}</div>` : ''}
    <div class="center small">TICKET DE ENTRADA</div>
    ${d.ticketNumber ? `<div class="center large bold">Nº ${d.ticketNumber}</div>` : ''}
    <div class="divider"></div>
    <div class="center xlarge bold">${d.plate}</div>
    ${d.vehicleName ? `<div class="vehicle">${esc(d.vehicleName)}</div>` : ''}
    <div class="divider"></div>
    <div class="row"><span>Entrada:</span><span class="bold">${d.entryTime}</span></div>
    ${d.stayLine ? `<div class="center bold large" style="border:2px solid #000;padding:3px;margin:4px 0">${esc(d.stayLine)}</div>` : ''}
    ${d.customerName ? `<div class="row"><span>Cliente:</span><span class="bold">${esc(d.customerName)}</span></div>` : ''}
    ${d.fixedPrice != null && !d.stayLine ? `<div class="row"><span>Valor (fixo):</span><span class="bold">${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(d.fixedPrice)}</span></div><div class="center small">Pagamento na saída</div>` : ''}
    ${d.ticketObservation ? `<div class="divider"></div><div class="center small">${esc(d.ticketObservation)}</div>` : ''}
    <div class="divider"></div>
    <div class="center small">Guarde este ticket</div>
    ${d.ticketNumber ? `<div class="center small">Ticket Nº ${d.ticketNumber}</div>` : ''}
    <div class="center small">ID: ${d.id.slice(0, 8)}</div>
  `;
}

export function buildExitReceiptHtml(d: ExitReceiptData): string {
  const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(d.amountPaid);
  return `
    <div class="center bold large">${esc(d.parkingName)}</div>
    ${d.parkingAddress ? `<div class="center small">${esc(d.parkingAddress)}</div>` : ''}
    ${d.parkingPhone   ? `<div class="center small">Tel: ${esc(d.parkingPhone)}</div>` : ''}
    <div class="center small">COMPROVANTE DE SAÍDA</div>
    ${d.ticketNumber ? `<div class="center large bold">Nº ${d.ticketNumber}</div>` : ''}
    <div class="divider"></div>
    <div class="center xlarge bold">${d.plate}</div>
    ${d.vehicleName ? `<div class="vehicle">${esc(d.vehicleName)}</div>` : ''}
    <div class="divider"></div>
    <div class="row"><span>Entrada:</span><span class="bold">${d.entryTime}</span></div>
    <div class="row"><span>Saída:</span><span class="bold">${d.exitTime}</span></div>
    <div class="row"><span>Permanência:</span><span class="bold">${d.duration}</span></div>
    <div class="total">TOTAL: ${brl}</div>
    ${d.ticketObservation ? `<div class="divider"></div><div class="center small">${esc(d.ticketObservation)}</div>` : ''}
    <div class="divider"></div>
    <div class="center small">Obrigado pela preferência!</div>
  `;
}

function entryTicketFor(v: Vehicle, s: ParkingSettings): string {
  return buildEntryTicketHtml({
    plate:             v.plate,
    vehicleName:       v.vehicleName,
    entryTime:         formatDateTime(v.entryTime),
    id:                v.id,
    ticketNumber:      formatTicket(v.dailyTicket),
    parkingName:       s.parkingName,
    parkingAddress:    s.parkingAddress,
    parkingPhone:      s.parkingPhone,
    ticketObservation: s.ticketObservation,
    fixedPrice:        s.pricing.chargeMode === 'fixed' ? s.pricing.fixedPrice : undefined,
    stayLine:          v.stayType === 'pernoite' || v.stayType === 'diaria'
      ? `${nomeEstadia(v.stayType).toUpperCase()} · ${formatCurrency(v.unitPrice ?? 0)} por ${v.stayType === 'pernoite' ? 'noite' : 'dia'}`
      : undefined,
    customerName:      v.customerName,
  });
}

/** Imprime (ou reimprime) o ticket de entrada de um veículo — usado em qualquer aparelho. */
export function printEntryTicket(v: Vehicle, s: ParkingSettings): void {
  printEntryTickets([v], s);
}

/**
 * Imprime vários tickets de entrada num único trabalho (uma janela de impressão),
 * um por página — na térmica, o driver corta entre eles.
 */
export function printEntryTickets(vs: Vehicle[], s: ParkingSettings): void {
  if (vs.length === 0) return;
  const html = vs
    .map((v, i) => (i < vs.length - 1 ? `<div class="ticket-break">${entryTicketFor(v, s)}</div>` : entryTicketFor(v, s)))
    .join('');
  printHtml(html, s.print);
}

// ── Recibo (empresas) ─────────────────────────────────────────────────────────

/**
 * Recibo de pagamento: para empresas/clientes que precisam comprovar a despesa.
 * Funciona para qualquer saída; em pernoite/diária detalha noites/diárias.
 */
/** Conteúdo do recibo (o mesmo no papel e no PDF). */
export function dadosRecibo(v: Vehicle, s: ParkingSettings) {
  const total = v.amountPaid ?? 0;
  const especial = v.stayType === 'pernoite' || v.stayType === 'diaria';
  const unidades = especial
    ? (v.units ?? (v.exitTime ? contarUnidades(v.stayType!, new Date(v.entryTime), new Date(v.exitTime), s.stays.cutoff) : 1))
    : 0;
  return {
    total,
    totalTexto: formatCurrency(total),
    extenso: valorPorExtenso(total),
    entrada: formatDateTime(v.entryTime),
    saida: v.exitTime ? formatDateTime(v.exitTime) : '',
    especial,
    unidades,
    estadiaTexto: especial ? `${descreverUnidades(v.stayType, unidades)} × ${formatCurrency(v.unitPrice ?? 0)}` : '',
    referente: especial
      ? `${descreverUnidades(v.stayType, unidades)} de estacionamento (${nomeEstadia(v.stayType).toLowerCase()})`
      : 'estacionamento de veículo',
    numero: formatTicket(v.dailyTicket),
    cliente: v.customerName?.trim() || '',
    documento: v.customerDoc?.trim() || '',
    placa: formatPlate(v.plate),
    data: new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' }).format(v.exitTime ? new Date(v.exitTime) : new Date()),
  };
}

export function buildReceiptHtml(v: Vehicle, s: ParkingSettings, formato: 'termica' | 'a4'): string {
  const r = dadosRecibo(v, s);
  const { total, entrada, saida, especial, unidades, referente, numero } = r;
  const pagador = r.cliente
    ? `${esc(r.cliente)}${r.documento ? `, CPF/CNPJ ${esc(r.documento)}` : ''}`
    : '______________________________';
  const cidadeData = r.data;
  const a4 = formato === 'a4';
  const estilo = a4 ? 'font-size:12pt;line-height:1.6' : '';
  return `
    <div style="${estilo}">
      <div class="center bold large">${esc(s.parkingName)}</div>
      ${s.parkingCNPJ ? `<div class="center small">CNPJ: ${esc(s.parkingCNPJ)}</div>` : ''}
      ${s.parkingAddress ? `<div class="center small">${esc(s.parkingAddress)}</div>` : ''}
      ${s.parkingPhone ? `<div class="center small">Tel: ${esc(s.parkingPhone)}</div>` : ''}
      <div class="divider"></div>
      <div class="center xlarge" style="letter-spacing:2px">RECIBO</div>
      ${numero ? `<div class="center small">Ticket Nº ${numero}</div>` : ''}
      <div class="total">${formatCurrency(total)}</div>
      <p style="margin:6px 0;text-align:${a4 ? 'justify' : 'left'}">
        Recebemos de <b>${pagador}</b> a importância de <b>${formatCurrency(total)}</b>
        (${esc(valorPorExtenso(total))}), referente a ${esc(referente)} do veículo
        <b>${esc(formatPlate(v.plate))}</b>${v.vehicleName ? ` (${esc(v.vehicleName)})` : ''},
        no período de ${entrada} a ${saida}.
      </p>
      <div class="divider"></div>
      <div class="row"><span>Placa:</span><span class="bold">${esc(formatPlate(v.plate))}</span></div>
      ${v.vehicleName ? `<div class="row"><span>Veículo:</span><span class="bold">${esc(v.vehicleName)}</span></div>` : ''}
      <div class="row"><span>Entrada:</span><span class="bold">${entrada}</span></div>
      <div class="row"><span>Saída:</span><span class="bold">${saida}</span></div>
      ${especial ? `<div class="row"><span>${esc(nomeEstadia(v.stayType))}:</span><span class="bold">${descreverUnidades(v.stayType, unidades)} × ${formatCurrency(v.unitPrice ?? 0)}</span></div>` : ''}
      <div class="row"><span>Total pago:</span><span class="bold">${formatCurrency(total)}</span></div>
      ${v.notes ? `<div class="row"><span>Obs.:</span><span>${esc(v.notes)}</span></div>` : ''}
      <div class="divider"></div>
      <div class="center small">${esc(cidadeData)}</div>
      <div style="margin-top:${a4 ? '48px' : '28px'};border-top:2px solid #000;text-align:center;padding-top:3px">
        ${esc(s.parkingName)}
      </div>
    </div>
  `;
}

/** Imprime o recibo na térmica (configuração do aparelho) ou em folha A4. */
export function printReceipt(v: Vehicle, s: ParkingSettings, formato: 'termica' | 'a4'): void {
  const print = formato === 'a4'
    ? { ...s.print, paperSize: 'a4' as const, fontSize: 12 }
    : s.print;
  printHtml(buildReceiptHtml(v, s, formato), print);
}
