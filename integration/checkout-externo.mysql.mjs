import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { validarUrlTeste } from './mysql-guard.mjs';

validarUrlTeste(process.env.DATABASE_URL);
const localFetch = globalThis.fetch;
const comprador = randomUUID() + '@testuser.com';
Object.assign(process.env, {
  NODE_ENV: 'development', PAYMENT_MODE: 'mp_test', JWT_SECRET: randomBytes(32).toString('hex'),
  MP_TEST_PAGADOR_EMAIL: comprador, MP_TEST_ACCESS_TOKEN: 'credencial-ficticia',
  MP_TEST_VENDEDOR_ID: '654321', MP_TEST_PAGADOR_ID: '123456',
  MP_TEST_CREDENCIAL_CONFIRMADA: 'ASSINATURAS_TESTE', mercado_pago_access_token: '',
  MP_BACK_URL: 'https://homologacao.example.invalid/checkout/success',
});

let tentativa, chamadas = 0;
let assinatura = randomUUID();
let situacaoExterna = 'authorized';
let modoCriacao;
let buscasVazias = false;
let temFaturas = false;
let erroFaturas = false;
let pagadorBusca = 123456;
let titularId = 654321;
let vendedorAssinaturaId = 654321;
let vendedorPagamentoId = 654322;
let pagadorPagamentoId = 123456;
let emailPagamento = comprador;
let idFatura = 7890123;
let detalhePagamento = 'accredited';
let posts = 0;
const checkoutUrl = 'https://www.mercadopago.com.br/subscriptions/checkout?fixture=1';
const pagamentoId = '8675309';
globalThis.fetch = async (input, opts) => {
  chamadas++;
  const url = new URL(input);
  assert.equal(url.origin, 'https://api.mercadopago.com');
  assert.equal(new Headers(opts.headers).get('authorization'), 'Bearer credencial-ficticia');
  if (url.pathname === '/preapproval/') {
    posts++;
    const dados = JSON.parse(opts.body);
    tentativa = dados.external_reference;
    assert.equal(dados.payer_email, comprador);
    assert.equal(new Headers(opts.headers).get('x-idempotency-key'), tentativa);
    assert.equal(dados.status, 'pending');
    assert.equal(dados.back_url, process.env.MP_BACK_URL);
    if (modoCriacao === 'recusa') return Response.json({ message: 'Invalid back_url: segredo@example.invalid' }, { status: 400 });
    if (modoCriacao === 'conflito') return Response.json({ message: 'Idempotency conflict' }, { status: 409 });
    if (modoCriacao === 'timeout') throw new DOMException('Timeout', 'TimeoutError');
    return Response.json({ id: assinatura, init_point: checkoutUrl });
  }
  if (url.pathname === '/preapproval/search') {
    return Response.json({ paging: { offset: 0, limit: 100, total: buscasVazias ? 0 : 1 },
      results: buscasVazias ? [] : [{ id: assinatura, external_reference: tentativa, payer_id: pagadorBusca, collector_id: vendedorAssinaturaId }] });
  }
  if (url.pathname === '/preapproval/' + assinatura) {
    return Response.json({ id: assinatura, status: situacaoExterna, external_reference: tentativa, payer_id: 123456, collector_id: vendedorAssinaturaId,
      reason: 'Academia Krypton - Plano Pro', init_point: checkoutUrl,
      auto_recurring: { frequency: 1, frequency_type: 'months', currency_id: 'BRL', transaction_amount: 149 },
    });
  }
  if (url.pathname === '/users/me') return Response.json({ id: titularId });
  if (url.pathname === '/authorized_payments/search') {
    assert.equal(url.searchParams.has('limit'), false);
    if (erroFaturas && !url.searchParams.has('payment_id')) return Response.json({ message: 'Bad request' }, { status: 400 });
    if (url.searchParams.has('payment_id')) assert.equal(url.searchParams.get('payment_id'), pagamentoId);
    else assert.equal(url.searchParams.get('preapproval_id'), assinatura);
    const results = situacaoExterna === 'canceled'
      ? (temFaturas ? [{ id: 1 }] : [])
      : [{ id: idFatura, preapproval_id: assinatura, payment: { id: pagamentoId, status: 'approved', status_detail: detalhePagamento },
        currency_id: 'BRL', transaction_amount: 149 }];
    return Response.json({ paging: { offset: 0, limit: 20, total: results.length }, results });
  }
  assert.equal(url.pathname, '/v1/payments/' + pagamentoId);
  return Response.json({ id: pagamentoId, live_mode: true, status: 'approved', status_detail: detalhePagamento,
    currency_id: 'BRL', transaction_amount: 149, transaction_amount_refunded: 0,
    collector_id: vendedorPagamentoId, payer: { id: pagadorPagamentoId, email: emailPagamento } });
};

const { default: express } = await import('express');
const { default: jwt } = await import('jsonwebtoken');
const { default: prisma } = await import('../src/lib/prisma.js');
const { default: checkout } = await import('../src/routes/checkout.routes.js');

test('checkout externo com provedor mock reconcilia live_mode true de forma idempotente', async t => {
  const app = express();
  app.use(express.json());
  app.use('/api/checkout', checkout);
  const servidor = app.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  const origem = 'http://127.0.0.1:' + servidor.address().port;
  const ids = [];
  t.after(async () => {
    await new Promise(resolve => servidor.close(resolve));
    try {
      await prisma.transacoes_pagamento.deleteMany({ where: { usuario_id: { in: ids } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: ids } } });
    } finally { await prisma.$disconnect(); }
  });
  async function criarConta(email) {
    const conta = await prisma.usuarios.create({ data: { nome: 'Comprador fictício', email } });
    ids.push(conta.id);
    return conta;
  }
  async function chamar(u, rota, dados, esperado, origin = origem) {
    const resposta = await localFetch(origem + '/api/checkout' + rota, {
      method: dados ? 'POST' : 'GET',
      headers: { Origin: origin, 'Content-Type': 'application/json',
        Authorization: 'Bearer ' + jwt.sign({ id: u.id, versao_sessao: 0 }, process.env.JWT_SECRET) },
      body: dados ? JSON.stringify(dados) : undefined,
    });
    const json = await resposta.json();
    assert.equal(resposta.status, esperado, JSON.stringify(json));
    return json;
  }
  const dono = await criarConta(comprador);
  const outro = await criarConta(randomUUID() + '@example.invalid');
  assert.equal((await chamar(dono, '/demo/planos/pro', null, 200)).mercadoPagoExterno, true);
  assert.equal((await chamar(outro, '/demo/planos/pro', null, 200)).mercadoPagoExterno, false);
  const iniciar = { tipoPlano: 'pro', metodo: 'mercadopago_teste' };
  await chamar(outro, '', iniciar, 503);
  assert.equal(chamadas, 0);
  modoCriacao = 'recusa';
  const log = t.mock.method(console, 'error', () => {});
  await chamar(dono, '', iniciar, 503);
  assert.equal((await prisma.checkout_tentativas.findUnique({ where: { id: tentativa } })).status, 'recusado');
  const diagnostico = JSON.stringify(log.mock.calls[0].arguments);
  assert.match(diagnostico, /retorno_invalido/);
  assert.doesNotMatch(diagnostico, /segredo|credencial-ficticia/);
  log.mock.restore();

  for (const modo of ['conflito', 'timeout']) {
    assinatura = randomUUID();
    modoCriacao = modo;
    situacaoExterna = 'pending';
    const antes = posts;
    await chamar(dono, '', iniciar, 503);
    const reservada = tentativa;
    const retomar = '/demo/' + reservada + '/retomar';
    await chamar(dono, '', iniciar, 409);
    assert.equal(posts, antes + 1, 'apenas um POST remoto, mesmo no timeout');
    assert.equal((await prisma.checkout_tentativas.findUnique({ where: { id: reservada } })).status, 'pendente');
    await chamar(outro, retomar, {}, 404);
    await chamar(dono, retomar, {}, 403, 'https://outro.example.invalid');
    buscasVazias = true;
    assert.equal((await chamar(dono, retomar, {}, 200)).motivo, 'assinatura_nao_encontrada');
    await chamar(dono, '', iniciar, 409);
    buscasVazias = false;
    pagadorBusca = 654321;
    assert.equal((await chamar(dono, retomar, {}, 200)).motivo, 'dados_incompativeis');
    pagadorBusca = 123456;
    assert.deepEqual(await chamar(dono, retomar, {}, 200), { status: 'aguardando', url: checkoutUrl });
    assert.equal((await prisma.checkout_tentativas.findUnique({ where: { id: reservada } })).mp_preapproval_id, assinatura);
    situacaoExterna = 'canceled';
    temFaturas = true;
    assert.equal((await chamar(dono, retomar, {}, 200)).status, 'revisao_manual');
    await chamar(dono, '', iniciar, 409);
    temFaturas = false;
    assert.deepEqual(await chamar(dono, retomar, {}, 200), { status: 'recusado' });
    assert.equal(posts, antes + 1, 'reconciliação não cria assinatura');
  }
  assinatura = randomUUID();
  modoCriacao = undefined;
  situacaoExterna = 'authorized';
  const totalAntes = posts;
  const resultados = await Promise.allSettled([
    chamar(dono, '', iniciar, 201), chamar(dono, '', iniciar, 201),
  ]);
  const abertas = resultados.filter(r => r.status === 'fulfilled');
  assert.equal(abertas.length, 1);
  assert.equal(resultados.find(r => r.status === 'rejected').reason.actual, 409);
  assert.equal(posts, totalAntes + 1);
  const aberta = abertas[0].value;
  assert.equal(aberta.tentativaId, tentativa);
  await chamar(dono, '', iniciar, 409);
  await chamar(outro, '/status/' + tentativa, null, 404);
  await chamar(dono, '/demo/' + tentativa + '/mercadopago', { acao: 'aprovar' }, 404);
  await chamar(dono, '/demo/' + tentativa, { acao: 'aprovar' }, 404);
  assert.equal((await chamar(dono, '/status/' + tentativa, null, 200)).status, 'aguardando');
  assert.equal(await prisma.planos.count({ where: { usuario_id: dono.id } }), 0);
  const historico = '/demo/historico';
  const pendencias = await chamar(dono, historico, null, 200);
  assert.equal(pendencias.length, 1);
  assert.equal(pendencias[0].tentativa_id, tentativa);
  assert.equal(pendencias[0].status, 'pending');
  assert.deepEqual(await chamar(outro, historico, null, 200), []);
  assert.equal(await prisma.transacoes_pagamento.count({ where: { usuario_id: dono.id } }), 0);
  const { reconciliarCheckout } = await import('../src/services/checkout.service.js');
  assert.deepEqual(await reconciliarCheckout(tentativa, { dryRun: true }), {
    status: 'diagnostico', assinatura: 'authorized', pagamento_aprovado: false,
    motivo: 'pagamento_incompativel', falhas_pagamento: ['vendedor_pagamento_divergente', 'live_mode_true'], plano_ativado: false,
    ambiente_contas: 'nao_comprovado', vinculos_identidade: [{ coletor: 'diverge', pagador: 'coincide' }],
  });
  vendedorPagamentoId = 654321;
  assert.equal((await reconciliarCheckout(tentativa, { dryRun: true })).pagamento_aprovado, true,
    'live_mode true só é aceito com titular, vendedor e comprador de teste vinculados');
  vendedorPagamentoId = 654322;
  titularId = 654322;
  assert.deepEqual((await reconciliarCheckout(tentativa, { dryRun: true })).falhas_pagamento,
    ['titular_credencial_divergente', 'vendedor_pagamento_divergente', 'live_mode_true']);
  titularId = 654321;
  vendedorPagamentoId = 654321;
  pagadorPagamentoId = 999999;
  assert.deepEqual((await reconciliarCheckout(tentativa, { dryRun: true })).falhas_pagamento,
    ['pagador_pagamento_divergente', 'live_mode_true']);
  pagadorPagamentoId = 123456;
  idFatura = 'invalida';
  assert.equal((await reconciliarCheckout(tentativa, { dryRun: true })).pagamento_aprovado, false);
  idFatura = 7890123;
  vendedorAssinaturaId = 654322;
  assert.deepEqual(await reconciliarCheckout(tentativa, { dryRun: true }), {
    status: 'revisao_manual', motivo: 'dados_incompativeis', validacao: 'vendedor',
  });
  vendedorAssinaturaId = 654321;
  detalhePagamento = 'refunded';
  assert.equal((await reconciliarCheckout(tentativa, { dryRun: true })).pagamento_aprovado, false);
  detalhePagamento = 'accredited';
  assert.equal(await prisma.planos.count({ where: { usuario_id: dono.id } }), 0);
  assert.equal((await prisma.checkout_tentativas.findUnique({ where: { id: tentativa } })).status, 'aguardando');
  erroFaturas = true;
  const retomar = '/demo/' + tentativa + '/retomar';
  await chamar(dono, retomar, { somenteVerificar: true }, 503);
  assert.equal(await prisma.planos.count({ where: { usuario_id: dono.id } }), 0);
  assert.equal((await reconciliarCheckout(tentativa, { dryRun: true, pagamentoId })).pagamento_aprovado, true);
  assert.equal(await prisma.planos.count({ where: { usuario_id: dono.id } }), 0);
  const verificacoes = await Promise.all(Array.from({ length: 2 }, () =>
    chamar(dono, retomar, { somenteVerificar: true, pagamentoId }, 200)));
  assert.deepEqual(verificacoes.map(item => item.status), ['confirmado', 'confirmado']);
  assert.equal((await chamar(dono, retomar, { somenteVerificar: true, pagamentoId }, 200)).status, 'confirmado');
  assert.equal(await prisma.planos.count({ where: { usuario_id: dono.id } }), 1);
  assert.equal(posts, totalAntes + 1, 'a recuperação consultou o pagamento existente sem um novo POST');
  assert.deepEqual((await chamar(dono, historico, null, 200)).map(item => item.status), ['approved']);
  assert.equal((await chamar(dono, '/status/' + tentativa, null, 200)).status, 'confirmado');
  assert.equal(await prisma.planos.count({ where: { usuario_id: dono.id, ativo: true } }), 1);
  assert.deepEqual(await prisma.transacoes_pagamento.findMany({
    where: { usuario_id: dono.id }, select: { origem: true, status: true, moeda: true, valor_centavos: true },
  }), [{ origem: 'mercadopago_test', status: 'approved', moeda: 'BRL', valor_centavos: 14900 }]);
});
