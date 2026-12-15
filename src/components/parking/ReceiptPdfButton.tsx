import { useEffect, useState } from 'react';
import { Vehicle, ParkingSettings } from '@/types/parking';
import { Button, type ButtonProps } from '@/components/ui/button';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/hooks/use-toast';
import { compartilharRecibo, compartilharArquivo, preCarregarPdf } from '@/lib/recibo-pdf';
import { Share2, Loader2 } from 'lucide-react';

interface ReceiptPdfButtonProps {
  vehicle: Vehicle;
  settings: ParkingSettings;
  size?: ButtonProps['size'];
  variant?: ButtonProps['variant'];
  className?: string;
  /** Só o ícone (para tabelas). */
  iconOnly?: boolean;
}

/**
 * Recibo em PDF: no celular abre o compartilhamento (WhatsApp, e-mail…) com o
 * arquivo anexado; no computador baixa o PDF.
 */
export function ReceiptPdfButton({ vehicle, settings, size = 'sm', variant = 'outline', className, iconOnly }: ReceiptPdfButtonProps) {
  const { toast } = useToast();
  const [gerando, setGerando] = useState(false);

  // Deixa o gerador pronto: o compartilhamento precisa acontecer logo após o toque
  useEffect(() => { preCarregarPdf(); }, []);

  const gerar = async () => {
    setGerando(true);
    try {
      const { resultado, arquivo } = await compartilharRecibo(vehicle, settings);
      if (resultado === 'baixado') {
        toast({ title: 'Recibo em PDF baixado', description: arquivo.name });
      } else if (resultado === 'precisa-toque') {
        toast({
          title: 'Recibo em PDF pronto',
          description: 'Toque em Compartilhar para enviar.',
          duration: 30_000,
          action: (
            <ToastAction altText="Compartilhar recibo" onClick={() => { void compartilharArquivo(arquivo); }}>
              Compartilhar
            </ToastAction>
          ),
        });
      }
    } catch (e) {
      toast({ title: 'Não foi possível gerar o PDF', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setGerando(false);
    }
  };

  const Icone = gerando ? Loader2 : Share2;
  return (
    <Button
      type="button"
      size={iconOnly ? 'icon' : size}
      variant={variant}
      className={className}
      onClick={gerar}
      disabled={gerando}
      title="Recibo em PDF (compartilhar no celular / baixar no computador)"
      aria-label="Recibo em PDF"
    >
      <Icone className={`w-3.5 h-3.5 ${iconOnly ? '' : 'mr-1'} ${gerando ? 'animate-spin' : ''}`} />
      {!iconOnly && 'PDF'}
    </Button>
  );
}
