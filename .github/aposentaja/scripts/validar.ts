/*
 * Validação do JSON de tabelas oficiais (esquema 1) publicado no site e do cache gravado no aparelho.
 *
 * Este arquivo é PURO e AUTOSSUFICIENTE: sem imports, sem enums e sem alias de caminho, porque a Action
 * do site roda uma cópia dele no Node 24 (remoção de tipos). Se mudar aqui, copie para
 * `.github/aposentaja/scripts/validar.ts` no repositório do site.
 *
 * Ordem (qualquer falha descarta o arquivo todo, exceto a cobertura, que descarta só a série):
 *  1. tamanho (200 KB), JSON, esquema 1 (esquema maior é ignorado em silêncio);
 *  2. tipos e formatos;
 *  3. ordem (datas e competências estritamente crescentes; correção sem lacuna);
 *  4. só acrescenta: o histórico que a base já tem precisa ser idêntico;
 *  5. faixas plausíveis para o que é novo, também no acumulado por ano civil (M1 do security);
 *  6. datas "conferidoEm" e "publicadoEm" no máximo 2 dias no futuro;
 *  7. cobertura de cada série maior ou igual à da base (senão a série volta a ser a da base).
 */

export interface Vigencia {
  /** Competência "AAAA-MM" a partir da qual o valor vale. */
  desde: string;
  valor: number;
  norma?: string;
}

export interface TabelasPublicadas {
  esquema: 1;
  /** Data e hora ISO. Só muda quando o conteúdo muda. */
  publicadoEm: string;
  salarioMinimo: { fonte: string; conferidoEm: string; vigencias: Vigencia[] };
  teto: { fonte: string; conferidoEm: string; vigencias: Vigencia[] };
  correcao: { fonte: string; conferidoEm: string; ultimaCompetencia: string; percentuais: Record<string, number> };
  tabua: { ano: number; publicadaEm: string; norma: string; conferidoEm: string; expectativa: Record<string, number> };
}

export type SerieTabela = 'salarioMinimo' | 'teto' | 'correcao' | 'tabua';

export type MotivoRecusa = 'tamanho' | 'json' | 'esquema-futuro' | 'formato' | 'ordem' | 'historico' | 'faixa' | 'data-futura';

export type ResultadoValidacao =
  | { ok: true; tabelas: TabelasPublicadas; /** Séries em que a base é melhor e foi mantida. */ descartadas: SerieTabela[] }
  | { ok: false; motivo: MotivoRecusa; detalhe: string };

/** Tamanho máximo aceito para o arquivo, em caracteres. */
export const TAMANHO_MAXIMO = 200 * 1024;

interface Recusa {
  motivo: MotivoRecusa;
  detalhe: string;
}

const recusar = (motivo: MotivoRecusa, detalhe: string): never => {
  const r: Recusa = { motivo, detalhe };
  throw r;
};

const REGEX_COMP = /^\d{4}-(0[1-9]|1[0-2])$/;
const REGEX_DATA = /^\d{4}-\d{2}-\d{2}$/;
const REGEX_INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ehNumero = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const ehTexto = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 300;

const diaUtc = (d: string) => Math.floor(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 86_400_000);

function dataValida(d: unknown): d is string {
  if (typeof d !== 'string' || !REGEX_DATA.test(d)) return false;
  const t = new Date(diaUtc(d) * 86_400_000).toISOString().slice(0, 10);
  return t === d;
}

const mesesDe = (comp: string) => Number(comp.slice(0, 4)) * 12 + Number(comp.slice(5, 7)) - 1;

function somarMeses(comp: string, n: number): string {
  const t = mesesDe(comp) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

function lerData(v: unknown, campo: string): string {
  if (!dataValida(v)) recusar('formato', `${campo}: data inválida`);
  return v as string;
}

function lerComp(v: unknown, campo: string): string {
  if (typeof v !== 'string' || !REGEX_COMP.test(v)) recusar('formato', `${campo}: competência inválida`);
  return v as string;
}

function lerTexto(v: unknown, campo: string): string {
  if (!ehTexto(v)) recusar('formato', `${campo}: texto inválido`);
  return v as string;
}

function lerObjeto(v: unknown, campo: string): Record<string, unknown> {
  if (!ehObjeto(v)) recusar('formato', `${campo}: objeto esperado`);
  return v as Record<string, unknown>;
}

function lerVigencias(v: unknown, campo: string): Vigencia[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > 1000) recusar('formato', `${campo}: lista inválida`);
  const lista: Vigencia[] = [];
  for (const item of v as unknown[]) {
    const o = lerObjeto(item, campo);
    const desde = lerComp(o.desde, `${campo}.desde`);
    if (!ehNumero(o.valor) || o.valor <= 0) recusar('formato', `${campo}.valor: número inválido`);
    const vig: Vigencia = { desde, valor: o.valor as number };
    if (o.norma !== undefined) vig.norma = lerTexto(o.norma, `${campo}.norma`);
    const anterior = lista[lista.length - 1];
    if (anterior && anterior.desde >= desde) recusar('ordem', `${campo}: vigências fora de ordem em ${desde}`);
    lista.push(vig);
  }
  return lista;
}

function lerCorrecao(v: unknown): TabelasPublicadas['correcao'] {
  const o = lerObjeto(v, 'correcao');
  const fonte = lerTexto(o.fonte, 'correcao.fonte');
  const conferidoEm = lerData(o.conferidoEm, 'correcao.conferidoEm');
  const ultimaCompetencia = lerComp(o.ultimaCompetencia, 'correcao.ultimaCompetencia');
  const bruto = lerObjeto(o.percentuais, 'correcao.percentuais');
  const chaves = Object.keys(bruto);
  if (chaves.length === 0 || chaves.length > 2000) recusar('formato', 'correcao.percentuais: tamanho inválido');
  const percentuais: Record<string, number> = {};
  let anterior = '';
  for (const c of chaves) {
    lerComp(c, 'correcao.percentuais');
    const pct = bruto[c];
    if (!ehNumero(pct)) recusar('formato', `correcao.percentuais[${c}]: número inválido`);
    if (anterior && c <= anterior) recusar('ordem', `correcao: competências fora de ordem em ${c}`);
    if (anterior && somarMeses(anterior, 1) !== c) recusar('ordem', `correcao: falta a competência ${somarMeses(anterior, 1)}`);
    percentuais[c] = pct as number;
    anterior = c;
  }
  if (anterior !== ultimaCompetencia) recusar('formato', 'correcao.ultimaCompetencia não é a última competência');
  return { fonte, conferidoEm, ultimaCompetencia, percentuais };
}

function lerTabua(v: unknown): TabelasPublicadas['tabua'] {
  const o = lerObjeto(v, 'tabua');
  if (!Number.isInteger(o.ano) || (o.ano as number) < 2000 || (o.ano as number) > 2200) recusar('formato', 'tabua.ano inválido');
  const publicadaEm = lerData(o.publicadaEm, 'tabua.publicadaEm');
  const norma = lerTexto(o.norma, 'tabua.norma');
  const conferidoEm = lerData(o.conferidoEm, 'tabua.conferidoEm');
  const bruto = lerObjeto(o.expectativa, 'tabua.expectativa');
  const expectativa: Record<string, number> = {};
  let anterior = Infinity;
  for (let idade = 40; idade <= 90; idade++) {
    const e = bruto[String(idade)];
    if (!ehNumero(e) || e <= 0 || e > 100) recusar('formato', `tabua: expectativa da idade ${idade} ausente ou inválida`);
    if ((e as number) >= anterior) recusar('faixa', `tabua: expectativa não decresce na idade ${idade}`);
    anterior = e as number;
    expectativa[String(idade)] = e as number;
  }
  if (expectativa['40'] < 30 || expectativa['40'] > 45) recusar('faixa', 'tabua: expectativa aos 40 anos fora de 30 a 45');
  if (expectativa['60'] < 15 || expectativa['60'] > 30) recusar('faixa', 'tabua: expectativa aos 60 anos fora de 15 a 30');
  return { ano: o.ano as number, publicadaEm, norma, conferidoEm, expectativa };
}

/** Vigências até a competência `ate` (inclusive). */
const ate = (lista: Vigencia[], limite: string) => lista.filter((x) => x.desde <= limite);

function historicoDasVigencias(novo: Vigencia[], base: Vigencia[], campo: string) {
  const limite = novo[novo.length - 1].desde < base[base.length - 1].desde ? novo[novo.length - 1].desde : base[base.length - 1].desde;
  const a = ate(novo, limite);
  const b = ate(base, limite);
  const igual = a.length === b.length && a.every((x, i) => x.desde === b[i].desde && x.valor === b[i].valor);
  if (!igual) recusar('historico', `${campo}: o histórico já conhecido foi alterado`);
}

/** Máximo de vigências novas por ano civil (o mínimo teve 2 em 2011, 2020 e 2023; o teto, em 1998 e 2004). */
const MAXIMO_VIGENCIAS_POR_ANO = 2;

/**
 * Faixas do que é novo: cada degrau (min/max sobre o anterior) e o ACUMULADO por ano civil (no máximo 2
 * vigências, e a variação do ano limitada por `maxAno`). Vigência só até o mês corrente + 1.
 */
function faixasDasVigencias(novo: Vigencia[], base: Vigencia[], campo: string, min: number, max: number, maxAno: number, hoje: string) {
  const ultimaBase = base[base.length - 1].desde;
  const limiteFuturo = somarMeses(hoje.slice(0, 7), 1);
  let anoAtual = '';
  let contagem = 0;
  let valorAntesDoAno = 0;
  for (let i = 1; i < novo.length; i++) {
    if (novo[i].desde <= ultimaBase) continue;
    if (novo[i].desde > limiteFuturo) recusar('data-futura', `${campo}: vigência além do mês seguinte em ${novo[i].desde}`);
    const razao = novo[i].valor / novo[i - 1].valor;
    if (razao < min || razao > max) recusar('faixa', `${campo}: variação fora do plausível em ${novo[i].desde}`);
    const ano = novo[i].desde.slice(0, 4);
    if (ano !== anoAtual) {
      anoAtual = ano;
      contagem = 0;
      valorAntesDoAno = novo[i - 1].valor;
    }
    contagem++;
    if (contagem > MAXIMO_VIGENCIAS_POR_ANO) recusar('faixa', `${campo}: mais de ${MAXIMO_VIGENCIAS_POR_ANO} vigências novas em ${ano}`);
    const acumulado = novo[i].valor / valorAntesDoAno;
    if (acumulado < min || acumulado > maxAno) recusar('faixa', `${campo}: variação acumulada fora do plausível em ${ano}`);
  }
}

function historicoDaCorrecao(novo: TabelasPublicadas['correcao'], base: TabelasPublicadas['correcao'], hoje: string) {
  const limite = novo.ultimaCompetencia < base.ultimaCompetencia ? novo.ultimaCompetencia : base.ultimaCompetencia;
  const nk = Object.keys(novo.percentuais).filter((c) => c <= limite);
  const bk = Object.keys(base.percentuais).filter((c) => c <= limite);
  const igual = nk.length === bk.length && nk.every((c, i) => c === bk[i] && novo.percentuais[c] === base.percentuais[c]);
  if (!igual) recusar('historico', 'correcao: o histórico já conhecido foi alterado');
  const competenciaHoje = hoje.slice(0, 7);
  for (const c of Object.keys(novo.percentuais)) {
    if (c <= base.ultimaCompetencia) continue;
    const pct = novo.percentuais[c];
    if (pct < -1 || pct > 3) recusar('faixa', `correcao: variação mensal fora de -1% a 3% em ${c}`);
    if (c > competenciaHoje) recusar('data-futura', `correcao: competência futura ${c}`);
  }
}

function dataNoMaximoDoisDiasAdiante(data: string, hoje: string, campo: string) {
  if (diaUtc(data.slice(0, 10)) > diaUtc(hoje) + 2) recusar('data-futura', `${campo}: data no futuro`);
}

/**
 * Valida o conteúdo já lido do JSON. `base` é o que o app (ou o site) já conhece; `null` na primeira
 * publicação (sem histórico para comparar). `hoje` é "AAAA-MM-DD". Nunca lança exceção.
 */
export function validarTabelas(entrada: unknown, base: TabelasPublicadas | null, hoje: string): ResultadoValidacao {
  try {
    const raiz = lerObjeto(entrada, 'raiz');
    if (typeof raiz.esquema === 'number' && raiz.esquema > 1) recusar('esquema-futuro', `esquema ${raiz.esquema} não suportado`);
    if (raiz.esquema !== 1) recusar('formato', 'esquema deve ser 1');
    const publicadoEm = raiz.publicadoEm;
    if (typeof publicadoEm !== 'string' || !REGEX_INSTANTE.test(publicadoEm) || Number.isNaN(Date.parse(publicadoEm))) {
      recusar('formato', 'publicadoEm inválido');
    }

    const sm = lerObjeto(raiz.salarioMinimo, 'salarioMinimo');
    const te = lerObjeto(raiz.teto, 'teto');
    const novo: TabelasPublicadas = {
      esquema: 1,
      publicadoEm: publicadoEm as string,
      salarioMinimo: {
        fonte: lerTexto(sm.fonte, 'salarioMinimo.fonte'),
        conferidoEm: lerData(sm.conferidoEm, 'salarioMinimo.conferidoEm'),
        vigencias: lerVigencias(sm.vigencias, 'salarioMinimo'),
      },
      teto: {
        fonte: lerTexto(te.fonte, 'teto.fonte'),
        conferidoEm: lerData(te.conferidoEm, 'teto.conferidoEm'),
        vigencias: lerVigencias(te.vigencias, 'teto'),
      },
      correcao: lerCorrecao(raiz.correcao),
      tabua: lerTabua(raiz.tabua),
    };

    // 6. Datas no futuro (vale também sem base).
    dataNoMaximoDoisDiasAdiante(novo.publicadoEm, hoje, 'publicadoEm');
    dataNoMaximoDoisDiasAdiante(novo.salarioMinimo.conferidoEm, hoje, 'salarioMinimo.conferidoEm');
    dataNoMaximoDoisDiasAdiante(novo.teto.conferidoEm, hoje, 'teto.conferidoEm');
    dataNoMaximoDoisDiasAdiante(novo.correcao.conferidoEm, hoje, 'correcao.conferidoEm');
    dataNoMaximoDoisDiasAdiante(novo.tabua.conferidoEm, hoje, 'tabua.conferidoEm');
    dataNoMaximoDoisDiasAdiante(novo.tabua.publicadaEm, hoje, 'tabua.publicadaEm');
    if (novo.tabua.ano > Number(hoje.slice(0, 4))) recusar('faixa', 'tabua.ano depois do ano corrente');

    const descartadas: SerieTabela[] = [];
    if (!base) return { ok: true, tabelas: novo, descartadas };

    // 4 e 5. Só acrescenta; faixas do que é novo.
    historicoDasVigencias(novo.salarioMinimo.vigencias, base.salarioMinimo.vigencias, 'salarioMinimo');
    faixasDasVigencias(novo.salarioMinimo.vigencias, base.salarioMinimo.vigencias, 'salarioMinimo', 0.95, 1.3, 1.25, hoje);
    historicoDasVigencias(novo.teto.vigencias, base.teto.vigencias, 'teto');
    faixasDasVigencias(novo.teto.vigencias, base.teto.vigencias, 'teto', 0.95, 1.15, 1.15, hoje);
    historicoDaCorrecao(novo.correcao, base.correcao, hoje);
    if (novo.tabua.ano === base.tabua.ano) {
      const igual = Object.keys(base.tabua.expectativa).every((i) => novo.tabua.expectativa[i] === base.tabua.expectativa[i]);
      if (!igual) recusar('historico', 'tabua: valores do mesmo ano foram alterados');
    } else if (novo.tabua.ano > base.tabua.ano) {
      // Ano novo: a expectativa muda pouco de um ano para o outro (IBGE 2022: -1,13 aos 40 anos, efeito da covid).
      for (const idade of Object.keys(base.tabua.expectativa)) {
        if (Math.abs(novo.tabua.expectativa[idade] - base.tabua.expectativa[idade]) > 1.5) recusar('faixa', `tabua: expectativa aos ${idade} anos muda mais de 1,5 ano`);
      }
    }

    // 7. Cobertura por série: a base melhor vence.
    const fim = (l: Vigencia[]) => l[l.length - 1].desde;
    const resultado: TabelasPublicadas = { ...novo };
    if (fim(novo.salarioMinimo.vigencias) < fim(base.salarioMinimo.vigencias)) {
      resultado.salarioMinimo = base.salarioMinimo;
      descartadas.push('salarioMinimo');
    }
    if (fim(novo.teto.vigencias) < fim(base.teto.vigencias)) {
      resultado.teto = base.teto;
      descartadas.push('teto');
    }
    if (novo.correcao.ultimaCompetencia < base.correcao.ultimaCompetencia) {
      resultado.correcao = base.correcao;
      descartadas.push('correcao');
    }
    if (novo.tabua.ano < base.tabua.ano) {
      resultado.tabua = base.tabua;
      descartadas.push('tabua');
    }
    return { ok: true, tabelas: resultado, descartadas };
  } catch (e) {
    const r = e as Partial<Recusa>;
    if (r && typeof r.motivo === 'string') return { ok: false, motivo: r.motivo, detalhe: r.detalhe ?? '' };
    return { ok: false, motivo: 'formato', detalhe: 'arquivo não reconhecido' };
  }
}

/** Valida o texto bruto baixado ou gravado: tamanho, JSON e depois o conteúdo. */
export function validarTexto(texto: string, base: TabelasPublicadas | null, hoje: string): ResultadoValidacao {
  if (typeof texto !== 'string' || texto.length > TAMANHO_MAXIMO) return { ok: false, motivo: 'tamanho', detalhe: 'arquivo acima de 200 KB' };
  let dados: unknown;
  try {
    dados = JSON.parse(texto);
  } catch {
    return { ok: false, motivo: 'json', detalhe: 'não é JSON' };
  }
  return validarTabelas(dados, base, hoje);
}
