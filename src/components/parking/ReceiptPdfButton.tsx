import { useEffect, useRef, useState } from 'react';
import { Vehicle, ParkingSettings } from '@/types/parking';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import {
  gerarArquivoRecibo, podeCompartilhar, compartilharArquivo, baixarArquivo, preCarregarPdf,
} from '@/lib/recibo-pdf';
import { ehCelular } from '@/lib/print';
import { Share2, Loader2, Download, FileText } from 'lucide-react';

interface ReceiptPdfButtonProps {
  vehicle: Vehicle;
  settings: ParkingSettings;
  size?: ButtonProps['size'];
  variant?: ButtonProps['variant'];
  className?: string;
  /** Só o ícone (para tabelas). */
  iconOnly?: boolean;
  /** Gera o PDF assim que o botão aparece (ex.: tela de saída) — compartilha na hora. */
  prepare?: boolean;
}

/**
 * Recibo em PDF.
 * - Computador: baixa o arquivo.
 * - Celular: abre o compartilhamento (WhatsApp, e-mail…) com o PDF anexado.
 *   O Android só permite compartilhar logo após o toque. Por isso o PDF fica
 *   guardado depois de gerado: se ele ainda não estava pronto no 1º toque,
 *   abre uma janela "Recibo em PDF pronto" com um botão Compartilhar (toque
 *   novo, com o arquivo já pronto) e a opção Baixar PDF.
 */
export function ReceiptPdfButton({ vehicle, settings, size = 'sm', variant = 'outline', className, iconOnly, prepare }: ReceiptPdfButtonProps) {
  const { toast } = useToast();
  const [gerando, setGerando] = useState(false);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [janela, setJanela] = useState(false);
  const [motivo, setMotivo] = useState<string | null>(null);
  const chave = `${vehicle.id}|${vehicle.amountPaid}|${vehicle.exitTime}|${vehicle.customerName}`;
  const chaveAtual = useRef(chave);

  // Dados do recibo mudaram: descarta o PDF guardado
  useEffect(() => { chaveAtual.current = chave; setArquivo(null); }, [chave]);

  useEffect(() => {
    preCarregarPdf();
    if (!prepare) return;
    let vivo = true;
    gerarArquivoRecibo(vehicle, settings).then(f => { if (vivo) setArquivo(f); }).catch(() => {});
    return () => { vivo = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepare, chave]);

  const compartilharAgora = async (f: File) => {
    const r = await compartilharArquivo(f);
    if (r.tipo === 'recusado') { setMotivo(r.motivo); setJanela(true); }
    else { setJanela(false); setMotivo(null); }
  };

  const tocar = async () => {
    // Já pronto: compartilha direto no toque (sem espera → o Android aceita)
    if (arquivo) {
      if (podeCompartilhar(arquivo)) { void compartilharAgora(arquivo); return; }
      baixarArquivo(arquivo);
      toast({ title: 'Recibo em PDF baixado', description: arquivo.name });
      return;
    }
    setGerando(true);
    try {
      const f = await gerarArquivoRecibo(vehicle, settings);
      if (chaveAtual.current === chave) setArquivo(f);
      if (ehCelular() && podeCompartilhar(f)) {
        // O toque pode ter "vencido" enquanto o PDF era gerado: tenta, e se o
        // celular recusar, a janela oferece um toque novo com o PDF pronto.
        const r = await compartilharArquivo(f);
        if (r.tipo === 'recusado') { setMotivo(null); setJanela(true); }
      } else {
        baixarArquivo(f);
        toast({ title: 'Recibo em PDF baixado', description: f.name });
      }
    } catch (e) {
      toast({ title: 'Não foi possível gerar o PDF', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setGerando(false);
    }
  };

  const Icone = gerando ? Loader2 : Share2;
  return (
    <>
      <Button
        type="button"
        size={iconOnly ? 'icon' : size}
        variant={variant}
        className={className}
        onClick={tocar}
        disabled={gerando}
        title="Recibo em PDF (compartilhar no celular / baixar no computador)"
        aria-label="Recibo em PDF"
      >
        <Icone className={`w-3.5 h-3.5 ${iconOnly ? '' : 'mr-1'} ${gerando ? 'animate-spin' : ''}`} />
        {!iconOnly && 'PDF'}
      </Button>

      <Dialog open={janela} onOpenChange={setJanela}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-primary" />
              Recibo em PDF pronto
            </DialogTitle>
            <DialogDescription>
              {arquivo?.name}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Button
              type="button"
              size="lg"
              className="w-full text-base"
              disabled={!arquivo}
              onClick={() => { if (arquivo) void compartilharAgora(arquivo); }}
            >
              <Share2 className="w-5 h-5 mr-2" />
              Compartilhar (WhatsApp, e-mail…)
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              className="w-full text-base"
              disabled={!arquivo}
              onClick={() => {
                if (!arquivo) return;
                baixarArquivo(arquivo);
                setJanela(false);
                toast({ title: 'Recibo baixado', description: 'Está em Downloads: abra e compartilhe por lá.' });
              }}
            >
              <Download className="w-5 h-5 mr-2" />
              Baixar PDF
            </Button>
            {motivo && (
              <p className="text-xs text-destructive">
                {motivo} Use “Baixar PDF” e envie o arquivo pela pasta Downloads.
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
