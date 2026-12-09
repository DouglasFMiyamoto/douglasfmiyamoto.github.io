/** Converte a resposta do SGS ([{ data: "DD/MM/AAAA", valor: "texto" }]) em { "AAAA-MM": número }, recusando o que não for exatamente isso. */
export function paraMapa(dados) {
  if (!Array.isArray(dados)) throw new Error('resposta do SGS não é uma lista');
  const mapa = {};
  for (const d of dados) {
    const m = typeof d?.data === 'string' ? d.data.match(/^(\d{2})\/(\d{2})\/(\d{4})$/) : null;
    const valido = m && new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])).toISOString().slice(0, 10) === `${m[3]}-${m[2]}-${m[1]}`;
    if (!valido) throw new Error(`data fora do formato DD/MM/AAAA: ${JSON.stringify(d?.data)}`);
    if (typeof d.valor !== 'string' || d.valor.trim() === '') throw new Error(`valor vazio ou que não é texto em ${d.data}`);
    const v = Number(d.valor);
    if (!Number.isFinite(v)) throw new Error(`valor inválido em ${d.data}`);
    mapa[`${m[3]}-${m[2]}`] = v;
  }
  return mapa;
}
