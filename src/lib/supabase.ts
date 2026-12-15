import { createClient, processLock } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn(
    '[OmniPark] Variáveis VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY não definidas — usando localStorage como fallback.'
  );
}

/** Nenhum pedido ao banco pode ficar "girando" para sempre (ex.: rede do celular caiu). */
const TEMPO_LIMITE_MS = 20_000;
const fetchComTempoLimite: typeof fetch = (entrada, opcoes) => {
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS);
  opcoes?.signal?.addEventListener('abort', () => controle.abort());
  return fetch(entrada, { ...opcoes, signal: controle.signal }).finally(() => clearTimeout(timer));
};

export const supabase = supabaseUrl && supabaseAnonKey
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        // O cadeado padrão (Navigator Locks) pode não ser liberado quando o app
        // vai para segundo plano no celular e volta: daí em diante TODO pedido
        // fica esperando para sempre ("Salvando…" infinito no Android).
        // O processLock coordena só dentro da própria página e não trava.
        lock: processLock,
      },
      global: { fetch: fetchComTempoLimite },
    })
  : null;

export const hasDB = (): boolean => supabase !== null;
