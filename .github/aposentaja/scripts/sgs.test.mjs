// Rodar: node --test .github/aposentaja/scripts/
import assert from 'node:assert/strict';
import test from 'node:test';

import { paraMapa } from './sgs.mjs';

test('aceita data DD/MM/AAAA e valor em texto', () => {
  assert.deepEqual(paraMapa([{ data: '01/10/2026', valor: '0.22' }]), { '2026-10': 0.22 });
});

test('valor vazio não vira 0', () => {
  assert.throws(() => paraMapa([{ data: '01/10/2026', valor: '' }]), /valor/);
  assert.throws(() => paraMapa([{ data: '01/10/2026', valor: '   ' }]), /valor/);
});

test('valor que não é texto (nulo, número, ausente) é recusado', () => {
  assert.throws(() => paraMapa([{ data: '01/10/2026', valor: null }]), /valor/);
  assert.throws(() => paraMapa([{ data: '01/10/2026', valor: 0.2 }]), /valor/);
  assert.throws(() => paraMapa([{ data: '01/10/2026' }]), /valor/);
});

test('valor que não é número', () => {
  assert.throws(() => paraMapa([{ data: '01/10/2026', valor: 'abc' }]), /valor/);
});

test('data fora do formato DD/MM/AAAA é recusada', () => {
  for (const data of ['2026-10-01', '1/10/2026', '01/13/2026', '31/02/2026', '', undefined, 20261001]) {
    assert.throws(() => paraMapa([{ data, valor: '1.0' }]), /data/);
  }
});

test('lista que não é lista', () => {
  assert.throws(() => paraMapa({}), /lista/);
});
