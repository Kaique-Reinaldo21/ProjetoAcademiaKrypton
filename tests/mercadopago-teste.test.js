import assert from 'node:assert/strict';
import test from 'node:test';
import { retornoLocalMercadoPago, validarCredencialTesteMercadoPago, validarPagadorTeste, urlExternaMercadoPago } from '../src/config/mercadopago-teste.js';
import { criarCheckoutAssinatura, obterPagamentoAprovado, diagnosticarPagamento, consultarFatura, consultarAssinatura, buscarAssinaturasPorPagador } from '../src/gatewary/mercadopago.js';

const env = {
  PAYMENT_MODE: 'mp_test', NODE_ENV: 'development',
  DATABASE_URL: 'mysql://fixture:ficticio@127.0.0.1:3307/academia_kripton_checkout_test',
  MP_TEST_ACCESS_TOKEN: 'somente-fixture', MP_TEST_CREDENCIAL_CONFIRMADA: 'ASSINATURAS_TESTE',
  MP_TEST_PAGADOR_EMAIL: 'comprador@example.invalid', MP_BACK_URL: 'https://homologacao.example.invalid/checkout/success',
  mercado_pago_access_token: '', RENDER: '', DEMO_DEPLOYMENT: '', RENDER_EXTERNAL_HOSTNAME: '',
};

test('modo externo exige opt-in, conta de teste e banco local dedicado', () => {
  for (const destino of ['localhost', '127.0.0.1:3308', '[::1]:3309']) {
    assert.doesNotThrow(() => validarCredencialTesteMercadoPago({ ...env,
      DATABASE_URL: 'mysql://fixture:ficticio@' + destino + '/academia_kripton_checkout_test',
    }));
  }
  assert.equal(validarCredencialTesteMercadoPago(env).pagador, 'comprador@example.invalid');
  for (const alteracao of [
    { PAYMENT_MODE: 'demo' }, { NODE_ENV: 'production' }, { RENDER: 'true' }, { DEMO_DEPLOYMENT: 'academico_oficial' },
    { DATABASE_URL: env.DATABASE_URL.replace('127.0.0.1', '147.224.191.149') },
    { DATABASE_URL: env.DATABASE_URL + '?socket=/tmp/mysql.sock' },
    { DATABASE_URL: env.DATABASE_URL.replace('academia_kripton_checkout_test', 'krypton_oficial') }, { MP_TEST_CREDENCIAL_CONFIRMADA: '' },
    { MP_TEST_ACCESS_TOKEN: '' }, { mercado_pago_access_token: 'fixture-legado' },
  ]) assert.throws(() => validarCredencialTesteMercadoPago({ ...env, ...alteracao }), e => e.codigo.startsWith('mp_teste_'));
  assert.throws(() => validarPagadorTeste('outro@example.invalid', env), { codigo: 'mp_teste_pagador' });
  for (const url of ['http://mercadopago.com.br', 'https://mercadopago.com.br.evil.invalid', 'https://x@mercadopago.com.br', 'https://mercadopago.com.br:3000']) {
    assert.throws(() => urlExternaMercadoPago(url), { codigo: 'mp_url_invalida' });
  }
});

test('gateway reutiliza preapproval, envia chave idempotente e só comprova pagamento de teste', async t => {
  const anterior = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [k, v] of Object.entries(anterior)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  let chamadas = 0;
  let falharCaminho;
  const pagamentoValido = { id: 1234, live_mode: false, status: 'approved', status_detail: 'accredited',
    currency_id: 'BRL', transaction_amount: 89, transaction_amount_refunded: 0 };
  let pagamento = pagamentoValido;
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    chamadas++;
    const url = new URL(input);
    assert.equal(url.hostname, 'api.mercadopago.com');
    const headers = new Headers(options.headers);
    assert.equal(headers.get('authorization'), 'Bearer somente-fixture');
    if (url.pathname === falharCaminho) {
      return Response.json({ error: 'bad_request', cause: [{ description: 'segredo@example.invalid' }] }, { status: 400 });
    }
    if (url.pathname === '/preapproval/') {
      assert.equal(headers.get('x-idempotency-key'), 'tentativa-fixture');
      const body = JSON.parse(options.body);
      assert.equal(body.status, 'pending');
      assert.equal(body.external_reference, 'tentativa-fixture');
      assert.equal(body.payer_email, env.MP_TEST_PAGADOR_EMAIL);
      return Response.json({ id: 'assinatura-fixture', init_point: 'https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id=fixture' });
    }
    if (url.pathname === '/authorized_payments/search') {
      assert.equal(url.searchParams.has('limit'), false);
      const porPagamento = url.searchParams.has('payment_id');
      if (porPagamento) assert.equal(url.searchParams.get('payment_id'), '1234');
      else assert.equal(url.searchParams.get('preapproval_id'), 'assinatura-fixture');
      const pagina = Number(url.searchParams.get('offset'));
      return Response.json({ paging: { offset: pagina, limit: 1, total: porPagamento ? 1 : 2 }, results: [{
        preapproval_id: pagina || porPagamento ? 'assinatura-fixture' : 'outra-assinatura',
        payment: { id: 1234, status: 'approved' }, currency_id: 'BRL', transaction_amount: '89.00',
      }] });
    }
    assert.equal(url.pathname, '/v1/payments/1234');
    return Response.json(pagamento);
  });
  await assert.rejects(criarCheckoutAssinatura({ tipo: 'basico', email: 'terceiro@example.invalid', tentativaId: 'tentativa-fixture' }),
    { codigo: 'mp_teste_pagador' });
  assert.equal(chamadas, 0);
  assert.equal((await criarCheckoutAssinatura({ tipo: 'basico', email: env.MP_TEST_PAGADOR_EMAIL, tentativaId: 'tentativa-fixture' })).id, 'assinatura-fixture');
  assert.equal((await obterPagamentoAprovado('assinatura-fixture', 'basico')).id, '1234');
  const opcoes = { pagamentoId: '1234' };
  const diagnosticar = () => diagnosticarPagamento('assinatura-fixture', 'basico', opcoes);
  for (const [alteracao, falha] of [
    [{ live_mode: true }, 'live_mode_true'],
    [{ live_mode: undefined }, 'live_mode_ausente'],
    [{ live_mode: 'false' }, 'live_mode_invalido'],
    [{ live_mode: null }, 'live_mode_invalido'],
    [{ id: 'id-privado@example.invalid' }, 'id_pagamento_divergente'],
    [{ status: 'pending' }, 'status_nao_aprovado'],
    [{ status_detail: 'partially_refunded' }, 'status_detail_estorno_parcial'],
    [{ transaction_amount_refunded: 10 }, 'transaction_amount_refunded_diferente_de_zero_ou_invalido'],
    [{ transaction_amount_refunded: 'estorno-privado' }, 'transaction_amount_refunded_diferente_de_zero_ou_invalido'],
    [{ currency_id: 'USD' }, 'currency_id_diferente_de_brl'],
    [{ transaction_amount: 149 }, 'transaction_amount_divergente'],
  ]) {
    pagamento = { ...pagamentoValido, ...alteracao };
    assert.deepEqual(await diagnosticar(), {
      pagamento_aprovado: false, motivo: 'pagamento_incompativel', falhas_pagamento: [falha],
    });
    assert.equal(await obterPagamentoAprovado('assinatura-fixture', 'basico', opcoes), null);
  }
  const assinatura = { collector_id: 11, payer_id: '22' };
  for (const [participantes, vinculo] of [
    // Mesmo os marcadores de teste fornecidos ao lado dos IDs não atestam o ambiente.
    [{ collector_id: '11', payer: { id: 22, tags: ['test_user'] }, tags: ['test_user'] },
      { coletor: 'coincide', pagador: 'coincide' }],
    [{ collector_id: 11, payer: { id: 22, tags: ['normal'] } },
      { coletor: 'coincide', pagador: 'coincide' }],
    [{ collector_id: 33, payer: { id: 44 } }, { coletor: 'diverge', pagador: 'diverge' }],
    [{ collector_id: {}, payer: null }, { coletor: 'inconclusivo', pagador: 'inconclusivo' }],
  ]) {
    pagamento = { ...pagamentoValido, ...participantes, live_mode: true };
    assert.deepEqual(await diagnosticarPagamento('assinatura-fixture', 'basico', { ...opcoes, assinatura }), {
      pagamento_aprovado: false, motivo: 'pagamento_incompativel', falhas_pagamento: ['live_mode_true'],
      ambiente_contas: 'nao_comprovado', vinculos_identidade: [vinculo],
    });
    assert.equal(await obterPagamentoAprovado('assinatura-fixture', 'basico', opcoes), null);
  }
  pagamento = { ...pagamentoValido, status: 'rejected', currency_id: 'USD' };
  assert.deepEqual((await diagnosticar()).falhas_pagamento, ['status_nao_aprovado', 'currency_id_diferente_de_brl']);
  pagamento = pagamentoValido;
  assert.deepEqual(await diagnosticar(), { pagamento_aprovado: true, motivo: 'pagamento_elegivel' });
  const comprovar = () => obterPagamentoAprovado('assinatura-fixture', 'basico');
  for (const [caminho, operacao, consulta] of [
    ['/preapproval/assinatura-fixture', 'consultar_assinatura', () => consultarAssinatura('assinatura-fixture')],
    ['/preapproval/search', 'buscar_assinaturas', () => buscarAssinaturasPorPagador(env.MP_TEST_PAGADOR_EMAIL)],
    ['/authorized_payments/100', 'consultar_fatura', () => consultarFatura('100')],
    ['/authorized_payments/search', 'buscar_faturas', comprovar],
    ['/v1/payments/1234', 'consultar_pagamento', comprovar],
  ]) {
    falharCaminho = caminho;
    await assert.rejects(consulta, erro => {
      assert.match(erro.diagnostico.endpoint, /^GET \/(?:preapproval|authorized_payments|v1\/payments)/);
      assert.doesNotMatch(erro.diagnostico.endpoint, /assinatura-fixture|1234|@/);
      assert.equal(erro.diagnostico.codigoProvedor, 'bad_request');
      assert.equal(erro.diagnostico.operacao, operacao);
      assert.equal(erro.diagnostico.statusHttp, 400);
      assert.equal(erro.diagnostico.recusaDefinitiva, false);
      assert.doesNotMatch(JSON.stringify(erro), /segredo|somente-fixture/);
      return true;
    });
  }
  process.env.RENDER = 'true';
  const total = chamadas;
  await assert.rejects(consultarFatura('1234'), { codigo: 'mp_teste_ambiente' });
  assert.equal(chamadas, total);
});

test('controles de simulação recusam uma tentativa de assinatura externa', async t => {
  const anterior = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [k, v] of Object.entries(anterior)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  const { checkoutMetodos } = await import('../src/services/checkout-metodos.service.js');
  const externo = { id: 'assinatura-externa-fixture', usuario_id: 42, metodo: 'mercadopago' };
  const escrita = t.mock.fn(async () => { throw Error('O simulador não deve gravar uma tentativa externa.'); });
  const db = { checkout_tentativas: {
    updateMany: escrita,
    findFirst: async ({ where }) => {
      assert.equal(where.usuario_id, externo.usuario_id);
      assert.equal(where.id, externo.id);
      return where.metodo === externo.metodo ? externo : null;
    },
  } };
  await assert.rejects(checkoutMetodos.simularResposta(externo.usuario_id, externo.id, 'aprovar', db), { status: 404 });
  assert.equal(escrita.mock.callCount(), 0);
});

test('retorno de homologação usa apenas uma origem loopback configurada', () => {
  assert.equal(retornoLocalMercadoPago({}), 'http://localhost:3000/dashboard.html#faturas');
  assert.equal(retornoLocalMercadoPago({ MP_TEST_ORIGEM_LOCAL: 'http://127.0.0.1:4321' }),
    'http://127.0.0.1:4321/dashboard.html#faturas');
  for (const origem of ['https://exemplo.invalid', 'http://localhost@exemplo.invalid',
    'http://localhost/caminho', 'http://localhost/?token=abc', 'http://localhost/#hash']) {
    assert.throws(() => retornoLocalMercadoPago({ MP_TEST_ORIGEM_LOCAL: origem }), { codigo: 'mp_teste_origem_local' });
  }
});
