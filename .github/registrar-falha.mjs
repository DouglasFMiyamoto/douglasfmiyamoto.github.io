/*
 * Passo das Actions que decide se uma falha temporária da fonte deve deixar a execução vermelha.
 *
 *   node .github/registrar-falha.mjs <arquivo do contador> <ok|temporaria> [--commitar]
 *
 * 1ª falha temporária: aviso (::warning::), execução verde; contador 0 -> 1.
 * 2ª seguida (ou mais): ::error:: e saída 1 (execução vermelha, o GitHub manda e-mail).
 * Execução que deu certo: contador volta a 0. Falha real no meio não zera: temporária, real, temporária
 * deixa vermelho na 2ª temporária.
 * Com --commitar, o arquivo do contador é commitado e enviado só quando o valor mudou (cada commit
 * dispara um deploy do Pages, então nada de commit diário).
 */
import { execFileSync } from 'node:child_process';

import { registrar } from './falha-temporaria.mjs';

const [arquivo, resultado, ...opcoes] = process.argv.slice(2);
if (!arquivo || !['ok', 'temporaria'].includes(resultado)) throw new Error('Uso: registrar-falha.mjs <arquivo> <ok|temporaria> [--commitar]');

const { mudou, falhar } = registrar(arquivo, resultado);

if (mudou && opcoes.includes('--commitar')) {
  const git = (...args) => execFileSync('git', args, { stdio: 'inherit' });
  git('config', 'user.name', 'github-actions[bot]');
  git('config', 'user.email', '41898283+github-actions[bot]@users.noreply.github.com');
  git('add', arquivo);
  git('commit', '-m', resultado === 'ok' ? `Robô: fonte voltou ao normal (${arquivo})` : `Robô: falha temporária da fonte (${arquivo})`);
  // Até 3 tentativas (outro robô pode ter empurrado no meio). Se não der, não derruba a execução por
  // causa do push: a decisão de falhar usa o valor em memória, só o contador deixa de ser persistido.
  let enviado = false;
  for (let i = 1; i <= 3 && !enviado; i++) {
    try {
      git('pull', '--rebase');
      git('push');
      enviado = true;
    } catch (e) {
      console.warn(`Envio do contador falhou (tentativa ${i}): ${e.message}`);
    }
  }
  if (!enviado) console.log('::warning::Não consegui enviar o contador de falhas temporárias (push falhou 3 vezes); ele não foi persistido.');
}

if (falhar) {
  console.log('::error::A fonte falhou de forma temporária em 2 execuções seguidas: veja o log. Dados anteriores mantidos.');
  process.exitCode = 1;
} else if (resultado === 'temporaria') {
  console.log('::warning::A fonte está instável (falha temporária, ex.: timeout ou HTTP 5xx). Dados anteriores mantidos; se repetir na próxima execução, a Action fica vermelha.');
}
