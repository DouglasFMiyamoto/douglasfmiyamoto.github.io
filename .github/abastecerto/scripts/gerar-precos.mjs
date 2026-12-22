/*
 * Processamento semanal dos preços da ANP (especificação, seção 7). Acha a semana mais recente
 * (sonda os arquivos pelo padrão do nome, da semana atual para trás), baixa o arquivo por posto e grava um JSON por estado mais um
 * índice. Baixa também a semana anterior, só para as médias da variação semanal. Usa o leitor
 * testado em src/core/lpc.ts (o Node 24 roda TypeScript direto).
 *
 * Uso: node scripts/gerar-precos.mjs [pasta de saída]   (padrão: ./saida-precos)
 * Se a semana do índice já for a mais recente, não faz nada (pode rodar todo dia). Se a semana
 * mais recente publicada tiver mais de 16 dias, falha: a tarefa fica vermelha e o GitHub avisa por
 * e-mail (em 10/2026 a ANP mudou o nome dos arquivos e os preços ficaram parados sem ninguém ver).
 * Falha temporária da ANP (timeout, erro de rede, HTTP 5xx/429) não grava nada e sai com o código 75:
 * a Action avisa e só fica vermelha na 2ª execução seguida (ver .github/falha-temporaria.mjs).
 */
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

import { read, utils } from 'xlsx';

import { ehTemporaria, erroHttp, executar, statusTemporario } from '../../falha-temporaria.mjs';
import { juntarSemanaAnterior, lerLpc } from '../src/core/lpc.ts';

// Desde 24/11/2026 a página "últimas semanas pesquisadas" da ANP responde 404; os arquivos ficam num
// caminho previsível (pasta do ano da data de início). Por isso as URLs são montadas pela semana.
// Em 08/12/2026 a ANP trocou a pasta (arquivos-precos -> precos); a antiga fica de reserva, caso ela volte atrás.
const RAIZ = 'https://www.gov.br/anp/pt-br/assuntos/precos-e-defesa-da-concorrencia';
const PASTAS = [`${RAIZ}/precos/arquivos-lpc`, `${RAIZ}/arquivos-precos/arquivos-lpc`];
const SEMANAS_MAXIMAS = 5;
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; AbasteCerto/1.0; +https://douglasfmiyamoto.github.io/abastecerto/)' };
const saida = path.resolve(process.argv[2] ?? 'saida-precos');
const DIAS_MAXIMOS = 16;

// O Node só espera 250 ms pela conexão; do GitHub (EUA) até o gov.br às vezes passa disso e o fetch
// falha com ETIMEDOUT em internalConnectMultiple (aconteceu de 20 a 22/11/2026). Espera até 10 s.
net.setDefaultAutoSelectFamilyAttemptTimeout(10_000);

await executar(async () => {
  const { atual, anterior } = await acharSemanas();
  const { semana } = atual;

  const idade = (Date.now() - Date.parse(semana.fim)) / 86_400_000;
  if (idade > DIAS_MAXIMOS) throw new Error(`A semana mais recente publicada termina em ${semana.fim} (${Math.round(idade)} dias): a ANP mudou o formato?`);

  const arquivoIndice = path.join(saida, 'indice.json');
  const jaFeita = fs.existsSync(arquivoIndice) && JSON.parse(fs.readFileSync(arquivoIndice, 'utf8')).semana?.fim === semana.fim;
  // Sem process.exit: no Windows, sair com o fetch ainda aberto derruba o Node (assert do libuv).
  if (jaFeita) console.log(`Semana ${semana.inicio} a ${semana.fim} já processada.`);
  else await processar(atual, anterior, arquivoIndice);
});

/** fetch com até 4 tentativas (espera 30 s, 90 s e 180 s entre elas): o gov.br às vezes não responde. */
async function buscar(url, cabecalhos = {}) {
  const esperas = [30, 90, 180];
  for (let i = 0; ; i++) {
    try {
      const resposta = await fetch(url, { headers: { ...UA, ...cabecalhos }, signal: AbortSignal.timeout(120_000) });
      if (!statusTemporario(resposta.status) || i >= esperas.length) return resposta;
      console.warn(`Tentativa ${i + 1}: resposta ${resposta.status} de ${url}`);
    } catch (e) {
      if (i >= esperas.length || !ehTemporaria(e)) throw e;
      console.warn(`Tentativa ${i + 1} falhou (${e.cause?.code ?? e.message}): ${url}`);
    }
    await new Promise((pronto) => setTimeout(pronto, esperas[i] * 1000));
  }
}

function dois(n) {
  return String(n).padStart(2, '0');
}
function iso(d) {
  return d.toISOString().slice(0, 10);
}

/** Endereço do arquivo da semana (domingo a sábado) que começa em `inicio` (Date em UTC). */
function urlDaSemana(inicio, base) {
  const fim = new Date(inicio.getTime() + 6 * 86_400_000);
  const nome = (d) => `${d.getUTCFullYear()}_${dois(d.getUTCMonth() + 1)}_${dois(d.getUTCDate())}`;
  return {
    url: `${base}/${inicio.getUTCFullYear()}/revendas_lpc_${nome(inicio)}-${nome(fim)}.xlsx`,
    semana: { inicio: iso(inicio), fim: iso(fim) },
  };
}

/** Da semana atual para trás, a primeira cuja planilha existe e a semana antes dela. */
async function acharSemanas() {
  const hoje = new Date();
  let inicio = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate()));
  inicio = new Date(inicio.getTime() - inicio.getUTCDay() * 86_400_000); // domingo desta semana
  for (let i = 0; i < SEMANAS_MAXIMAS; i++, inicio = new Date(inicio.getTime() - 7 * 86_400_000)) {
    for (const base of PASTAS) {
      const candidata = urlDaSemana(inicio, base);
      // A ANP responde 403 a HEAD; um GET de 1 byte (206) basta para saber se o arquivo existe.
      const resposta = await buscar(candidata.url, { Range: 'bytes=0-0' });
      if (resposta.status === 404) continue;
      if (!resposta.ok) throw erroHttp(resposta.status, `Sondagem falhou: ${candidata.url}`);
      return { atual: candidata, anterior: urlDaSemana(new Date(inicio.getTime() - 7 * 86_400_000), base) };
    }
  }
  throw new Error(`Nenhum arquivo revendas_lpc_*.xlsx nas últimas ${SEMANAS_MAXIMAS} semanas: a ANP mudou o endereço?`);
}

async function baixar(url, s) {
  const resposta = await buscar(url);
  if (!resposta.ok) throw erroHttp(resposta.status, `Download falhou: ${url}`);
  const planilha = read(Buffer.from(await resposta.arrayBuffer()), { type: 'buffer' });
  const linhas = utils.sheet_to_json(planilha.Sheets[planilha.SheetNames[0]], { header: 1, defval: '' });
  return lerLpc(linhas, s);
}

async function processar(atual, anterior, arquivoIndice) {
  const { semana } = atual;
  const porEstado = await baixar(atual.url, semana);
  const ufs = Object.keys(porEstado).sort();
  if (ufs.length < 20) throw new Error(`Só ${ufs.length} estados no arquivo: algo mudou, mantendo a semana anterior.`);
  // A semana anterior é só para a variação: se falhar, publica a atual sem ela.
  if (anterior) {
    try {
      juntarSemanaAnterior(porEstado, await baixar(anterior.url, anterior.semana));
    } catch (e) {
      // Falha temporária da ANP: não publica a semana nova sem a variação (amanhã não seria refeita).
      if (ehTemporaria(e)) throw e;
      console.warn(`Semana anterior (${anterior.semana.fim}) não lida, sem variação nesta semana: ${e.message}`);
    }
  }
  fs.mkdirSync(saida, { recursive: true });
  const indice = { semana, anterior: anterior?.semana ?? null, geradoEm: new Date().toISOString(), fonte: atual.url, ufs: {} };
  for (const uf of ufs) {
    const json = JSON.stringify(porEstado[uf]);
    fs.writeFileSync(path.join(saida, `${uf}.json`), json);
    indice.ufs[uf] = { postos: porEstado[uf].postos.length, bytes: Buffer.byteLength(json) };
  }
  // O índice por último: quem lê só vê a semana nova quando todos os estados já foram gravados.
  fs.writeFileSync(arquivoIndice, JSON.stringify(indice, null, 1));
  const total = ufs.reduce((s, uf) => s + indice.ufs[uf].postos, 0);
  console.log(`Semana ${semana.inicio} a ${semana.fim} (anterior: ${anterior?.semana.fim ?? 'nenhuma'}): ${total} postos em ${ufs.length} estados → ${saida}`);
}
