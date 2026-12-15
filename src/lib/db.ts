import { supabase } from './supabase';
import type { Vehicle, ParkingSettings, PricingSettings, CameraConfig, StayFields, StayType, VehiclePatch } from '@/types/parking';
import { DEFAULT_SETTINGS } from '@/types/parking';

// ── Helpers de tarifa (comuns a parking_settings e price_modules) ─────────────

function rowToPricing(row: Record<string, unknown>): PricingSettings {
  return {
    chargeMode:          row.charge_mode === 'fixed' ? 'fixed' : 'hourly',
    fixedPrice:          row.fixed_price != null ? Number(row.fixed_price) : 0,
    toleranceMinutes:    Number(row.tolerance_minutes),
    firstHourPrice:      Number(row.first_hour_price),
    additionalHourPrice: Number(row.additional_hour_price),
    dailyMaxPrice:       Number(row.daily_max_price),
    roundUpMinutes:      Number(row.round_up_minutes),
  };
}

function pricingToRow(p: PricingSettings) {
  return {
    charge_mode:           p.chargeMode,
    fixed_price:           p.fixedPrice,
    tolerance_minutes:     p.toleranceMinutes,
    first_hour_price:      p.firstHourPrice,
    additional_hour_price: p.additionalHourPrice,
    daily_max_price:       p.dailyMaxPrice,
    round_up_minutes:      p.roundUpMinutes,
  };
}

/**
 * Grava tolerando colunas que ainda não existem no banco (migração do
 * schema.sql não rodada): remove a coluna que o PostgREST recusou e tenta de
 * novo. Só para colunas OPCIONAIS — as de pernoite/diária num veículo especial
 * nunca são descartadas (geram erro claro, para não cobrar errado).
 */
async function gravarComColunasOpcionais<T>(
  payload: Record<string, unknown>,
  opcionais: string[],
  gravar: (body: Record<string, unknown>) => PromiseLike<{ data: T | null; error: { code?: string; message?: string } | null }>,
): Promise<{ data: T | null; error: { code?: string; message?: string } | null }> {
  let body = { ...payload };
  for (let tentativa = 0; tentativa < 8; tentativa++) {
    const res = await gravar(body);
    const coluna = res.error?.code === 'PGRST204' ? /'([a-z_]+)' column/.exec(res.error.message ?? '')?.[1] : undefined;
    if (!coluna || !(coluna in body)) return res;
    if (!opcionais.includes(coluna)) {
      return { data: null, error: { code: 'MIGRACAO', message: `Falta rodar no Supabase a migração do schema.sql (coluna ${coluna}).` } };
    }
    console.warn(`[OmniPark] Coluna ${coluna} não existe no banco — rode a migração do schema.sql.`);
    const { [coluna]: _removida, ...resto } = body;
    void _removida;
    body = resto;
  }
  return gravar(body);
}

const COLUNAS_OPCIONAIS_CONFIG = ['charge_mode', 'fixed_price', 'overnight_price', 'daily_price', 'stay_cutoff'];

// ── Mapeamento banco (snake_case) → app (camelCase) ──────────────────────────

export function rowToVehicle(row: Record<string, unknown>): Vehicle {
  return {
    id:          row.id as string,
    plate:       row.plate as string,
    vehicleName: row.vehicle_name as string | undefined,
    entryTime:   row.entry_time as string,
    exitTime:    row.exit_time as string | undefined,
    amountPaid:  row.amount_paid != null ? Number(row.amount_paid) : undefined,
    status:      row.status as 'parked' | 'exited',
    dailyTicket: row.daily_ticket != null ? Number(row.daily_ticket) : undefined,
    stayType:     (row.stay_type === 'pernoite' || row.stay_type === 'diaria') ? row.stay_type as StayType : 'normal',
    unitPrice:    row.unit_price != null ? Number(row.unit_price) : undefined,
    customerName: (row.customer_name as string | null) ?? undefined,
    customerDoc:  (row.customer_doc as string | null) ?? undefined,
    notes:        (row.notes as string | null) ?? undefined,
    units:        row.units != null ? Number(row.units) : undefined,
  };
}

/** Campos de pernoite/diária no formato do banco. */
function stayToRow(s: Partial<StayFields>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (s.stayType !== undefined)     row.stay_type     = s.stayType;
  if (s.unitPrice !== undefined)    row.unit_price    = s.unitPrice;
  if (s.customerName !== undefined) row.customer_name = s.customerName?.trim() || null;
  if (s.customerDoc !== undefined)  row.customer_doc  = s.customerDoc?.trim() || null;
  if (s.notes !== undefined)        row.notes         = s.notes?.trim() || null;
  return row;
}

// ── Vehicles ─────────────────────────────────────────────────────────────────

/**
 * Busca TODOS os veículos, em páginas. O Supabase devolve no máximo 1000 linhas
 * por consulta: sem paginar, relatórios e histórico perderiam os registros mais
 * antigos sem aviso assim que o total passasse de 1000.
 */
export async function dbFetchVehicles(): Promise<Vehicle[]> {
  if (!supabase) return [];
  const PAGINA = 1000;
  const todos = new Map<string, Vehicle>();
  for (let de = 0; ; ) {
    const { data, error } = await supabase
      .from('vehicles')
      .select('*')
      .order('entry_time', { ascending: false })
      .order('id', { ascending: true })
      .range(de, de + PAGINA - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    // Map por id: se entrar um carro durante a paginação, não duplica
    for (const row of data) todos.set(row.id as string, rowToVehicle(row));
    de += data.length;
  }
  return [...todos.values()];
}

/** Erro de negócio: o veículo já saiu (ex.: saída registrada em outro aparelho). */
export class VehicleAlreadyExitedError extends Error {
  constructor() {
    super('Este veículo já teve a saída registrada (possivelmente em outro aparelho).');
    this.name = 'VehicleAlreadyExitedError';
  }
}

export async function dbInsertVehicle(
  vehicle: Omit<Vehicle, 'id'>
): Promise<Vehicle> {
  if (!supabase) throw new Error('Supabase não configurado');
  const payload: Record<string, unknown> = {
    plate:        vehicle.plate,
    vehicle_name: vehicle.vehicleName ?? null,
    entry_time:   vehicle.entryTime,
    status:       vehicle.status,
    daily_ticket: vehicle.dailyTicket ?? null,
    // Só manda campos de pernoite/diária quando a estadia é especial: a entrada
    // normal continua funcionando mesmo antes da migração do banco.
    ...(vehicle.stayType && vehicle.stayType !== 'normal' ? stayToRow(vehicle) : {}),
  };
  const res = await gravarComColunasOpcionais<Record<string, unknown>>(
    payload, ['daily_ticket'],
    (body) => supabase!.from('vehicles').insert(body).select().single(),
  );
  if (res.error) throw res.error;
  return rowToVehicle(res.data!);
}

export async function dbUpdateVehicleExit(
  id: string,
  exitTime: string,
  amountPaid: number,
  units?: number,
): Promise<Vehicle> {
  if (!supabase) throw new Error('Supabase não configurado');
  // Só atualiza se ainda estiver no pátio: se dois aparelhos derem saída no
  // mesmo carro ao mesmo tempo, o segundo não sobrescreve horário/valor.
  const payload: Record<string, unknown> = { exit_time: exitTime, amount_paid: amountPaid, status: 'exited' };
  if (units != null) payload.units = units;
  const { data, error } = await gravarComColunasOpcionais<Record<string, unknown>>(
    payload, ['units'],
    (body) => supabase!.from('vehicles').update(body).eq('id', id).eq('status', 'parked').select().maybeSingle(),
  );
  if (error) throw error;
  if (!data) throw new VehicleAlreadyExitedError();
  return rowToVehicle(data);
}

/** Define/edita os dados de pernoite/diária de um veículo no pátio. */
export async function dbUpdateVehicleStay(id: string, patch: VehiclePatch): Promise<Vehicle> {
  if (!supabase) throw new Error('Supabase não configurado');
  const { entryTime, ...stay } = patch;
  const row = { ...stayToRow(stay), ...(entryTime ? { entry_time: entryTime } : {}) };
  const { data, error } = await gravarComColunasOpcionais<Record<string, unknown>>(
    row, [],
    (body) => supabase!.from('vehicles').update(body).eq('id', id).eq('status', 'parked').select().maybeSingle(),
  );
  if (error) throw error;
  if (!data) throw new VehicleAlreadyExitedError();
  return rowToVehicle(data);
}

export async function dbDeleteVehicle(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('vehicles').delete().eq('id', id);
  if (error) throw error;
}

// ── Price Modules ─────────────────────────────────────────────────────────────

import type { PriceModule } from '@/types/parking';

function rowToModule(row: Record<string, unknown>): PriceModule {
  return {
    id:          String(row.id),
    name:        row.name as string,
    description: row.description as string | undefined,
    isActive:    row.is_active as boolean,
    pricing:     rowToPricing(row),
  };
}

export async function dbFetchModules(): Promise<PriceModule[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('price_modules')
    .select('*')
    .order('id');
  if (error) throw error;
  return (data ?? []).map(rowToModule);
}

export async function dbUpsertModule(m: PriceModule): Promise<PriceModule> {
  if (!supabase) throw new Error('Supabase não configurado');
  const payload = {
    name:                 m.name,
    description:          m.description ?? null,
    is_active:            m.isActive,
    ...pricingToRow(m.pricing),
  };
  const isNew = m.id.startsWith('local-');
  const write = (body: Record<string, unknown>) => {
    const client = supabase!;
    return isNew
      ? client.from('price_modules').insert(body).select().single()
      : client.from('price_modules').update(body).eq('id', Number(m.id)).select().single();
  };
  const { data, error } = await gravarComColunasOpcionais<Record<string, unknown>>(
    payload, COLUNAS_OPCIONAIS_CONFIG, (body) => write(body),
  );
  if (error) throw error;
  return rowToModule(data!);
}

export async function dbDeleteModule(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('price_modules').delete().eq('id', Number(id));
  if (error) throw error;
}

// ── Settings ──────────────────────────────────────────────────────────────────

export function rowToSettings(row: Record<string, unknown>): ParkingSettings {
  return {
    totalSpots:        Number(row.total_spots),
    parkingName:       (row.parking_name as string) ?? '',
    parkingAddress:    (row.parking_address as string) ?? '',
    parkingPhone:      (row.parking_phone as string) ?? '',
    parkingCNPJ:       (row.parking_cnpj as string) ?? '',
    ticketObservation: (row.ticket_observation as string) ?? '',
    pricing:           rowToPricing(row),
    stays: {
      overnightPrice: row.overnight_price != null ? Number(row.overnight_price) : DEFAULT_SETTINGS.stays.overnightPrice,
      dailyPrice:     row.daily_price     != null ? Number(row.daily_price)     : DEFAULT_SETTINGS.stays.dailyPrice,
      cutoff:         /^\d{2}:\d{2}$/.test(String(row.stay_cutoff ?? '')) ? String(row.stay_cutoff) : DEFAULT_SETTINGS.stays.cutoff,
    },
    // print é device-specific, não vem do banco
    print: { paperSize: 'thermal80', fontSize: 12, printerName: '' },
  };
}

/** Linha única de configuração: o app grava e lê SEMPRE esta. */
export const SETTINGS_ROW_ID = 1;

/**
 * Retorna as configurações do banco (linha id = 1), ou null se ainda não existir.
 * Antes lia "a primeira linha que viesse", sem ordem: como rodar o schema.sql
 * de novo criava linhas extras com os valores padrão, o app às vezes lia uma
 * delas e as configurações salvas pareciam "voltar" sozinhas.
 */
export async function dbFetchSettings(): Promise<ParkingSettings | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('parking_settings')
    .select('*')
    .eq('id', SETTINGS_ROW_ID)
    .maybeSingle();
  if (error) throw error;
  return data ? rowToSettings(data) : null;
}

export async function dbUpsertSettings(s: ParkingSettings): Promise<void> {
  if (!supabase) return;
  const payload = {
    id:                 SETTINGS_ROW_ID,
    total_spots:        s.totalSpots,
    parking_name:       s.parkingName,
    parking_address:    s.parkingAddress,
    parking_phone:      s.parkingPhone,
    parking_cnpj:       s.parkingCNPJ,
    ticket_observation: s.ticketObservation,
    ...pricingToRow(s.pricing),
    overnight_price:    s.stays.overnightPrice,
    daily_price:        s.stays.dailyPrice,
    stay_cutoff:        s.stays.cutoff,
  };
  const { error } = await gravarComColunasOpcionais(
    payload, COLUNAS_OPCIONAIS_CONFIG,
    (body) => supabase!.from('parking_settings').upsert(body, { onConflict: 'id' }),
  );
  if (error) throw error;
}

// ── Câmeras ───────────────────────────────────────────────────────────────────

function rowToCamera(row: Record<string, unknown>): CameraConfig {
  return {
    id:         String(row.id),
    name:       row.name as string,
    ipAddress:  row.ip_address as string,
    port:       Number(row.port),
    protocol:   row.protocol as CameraConfig['protocol'],
    streamPath: (row.stream_path as string) ?? '/stream',
    username:   (row.username as string) ?? '',
    password:   (row.password as string) ?? '',
    location:   (row.location as string) ?? '',
    isActive:   row.is_active as boolean,
  };
}

function cameraToRow(cam: Omit<CameraConfig, 'id' | 'isActive'>) {
  return {
    name:        cam.name,
    ip_address:  cam.ipAddress,
    port:        cam.port,
    protocol:    cam.protocol,
    stream_path: cam.streamPath,
    username:    cam.username || null,
    password:    cam.password || null,
    location:    cam.location || null,
  };
}

export async function dbFetchCameras(): Promise<CameraConfig[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('camera_settings')
    .select('*')
    .order('id');
  if (error) throw error;
  return (data ?? []).map(rowToCamera);
}

export async function dbUpsertCamera(cam: CameraConfig): Promise<CameraConfig> {
  if (!supabase) throw new Error('Supabase não configurado');
  const isNew = !/^\d+$/.test(cam.id); // id do banco é numérico; ids locais têm prefixo
  if (isNew) {
    const { data, error } = await supabase
      .from('camera_settings')
      .insert({ ...cameraToRow(cam), is_active: false })
      .select()
      .single();
    if (error) throw error;
    return rowToCamera(data);
  }
  const { data, error } = await supabase
    .from('camera_settings')
    .update(cameraToRow(cam))
    .eq('id', Number(cam.id))
    .select()
    .single();
  if (error) throw error;
  return rowToCamera(data);
}

export async function dbDeleteCamera(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('camera_settings').delete().eq('id', Number(id));
  if (error) throw error;
}

/**
 * Marca uma câmera como ativa. O índice único do banco só permite uma ativa,
 * então primeiro zera todas e depois ativa a escolhida.
 */
export async function dbSetActiveCamera(id: string): Promise<void> {
  if (!supabase) return;
  const off = await supabase
    .from('camera_settings')
    .update({ is_active: false })
    .neq('id', 0); // atinge todas as linhas
  if (off.error) throw off.error;
  const on = await supabase
    .from('camera_settings')
    .update({ is_active: true })
    .eq('id', Number(id));
  if (on.error) throw on.error;
}

// ── Correções de placa (dataset para melhorar a precisão) ────────────────────

function normalizarPlaca(p: string): string {
  return p.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Registra o que o OCR leu vs. a placa que o operador confirmou. Chamado ao
 * registrar uma entrada originada de leitura de câmera. Falha em silêncio
 * (não deve atrapalhar o registro da entrada).
 */
export async function dbLogCorrection(
  ocrPlate: string,
  finalPlate: string,
  imageUrl?: string,
  cameraId?: number | null,
): Promise<void> {
  if (!supabase) return;
  const ocr = normalizarPlaca(ocrPlate);
  const fin = normalizarPlaca(finalPlate);
  if (!fin) return;
  const { error } = await supabase.from('plate_corrections').insert({
    ocr_plate:     ocr || null,
    final_plate:   fin,
    was_corrected: ocr !== fin,
    image_url:     imageUrl ?? null,
    camera_id:     cameraId ?? null,
  });
  if (error) throw error;
}

// ── Tempo-limite e mensagens de erro ─────────────────────────────────────────

export class TempoEsgotadoError extends Error {
  constructor() {
    super('O servidor não respondeu a tempo. Verifique a internet e tente de novo.');
    this.name = 'TempoEsgotadoError';
  }
}

/** Garante que uma gravação termina (com sucesso ou erro) — nunca fica girando. */
export function comTempoLimite<T>(promessa: PromiseLike<T>, ms = 25_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TempoEsgotadoError()), ms);
    Promise.resolve(promessa).then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

/** Mensagem amigável para mostrar ao operador. */
export function mensagemDeErro(erro: unknown): string {
  const msg = erro instanceof Error ? erro.message : typeof erro === 'object' && erro && 'message' in erro ? String((erro as { message: unknown }).message) : String(erro);
  if (/abort|tempo|timeout|não respondeu/i.test(msg)) return 'O servidor não respondeu a tempo. Verifique a internet e tente de novo.';
  if (/fetch|network|Failed|conex/i.test(msg)) return 'Sem conexão com o servidor. Verifique a internet e tente de novo.';
  if (/uq_vehicles_plate_parked|duplicate key/i.test(msg)) return 'Esta placa já está no pátio (registrada em outro aparelho).';
  if (/row-level|permission/i.test(msg)) return 'Sem permissão no banco. Confirme se o seu usuário está aprovado.';
  return msg;
}

