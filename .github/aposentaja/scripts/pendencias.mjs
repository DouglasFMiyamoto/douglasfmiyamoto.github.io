/**
 * Tarefas manuais que a Action não consegue fazer sozinha (teto, mínimo do ano e tábua do IBGE).
 * Devolve a lista de pendências para a Action abrir uma issue e, quando passou do prazo, ficar vermelha.
 */
const temVigenciaDoAno = (vigencias, ano) => vigencias.some((v) => v.desde.startsWith(`${ano}-`));

/** `dados` = JSON a publicar; `hoje` = "AAAA-MM-DD". */
export function pendenciasManuais(dados, hoje) {
  const ano = Number(hoje.slice(0, 4));
  const mes = Number(hoje.slice(5, 7));
  const mmdd = hoje.slice(5);
  const lista = [];

  if (!temVigenciaDoAno(dados.salarioMinimo.vigencias, ano)) {
    lista.push({
      id: `minimo-${ano}`,
      titulo: `AposentaJá: incluir o salário mínimo de ${ano}`,
      texto: `O Banco Central (SGS 1619) ainda não trouxe o salário mínimo de ${ano}. Incluir a entrada em .github/aposentaja/dados/manual.json (salarioMinimo.entradasManuais) com o decreto: {"desde":"${ano}-01","valor":0,"norma":"Decreto nº ..."}.`,
      vermelho: mmdd > '01-15',
    });
  }
  if (!temVigenciaDoAno(dados.teto.vigencias, ano)) {
    lista.push({
      id: `teto-${ano}`,
      titulo: `AposentaJá: incluir o teto do INSS de ${ano}`,
      texto: `Falta o teto de ${ano} em .github/aposentaja/dados/manual.json (teto.vigencias), com a norma (Portaria Interministerial MPS/MF publicada no DOU). Depois de 31/01 a Action fica vermelha.`,
      vermelho: mmdd > '01-31',
    });
  }
  if (mmdd >= '12-01' && dados.tabua.ano < ano - 1) {
    lista.push({
      id: `tabua-${ano}`,
      titulo: `AposentaJá: atualizar a tábua de mortalidade do IBGE (${ano - 1})`,
      texto: `A tábua em uso é a de ${dados.tabua.ano}. O IBGE publica a do ano anterior no fim de novembro. Atualizar manual.json (tabua) e conferir célula a célula com o arquivo ambos_os_sexos.xlsx.`,
      vermelho: true,
    });
  }
  if (mes === 1 || mes === 11) {
    lista.push({
      id: `lembrete-${hoje.slice(0, 7)}`,
      titulo: `AposentaJá: tarefas manuais de ${hoje.slice(0, 7)}`,
      texto:
        mes === 1
          ? 'Janeiro: incluir o mínimo (decreto) se o SGS ainda não tiver, o teto (portaria do DOU) e rodar `npm run sincronizar-tabelas` no app antes do próximo build.'
          : 'Novembro: o IBGE publica a tábua de mortalidade no fim do mês; atualizar a tábua em dezembro e rodar `npm run sincronizar-tabelas` no app.',
      vermelho: false,
    });
  }
  return lista;
}
