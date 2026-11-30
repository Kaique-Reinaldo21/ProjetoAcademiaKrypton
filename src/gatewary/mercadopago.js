// Integração de assinaturas. Nunca ative plano pelo retorno do navegador sem consultar o provedor.
import 'dotenv/config';
import { MercadoPagoConfig, PreApproval } from 'mercadopago';
import { emTesteMercadoPago, retornoLocalMercadoPago, urlExternaMercadoPago, validarCredencialTesteMercadoPago, validarPagadorTeste } from '../config/mercadopago-teste.js';
import { ErroGatewayCheckout, classificarErroGateway } from './erros-checkout.js';

export const PLANOS_MP = Object.freeze({
  basico: { nome: 'Básico', valor: 89.00 },
  pro: { nome: 'Pro', valor: 149.00 },
  elite: { nome: 'Elite', valor: 249.00 },
});

function bloquearGatewayNoDemo() {
  if (process.env.PAYMENT_MODE === 'demo') throw new ErroGatewayCheckout('gateway_desativado_demo', 'Mercado Pago desativado no modo demonstração.');
}

function tokenGateway() {
  bloquearGatewayNoDemo();
  if (emTesteMercadoPago()) return validarCredencialTesteMercadoPago().token;
  if (process.env.PAYMENT_MODE !== 'real' || !process.env.mercado_pago_access_token?.trim()) {
    throw new ErroGatewayCheckout('token_ausente', 'Gateway indisponível neste ambiente.');
  }
  return process.env.mercado_pago_access_token;
}

function cliente() {
  return new PreApproval(new MercadoPagoConfig({ accessToken: tokenGateway(), options: { redirect: 'error', ...(emTesteMercadoPago() && { timeout: 12000 }) } }));
}

export function validarConfiguracaoCheckout() {
  const falha = codigo => { throw new ErroGatewayCheckout(codigo, 'O pagamento está indisponível por uma configuração da academia. Entre em contato com o suporte.'); };
  tokenGateway();
  if (emTesteMercadoPago()) retornoLocalMercadoPago();
  let url;
  try { url = new URL(process.env.MP_BACK_URL); } catch { falha('retorno_invalido'); }
  if (url.pathname !== '/checkout/success' || url.search || url.hash || url.username || url.password ||
      (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) falha('retorno_invalido');
  if (emTesteMercadoPago() && (url.protocol !== 'https:' || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname) ||
      /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) || url.hostname.endsWith('.localhost'))) falha('retorno_teste_https');
  if (process.env.NODE_ENV !== 'production' && (url.hostname.endsWith('.onrender.com') || ['academiakripton.com.br', 'www.academiakripton.com.br'].includes(url.hostname))) falha('retorno_producao');
  return url;
}

export async function criarCheckoutAssinatura({ tipo, email, tentativaId }) {
  const plano = PLANOS_MP[tipo];
  if (!plano) throw new Error('Tipo de plano inválido.');

  const url = validarConfiguracaoCheckout();
  validarPagadorTeste(email);
  if (emTesteMercadoPago() && !await validarTitularCredencialTeste()) {
    throw new ErroGatewayCheckout('mp_teste_titular_divergente', 'A credencial não pertence ao vendedor de teste configurado.');
  }
  let assinatura;
  try {
    assinatura = await cliente().create({
    requestOptions: { idempotencyKey: tentativaId, ...(emTesteMercadoPago() && { retries: 0 }) },
    body: {
      reason: 'Academia Krypton - Plano ' + plano.nome,
      payer_email: email,
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: plano.valor,
        currency_id: 'BRL',
      },
      external_reference: tentativaId,
      back_url: url.toString(),
      status: 'pending',
    },
  });
  } catch (erro) {
    throw classificarErroGateway(erro, { criacao: emTesteMercadoPago(), operacao: 'criar_assinatura' });
  }
  if (typeof assinatura?.id !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(assinatura.id) || !assinatura.init_point) {
    throw new ErroGatewayCheckout('resposta_incompleta', 'O provedor não concluiu o checkout. Entre em contato com o suporte antes de tentar novamente.');
  }
  return { id: String(assinatura.id), url: urlExternaMercadoPago(assinatura.init_point) };
}

export async function consultarAssinatura(id) {
  if (emTesteMercadoPago()) return apiMercadoPago('consultar_assinatura', '/preapproval/' + encodeURIComponent(String(id)));
  const gateway = cliente();
  try {
    return await gateway.get({ id: String(id) });
  } catch (erro) {
    throw classificarErroGateway(erro, { operacao: 'consultar_assinatura' });
  }
}

function respostaInvalida(operacao) {
  return new ErroGatewayCheckout('resposta_invalida', 'O provedor retornou dados incompletos ou inconsistentes.', {
    operacao, motivo: 'formato_ou_paginacao_invalida',
  });
}

// Percorre as páginas retornadas pelo provedor usando o limite padrão do recurso.
async function* buscarPaginas(operacao, caminho, filtros) {
  let offset = 0;
  let totalAnterior;
  for (let pagina = 0; pagina < 100; pagina++) {
    const params = new URLSearchParams(filtros);
    if (offset) params.set('offset', String(offset));
    const dados = await apiMercadoPago(operacao, caminho + '?' + params);
    const paging = dados?.paging;
    if (!Array.isArray(dados?.results) || !Number.isSafeInteger(paging?.total) ||
        paging.offset !== offset || !Number.isSafeInteger(paging.limit) || paging.limit < 1 ||
        (totalAnterior !== undefined && paging.total !== totalAnterior) ||
        dados.results.length > paging.limit || offset + dados.results.length > paging.total ||
        (!dados.results.length && offset !== paging.total)) throw respostaInvalida(operacao);
    yield dados.results;
    totalAnterior = paging.total;
    offset += dados.results.length;
    if (offset === paging.total) return;
  }
  throw respostaInvalida(operacao);
}

export async function buscarAssinaturasPorPagador(email) {
  const encontrados = [];
  for await (const pagina of buscarPaginas('buscar_assinaturas', '/preapproval/search', { payer_email: email })) {
    encontrados.push(...pagina);
  }
  return encontrados;
}

export async function consultarFatura(id) {
  bloquearGatewayNoDemo();
  if (!idMercadoPagoValido(id)) throw respostaInvalida('consultar_fatura');
  const fatura = await apiMercadoPago('consultar_fatura', '/authorized_payments/' + encodeURIComponent(String(id)));
  if (!idMercadoPagoValido(fatura?.id) || String(fatura.id) !== String(id)) throw respostaInvalida('consultar_fatura');
  return fatura;
}

async function apiMercadoPago(operacao, caminho) {
  const token = tokenGateway();
  try {
    const resposta = await fetch('https://api.mercadopago.com' + caminho, {
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (!resposta.ok) {
      if (emTesteMercadoPago()) {
        const erro = await resposta.json().catch(() => null);
        throw classificarErroGateway({ ...erro, status: resposta.status }, { operacao });
      }
      throw new Error('Erro ao consultar faturas no Mercado Pago (HTTP ' + resposta.status + ').');
    }
    const dados = await resposta.json();
    if (emTesteMercadoPago() && (!dados || typeof dados !== 'object' || Array.isArray(dados))) {
      throw respostaInvalida(operacao);
    }
    return dados;
  } catch (erro) {
    if (emTesteMercadoPago() && !(erro instanceof ErroGatewayCheckout)) throw classificarErroGateway(erro, { operacao });
    throw erro;
  }
}

function buscarFaturas(filtros) {
  return buscarPaginas('buscar_faturas', '/authorized_payments/search', filtros);
}

export async function assinaturaSemFaturas(id) {
  for await (const faturas of buscarFaturas({ preapproval_id: id })) return faturas.length === 0;
  return false;
}

async function validarTitularCredencialTeste() {
  const { vendedorId } = validarCredencialTesteMercadoPago();
  const titular = await apiMercadoPago('consultar_titular_credencial', '/users/me');
  return idMercadoPagoValido(titular?.id) && String(titular.id) === vendedorId;
}

function idMercadoPagoValido(id) {
  return (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) ||
    (typeof id === 'string' && /^[1-9][0-9]{0,19}$/.test(id));
}

async function validarPagamentoTeste(pagamento, idEsperado, valorEsperado) {
  const falhas = [];
  const { vendedorId, pagadorId, pagador } = validarCredencialTesteMercadoPago();
  const titularConfere = await validarTitularCredencialTeste();
  const vendedorConfere = idMercadoPagoValido(pagamento.collector_id) && String(pagamento.collector_id) === vendedorId;
  const pagadorConfere = idMercadoPagoValido(pagamento.payer?.id) && String(pagamento.payer.id) === pagadorId &&
    typeof pagamento.payer?.email === 'string' && pagamento.payer.email.trim().toLowerCase() === pagador;
  if (!titularConfere) falhas.push('titular_credencial_divergente');
  if (!vendedorConfere) falhas.push('vendedor_pagamento_divergente');
  if (!pagadorConfere) falhas.push('pagador_pagamento_divergente');
  const identidadeTesteConfirmada = Boolean(titularConfere && vendedorConfere && pagadorConfere);
  if (pagamento.live_mode !== false && !(pagamento.live_mode === true && identidadeTesteConfirmada)) {
    falhas.push(pagamento.live_mode === true ? 'live_mode_true'
      : !Object.hasOwn(pagamento, 'live_mode') ? 'live_mode_ausente' : 'live_mode_invalido');
  }
  if (String(pagamento.id) !== String(idEsperado)) falhas.push('id_pagamento_divergente');
  if (pagamento.status !== 'approved') falhas.push('status_nao_aprovado');
  if (['partially_refunded', 'refunded'].includes(pagamento.status_detail)) {
    falhas.push(pagamento.status_detail === 'refunded' ? 'status_detail_estornado' : 'status_detail_estorno_parcial');
  }
  if (typeof pagamento.transaction_amount_refunded !== 'number' || !Number.isFinite(pagamento.transaction_amount_refunded) ||
      pagamento.transaction_amount_refunded !== 0) {
    falhas.push('transaction_amount_refunded_diferente_de_zero_ou_invalido');
  }
  if (pagamento.currency_id !== 'BRL') falhas.push('currency_id_diferente_de_brl');
  if (Number(pagamento.transaction_amount) !== valorEsperado) falhas.push('transaction_amount_divergente');
  return falhas;
}

function compararIdentidades(idAssinatura, idPagamento) {
  const normalizar = id => {
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) return String(id);
    if (typeof id === 'string' && /^[1-9][0-9]{0,99}$/.test(id)) return id;
    return null;
  };
  const esperado = normalizar(idAssinatura);
  const recebido = normalizar(idPagamento);
  if (!esperado || !recebido) return 'inconclusivo';
  return esperado === recebido ? 'coincide' : 'diverge';
}

async function verificarPagamentoAssinatura(id, tipo, { pagamentoId, assinatura } = {}) {
  const plano = PLANOS_MP[tipo];
  if (!plano) return { motivo: 'plano_invalido' };
  const teste = emTesteMercadoPago();
  const filtros = pagamentoId ? { payment_id: pagamentoId } : { preapproval_id: id };
  const paginas = teste ? buscarFaturas(filtros) : [
    (await apiMercadoPago('buscar_faturas', '/authorized_payments/search?preapproval_id=' +
      encodeURIComponent(String(id)) + '&limit=100')).results,
  ];
  let motivo = 'faturas_nao_encontradas';
  const falhasPagamento = new Set();
  const vinculosIdentidade = new Map();
  for await (const faturas of paginas) {
    if (!Array.isArray(faturas)) return { motivo: 'formato_de_faturas_invalido' };
    if (faturas.length && motivo === 'faturas_nao_encontradas') motivo = 'fatura_elegivel_nao_encontrada';
    for (const fatura of faturas) {
      const faturaPagamentoId = fatura?.payment?.id;
      if (!idMercadoPagoValido(fatura?.id) || String(fatura?.preapproval_id) !== String(id) ||
          (pagamentoId && String(faturaPagamentoId) !== pagamentoId) ||
          fatura.payment?.status !== 'approved' || ['partially_refunded', 'refunded'].includes(fatura.payment?.status_detail) ||
          !idMercadoPagoValido(faturaPagamentoId) ||
          fatura.currency_id !== 'BRL' || Number(fatura.transaction_amount) !== plano.valor) continue;

      if (teste) {
        const pagamento = await apiMercadoPago('consultar_pagamento', '/v1/payments/' + encodeURIComponent(String(faturaPagamentoId)));
        const falhas = await validarPagamentoTeste(pagamento, faturaPagamentoId, plano.valor);
        if (falhas.length) {
          motivo = 'pagamento_incompativel';
          if (assinatura && pagamento.live_mode === true) {
            const coletor = compararIdentidades(assinatura.collector_id, pagamento.collector_id);
            const pagador = compararIdentidades(assinatura.payer_id, pagamento.payer?.id);
            vinculosIdentidade.set(coletor + '/' + pagador, { coletor, pagador });
          }
          falhas.forEach(falha => falhasPagamento.add(falha));
          continue;
        }
      }
      const dataFatura = fatura.date_created ? new Date(fatura.date_created) : null;
      return { motivo: 'pagamento_elegivel', pagamento: {
        id: String(faturaPagamentoId), valor_centavos: Math.round(plano.valor * 100), moeda: 'BRL',
        status: 'approved', data_fatura: dataFatura && !Number.isNaN(dataFatura.valueOf()) ? dataFatura : null,
      } };
    }
  }
  return {
    motivo,
    ...(falhasPagamento.size && { falhas_pagamento: [...falhasPagamento] }),
    ...(vinculosIdentidade.size && {
      vinculos_identidade: [...vinculosIdentidade.values()],
      ambiente_contas: 'nao_comprovado',
    }),
  };
}

export async function obterPagamentoAprovado(id, tipo, opcoes) {
  return (await verificarPagamentoAssinatura(id, tipo, opcoes)).pagamento ?? null;
}

export async function diagnosticarPagamento(id, tipo, opcoes) {
  const { pagamento, ...diagnostico } = await verificarPagamentoAssinatura(id, tipo, opcoes);
  return { pagamento_aprovado: Boolean(pagamento), ...diagnostico };
}

export async function possuiPagamentoAprovado(id, tipo, opcoes) {
  return Boolean(await obterPagamentoAprovado(id, tipo, opcoes));
}
