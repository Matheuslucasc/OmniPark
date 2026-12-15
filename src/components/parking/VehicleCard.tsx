import { Vehicle } from '@/types/parking';
import { formatDateTime, formatDuration, formatPlate, formatTicket, nomeEstadia } from '@/lib/parking-utils';
import { Clock, LogOut, Printer, Car, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface VehicleCardProps {
  vehicle: Vehicle;
  onExit?: (vehicle: Vehicle) => void;
  onPrint?: (vehicle: Vehicle) => void;
  compact?: boolean;
}

export function VehicleCard({ vehicle, onExit, onPrint, compact = false }: VehicleCardProps) {
  const entryDate = new Date(vehicle.entryTime);
  const duration = formatDuration(entryDate);

  if (compact) {
    return (
      <div className="flex items-center justify-between p-3 bg-card rounded-lg border border-border hover:border-primary/30 transition-all">
        <div className="flex items-center gap-3">
          <div>
            <div className="font-mono font-bold text-lg tracking-wider">
              {formatPlate(vehicle.plate)}
            </div>
            {vehicle.vehicleName && (
              <div className="text-sm font-semibold text-primary flex items-center gap-1">
                <Car className="w-3.5 h-3.5 shrink-0" />
                {vehicle.vehicleName}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1 text-sm text-muted-foreground">
            <Clock className="w-3 h-3" />
            {duration}
          </div>
        </div>
        {onExit && (
          <Button 
            size="sm" 
            variant="outline"
            onClick={() => onExit(vehicle)}
          >
            <LogOut className="w-4 h-4" />
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="p-4 bg-card rounded-xl border-2 border-border hover:border-primary/30 transition-all hover:shadow-md">
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="min-w-0">
          {vehicle.dailyTicket != null && (
            <div className="text-xs font-semibold text-primary mb-0.5">Nº {formatTicket(vehicle.dailyTicket)}</div>
          )}
          <div className="font-mono font-bold text-2xl tracking-wider">
            {formatPlate(vehicle.plate)}
          </div>
          {vehicle.vehicleName && (
            <div className="mt-2 inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-md bg-primary/10 text-primary font-semibold text-base">
              <Car className="w-4 h-4 shrink-0" />
              <span className="truncate">{vehicle.vehicleName}</span>
            </div>
          )}
        </div>
        <div 
          className={cn(
            "px-2 py-1 rounded-full text-xs font-medium",
            vehicle.status === 'parked' 
              ? "bg-success/20 text-success" 
              : "bg-muted text-muted-foreground"
          )}
        >
          {vehicle.status === 'parked' ? 'Estacionado' : 'Saiu'}
        </div>
      </div>
      {(vehicle.stayType === 'pernoite' || vehicle.stayType === 'diaria') && (
        <div className="-mt-1 mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary text-primary-foreground text-xs font-semibold">
            {vehicle.stayType === 'pernoite' ? <Moon className="w-3 h-3" /> : <Sun className="w-3 h-3" />}
            {nomeEstadia(vehicle.stayType)}
          </span>
          {vehicle.customerName && <span className="text-muted-foreground truncate">{vehicle.customerName}</span>}
        </div>
      )}

      <div className="space-y-2 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Entrada:</span>
          <span className="font-medium">{formatDateTime(entryDate)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Tempo:</span>
          <span className="font-medium flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {duration}
          </span>
        </div>
      </div>

      {vehicle.status === 'parked' && (onExit || onPrint) && (
        <div className="flex gap-2 mt-4">
          {onPrint && (
            <Button
              variant="outline"
              className={onExit ? 'shrink-0' : 'w-full'}
              onClick={() => onPrint(vehicle)}
              aria-label="Imprimir ticket de entrada"
              title="Imprimir ticket de entrada"
            >
              <Printer className="w-4 h-4 mr-2" />
              Ticket
            </Button>
          )}
          {onExit && (
            <Button className="flex-1" onClick={() => onExit(vehicle)}>
              <LogOut className="w-4 h-4 mr-2" />
              Registrar Saída
            </Button>
          )}
        </div>
      )}
    </div>
  );
}