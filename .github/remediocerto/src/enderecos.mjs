/*
 * A planilha do gov.br (desde a extração de 30/11/2026) passou a trazer a maioria dos endereços sem o
 * tipo de rua e o número. Aqui eles são completados com a lista de 02/10/2026 (commit 5ae0429), guardada em
 * enderecos-referencia.json.gz: { "<CNPJ só dígitos>|<município>": "<endereço>" }.
 * A referência é fixa de propósito: quando a planilha traz o endereço completo, vale o dela, e quando
 * a rua mudou também. Só completa o que é um pedaço do endereço antigo da mesma farmácia.
 */
import { gunzipSync } from 'node:zlib';

import { normalizar } from './core/farmacia-popular.ts';

const chave = (f) => `${f.cnpj.replace(/\D/g, '')}|${normalizar(f.municipio)}`;
/** Palavras inteiras, sem pontuação, com espaço nas pontas. */
const palavras = (endereco) => ` ${normalizar(endereco).replace(/[^A-Z0-9]+/g, ' ').trim()} `;

/**
 * Já tem número (ou S/N)? Nome de rua com número ("13 DE MAIO", "136", "RUA 7") não conta: precisa vir
 * depois de vírgula, de "Nº", ou no fim de um endereço com tipo e nome.
 */
function completo(endereco) {
  const t = normalizar(endereco);
  return (
    /,.*(\d|\bS ?\/ ?N\b|\bSN\b)/.test(t) ||
    /\bN ?[º°.] ?\d|\bS ?\/ ?N\b/.test(t) ||
    /^(RUA|R|AVENIDA|AVE?|PRACA|PCA|RODOVIA|ROD|TRAVESSA|TRAV|TV|ALAMEDA|ESTRADA)\b\.?.*[A-Z]{2,}.* \d+$/.test(t)
  );
}

export function montarReferencia(porUf) {
  return Object.fromEntries(Object.values(porUf).flat().map((f) => [chave(f), f.endereco]));
}

/** Lê o arquivo de referência; qualquer problema derruba o robô antes de publicar. */
export function lerReferencia(dados, minimo = 20_000) {
  const erro = (motivo) => new Error(`Referência de endereços inválida (enderecos-referencia.json.gz): ${motivo}`);
  let referencia;
  try {
    referencia = JSON.parse(gunzipSync(dados).toString('utf8'));
  } catch (e) {
    throw erro(e.message);
  }
  if (!referencia || typeof referencia !== 'object' || Array.isArray(referencia)) throw erro('formato inesperado');
  const valores = Object.values(referencia);
  if (valores.length < minimo || valores.some((v) => typeof v !== 'string')) throw erro(`${valores.length} registros (mínimo ${minimo})`);
  return referencia;
}

export function completarEnderecos(porUf, referencia) {
  const contagem = { completados: 0, mantidos: 0, ruaDiferente: 0, semReferencia: 0 };
  const completar = (f) => {
    const antigo = referencia[chave(f)];
    if (antigo === undefined) contagem.semReferencia++;
    else if (!palavras(f.endereco).trim() || !palavras(antigo).includes(palavras(f.endereco))) contagem.ruaDiferente++;
    else if (completo(f.endereco) || antigo === f.endereco) contagem.mantidos++;
    else {
      contagem.completados++;
      return { ...f, endereco: antigo };
    }
    return f;
  };
  return { porUf: Object.fromEntries(Object.entries(porUf).map(([uf, lista]) => [uf, lista.map(completar)])), contagem };
}
