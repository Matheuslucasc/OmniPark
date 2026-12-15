/**
 * Tipo de estadia: 'normal' = tabela por hora/tarifa (padrão);
 * 'pernoite' = cobra por noite; 'diaria' = cobra por dia (ex.: comércio local).
 */
export type StayType = 'normal' | 'pernoite' | 'diaria';

/** Dados de uma estadia especial (pernoite/diária), definidos por veículo. */
export interface StayFields {
  stayType: StayType;
  unitPrice?: number;     // valor por noite (pernoite) ou por dia (diária) DESTE veículo
  customerName?: string;  // cliente/empresa (vai no recibo)
  customerDoc?: string;   // CPF/CNPJ (vai no recibo)
  notes?: string;
}

export interface Vehicle extends Partial<StayFields> {
  id: string;
  plate: string;
  vehicleName?: string; // Nome/modelo do veículo (opcional)
  entryTime: string; // ISO string
  exitTime?: string; // ISO string
  amountPaid?: number;
  status: 'parked' | 'exited';
  dailyTicket?: number; // nº sequencial do dia (001, 002...), zera a cada dia
  units?: number;       // noites/diárias cobradas (gravado na saída)
}

/** Alteração de um veículo no pátio: dados da estadia e/ou a hora de entrada (retroativa). */
export type VehiclePatch = Partial<StayFields> & { entryTime?: string };

/** Padrões de pernoite/diária (cada veículo pode ter o próprio valor). */
export interface StaySettings {
  overnightPrice: number; // valor padrão por noite
  dailyPrice: number;     // valor padrão por diária
  cutoff: string;         // horário de virada "HH:MM" (padrão 00:00)
}

/** 'hourly' = cobrança por hora (padrão) · 'fixed' = valor fixo por veículo (eventos) */
export type ChargeMode = 'hourly' | 'fixed';

export interface PricingSettings {
  chargeMode: ChargeMode;
  fixedPrice: number;      // usado quando chargeMode === 'fixed'
  toleranceMinutes: number;
  firstHourPrice: number;
  additionalHourPrice: number;
  dailyMaxPrice: number;
  roundUpMinutes: number; // Round up to next hour after X minutes
}

export interface PriceModule {
  id: string;
  name: string;
  description?: string;
  pricing: PricingSettings;
  isActive: boolean;
}

export type PaperSize = 'a4' | 'thermal80' | 'thermal58';

/** Espessura do texto impresso. Térmicas costumam precisar de "forte" ou "extra". */
export type PrintContrast = 'normal' | 'forte' | 'extra';

export interface PrintSettings {
  paperSize: PaperSize;
  fontSize: number;      // pt
  printerName: string;   // apenas informativo — lembrete para o operador
  /** Espessura do texto (padrão: forte). */
  contrast?: PrintContrast;
  /** Este aparelho imprime sozinho os tickets de entradas feitas em outros aparelhos. */
  autoPrintRemoteEntries?: boolean;
}

export interface ParkingSettings {
  totalSpots: number;
  parkingName: string;
  parkingAddress: string;
  parkingPhone: string;
  parkingCNPJ: string;
  ticketObservation: string;
  pricing: PricingSettings;
  stays: StaySettings;
  print: PrintSettings;
}

export interface ParkingStats {
  occupiedSpots: number;
  availableSpots: number;
  todayRevenue: number;
  /** Tickets emitidos hoje (entradas), estejam no pátio ou já tenham saído. */
  todayEntries: number;
  /** Das entradas de hoje, quantas ainda estão no pátio. */
  todayEntriesParked: number;
  /** Saídas registradas hoje (base do faturamento do dia). */
  todayExits: number;
  /** Veículos no pátio em pernoite/diária (já contam nas vagas ocupadas). */
  parkedStays: number;
}

export interface HistoryFilters {
  startDate?: string;
  endDate?: string;
  plate?: string;
}

export interface CameraConfig {
  id: string;
  name: string;
  ipAddress: string;
  port: number;
  protocol: 'rtsp' | 'http' | 'https';
  streamPath: string;
  username?: string;
  password?: string;
  location?: string;
  isActive: boolean;
}

export const DEFAULT_CAMERA: Omit<CameraConfig, 'id'> = {
  name: 'Câmera Entrada',
  ipAddress: '192.168.1.100',
  port: 554,
  protocol: 'rtsp',
  streamPath: '/stream',
  username: '',
  password: '',
  location: 'Entrada',
  isActive: true,
};

export const DEFAULT_SETTINGS: ParkingSettings = {
  totalSpots: 25,
  parkingName: 'Estacionamento Central',
  parkingAddress: 'Rua Principal, 123 - Centro',
  parkingPhone: '(11) 99999-9999',
  parkingCNPJ: '00.000.000/0001-00',
  ticketObservation: 'Horário de funcionamento: Seg-Sex 07h às 22h | Sáb 08h às 18h',
  pricing: {
    chargeMode: 'hourly',
    fixedPrice: 20,
    toleranceMinutes: 15,
    firstHourPrice: 10,
    additionalHourPrice: 5,
    dailyMaxPrice: 50,
    roundUpMinutes: 10,
  },
  stays: {
    overnightPrice: 40,
    dailyPrice: 30,
    cutoff: '00:00',
  },
  print: {
    paperSize: 'thermal80',
    fontSize: 12,
    printerName: '',
  },
};