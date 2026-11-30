/**
 * Quando sai uma versão nova do site (deploy na Vercel), uma aba que já estava
 * aberta continua com a versão antiga, que aponta para arquivos que deixaram de
 * existir. Ao abrir uma tela carregada sob demanda (Configurações, Histórico…)
 * o navegador falha com "Failed to fetch dynamically imported module".
 *
 * Solução: nesse caso recarregar a página UMA vez para pegar a versão nova.
 * A trava evita loop de recarga se o problema for outro (ex.: sem internet).
 */
const CHAVE = 'omnipark:recarga-nova-versao';
const INTERVALO_MIN_MS = 20_000;

/** Erro típico de arquivo da versão antiga que não existe mais. */
export function ehErroDeVersaoAntiga(erro: unknown): boolean {
  const msg = erro instanceof Error ? `${erro.name} ${erro.message}` : String(erro);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Loading chunk .* failed|Unable to preload CSS/i.test(msg);
}

/** Recarrega a página uma vez. Retorna false se já recarregou há pouco. */
export function recarregarParaNovaVersao(): boolean {
  try {
    const ultima = Number(sessionStorage.getItem(CHAVE) ?? 0);
    if (Date.now() - ultima < INTERVALO_MIN_MS) return false;
    sessionStorage.setItem(CHAVE, String(Date.now()));
  } catch {
    /* sem sessionStorage: recarrega mesmo assim */
  }
  window.location.reload();
  return true;
}

/**
 * Envolve o import de uma tela carregada sob demanda: se o arquivo da versão
 * antiga sumiu, recarrega a página em vez de mostrar erro.
 */
export function importarComRecarga<T>(importar: () => Promise<T>): Promise<T> {
  return importar().catch((erro) => {
    if (ehErroDeVersaoAntiga(erro) && recarregarParaNovaVersao()) {
      // A página está recarregando: mantém a tela em "Carregando…" até lá
      return new Promise<T>(() => {});
    }
    throw erro;
  });
}
