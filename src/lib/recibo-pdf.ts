import type { Vehicle, ParkingSettings } from '@/types/parking';
import { dadosRecibo, ehCelular } from '@/lib/print';
import { nomeEstadia } from '@/lib/parking-utils';

/** Carrega o jsPDF só quando precisa (não pesa no carregamento do sistema). */
const carregarJsPdf = () => import('jspdf');

/** Pré-carrega o gerador (chame ao abrir telas com o botão PDF): o PDF sai na hora. */
export function preCarregarPdf(): void {
  void carregarJsPdf().catch(() => {});
}

export function nomeArquivoRecibo(v: Vehicle): string {
  const dia = (v.exitTime ?? v.entryTime).slice(0, 10);
  return `recibo-${v.plate}-${dia}.pdf`;
}

/** Gera o recibo em PDF (A5, texto de verdade: nítido e pesquisável). */
export async function gerarReciboPdf(v: Vehicle, s: ParkingSettings): Promise<Blob> {
  const { jsPDF } = await carregarJsPdf();
  const r = dadosRecibo(v, s);
  const pdf = new jsPDF({ unit: 'mm', format: 'a5', orientation: 'portrait' });
  const largura = pdf.internal.pageSize.getWidth();
  const margem = 14;
  const util = largura - margem * 2;
  const centro = largura / 2;
  let y = 16;

  const texto = (t: string, tamanho: number, opcoes: { negrito?: boolean; alinhar?: 'left' | 'center' | 'right'; x?: number } = {}) => {
    pdf.setFont('helvetica', opcoes.negrito ? 'bold' : 'normal');
    pdf.setFontSize(tamanho);
    const x = opcoes.x ?? (opcoes.alinhar === 'center' ? centro : opcoes.alinhar === 'right' ? largura - margem : margem);
    // espaço especial da moeda ("R$ 90") atrapalha o alinhamento no PDF
    pdf.text(t.replace(/\u00a0/g, ' '), x, y, { align: opcoes.alinhar ?? 'left' });
  };
  const linha = (espessura = 0.3, tracejada = true) => {
    pdf.setLineWidth(espessura);
    if (tracejada) pdf.setLineDashPattern([1.2, 1], 0); else pdf.setLineDashPattern([], 0);
    pdf.line(margem, y, largura - margem, y);
    pdf.setLineDashPattern([], 0);
  };

  // Cabeçalho do estacionamento
  texto(s.parkingName, 14, { negrito: true, alinhar: 'center' }); y += 5.5;
  for (const info of [s.parkingCNPJ && `CNPJ: ${s.parkingCNPJ}`, s.parkingAddress, s.parkingPhone && `Tel: ${s.parkingPhone}`]) {
    if (info) { texto(info, 9, { alinhar: 'center' }); y += 4.2; }
  }
  y += 1; linha(); y += 9;

  // Título + valor
  texto('RECIBO', 22, { negrito: true, alinhar: 'center' }); y += 6;
  if (r.numero) { texto(`Ticket Nº ${r.numero}`, 9, { alinhar: 'center' }); y += 4; }
  y += 2;
  pdf.setLineWidth(0.6);
  pdf.rect(margem, y, util, 12);
  y += 8.3;
  texto(r.totalTexto, 16, { negrito: true, alinhar: 'center' });
  y += 11;

  // Declaração
  const pagador = r.cliente ? `${r.cliente}${r.documento ? `, CPF/CNPJ ${r.documento}` : ''}` : '______________________________';
  const declaracao =
    `Recebemos de ${pagador} a importância de ${r.totalTexto} (${r.extenso}), referente a ${r.referente} ` +
    `do veículo ${r.placa}${v.vehicleName ? ` (${v.vehicleName})` : ''}, no período de ${r.entrada} a ${r.saida}.`;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10.5);
  const linhas = pdf.splitTextToSize(declaracao.replace(/\u00a0/g, ' '), util) as string[];
  pdf.text(linhas, margem, y, { align: 'justify', maxWidth: util });
  y += linhas.length * 5 + 3;
  linha(); y += 6;

  // Detalhes
  const detalhes: [string, string][] = [
    ['Placa', r.placa],
    ...(v.vehicleName ? [['Veículo', v.vehicleName] as [string, string]] : []),
    ['Entrada', r.entrada],
    ['Saída', r.saida],
    ...(r.especial ? [[nomeEstadia(v.stayType), r.estadiaTexto] as [string, string]] : []),
    ['Total pago', r.totalTexto],
    ...(v.notes ? [['Obs.', v.notes] as [string, string]] : []),
  ];
  for (const [rotulo, valor] of detalhes) {
    texto(`${rotulo}:`, 10.5);
    texto(valor, 10.5, { negrito: true, alinhar: 'right' });
    y += 5.6;
  }
  y += 1; linha(); y += 6;
  texto(r.data, 9.5, { alinhar: 'center' });

  // Assinatura
  y += 20;
  pdf.setLineWidth(0.5);
  pdf.line(margem + 14, y, largura - margem - 14, y);
  y += 5;
  texto(s.parkingName, 10.5, { negrito: true, alinhar: 'center' });

  pdf.setProperties({ title: `Recibo ${r.placa}`, subject: 'Recibo de estacionamento', creator: 'OmniPark' });
  return pdf.output('blob');
}

/** Gera o recibo já como arquivo (File) pronto para compartilhar/baixar. */
export async function gerarArquivoRecibo(v: Vehicle, s: ParkingSettings): Promise<File> {
  const blob = await gerarReciboPdf(v, s);
  return new File([blob], nomeArquivoRecibo(v), { type: 'application/pdf' });
}

/** O aparelho consegue compartilhar este arquivo (celular com Web Share)? */
export function podeCompartilhar(arquivo: File): boolean {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  return ehCelular() && typeof nav.share === 'function' && !!nav.canShare?.({ files: [arquivo] });
}

export type ResultadoCompartilhar =
  | { tipo: 'compartilhado' }
  | { tipo: 'cancelado' }
  | { tipo: 'recusado'; motivo: string };

/**
 * Abre o compartilhamento do celular com o PDF ANEXADO (WhatsApp, e-mail…).
 * IMPORTANTE: chame direto no toque do botão, com o arquivo JÁ gerado — o
 * Android só permite compartilhar logo após o toque; se esperar gerar o PDF
 * depois do toque, ele recusa (NotAllowedError).
 */
export async function compartilharArquivo(arquivo: File): Promise<ResultadoCompartilhar> {
  try {
    await navigator.share({ files: [arquivo], title: arquivo.name.replace(/\.pdf$/, '') });
    return { tipo: 'compartilhado' };
  } catch (e) {
    const nome = (e as Error)?.name ?? '';
    if (nome === 'AbortError') return { tipo: 'cancelado' };
    const motivo = nome === 'NotAllowedError'
      ? 'O celular não liberou o compartilhamento.'
      : `O celular recusou o compartilhamento (${nome || 'erro'}: ${(e as Error)?.message ?? ''}).`;
    return { tipo: 'recusado', motivo };
  }
}

/** Baixa o PDF (computador; no celular vai para Downloads). */
export function baixarArquivo(arquivo: File): void {
  const url = URL.createObjectURL(arquivo);
  const a = document.createElement('a');
  a.href = url;
  a.download = arquivo.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
