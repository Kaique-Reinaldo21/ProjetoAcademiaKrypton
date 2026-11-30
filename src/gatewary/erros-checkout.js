const endpoints = new Map([
  ['criar_assinatura', 'POST /preapproval'],
  ['consultar_assinatura', 'GET /preapproval/{id}'],
  ['buscar_assinaturas', 'GET /preapproval/search'],
  ['consultar_fatura', 'GET /authorized_payments/{id}'],
  ['buscar_faturas', 'GET /authorized_payments/search'],
  ['consultar_pagamento', 'GET /v1/payments/{id}'],
]);

const codigosProvedorSeguros = new Set([
  'bad_request', 'invalid_request', 'invalid_parameters', 'invalid_parameter',
  'unauthorized', 'forbidden', 'not_found', 'resource_not_found',
  'too_many_requests', 'internal_server_error', 'service_unavailable', 'idempotency_conflict',
]);

export class ErroGatewayCheckout extends Error {
  constructor(codigo, mensagem, diagnostico = {}) {
    super(mensagem);
    this.name = 'ErroGatewayCheckout';
    this.codigo = codigo;
    const endpoint = endpoints.get(diagnostico.operacao);
    this.diagnostico = { ...diagnostico, ...(endpoint && { endpoint }) };
  }
}

const motivosValidacao = [
  [/(?:invalid preapproval_id|preapproval_id (?:is (?:required|invalid)|must be)|invalid_preapproval_id)/i, 'filtro_assinatura_invalido'],
  [/(?:invalid payment_id|payment_id (?:is (?:required|invalid)|must be)|invalid_payment_id)/i, 'filtro_pagamento_invalido'],
  [/(?:invalid (?:limit|offset)|(?:limit|offset) (?:is invalid|must be)|invalid_(?:limit|offset))/i, 'paginacao_recusada'],
  [/both payer and collector must be real or test users/i, 'ambiente_pagador_incompativel'],
  [/(?:invalid back_url|back_url (?:is (?:required|invalid)|must be)|back_url_invalid)/i, 'retorno_invalido'],
  [/(?:invalid payer_email|payer_email is (?:required|invalid)|payer_email_invalid)/i, 'pagador_invalido'],
  [/(?:invalid auto_recurring|auto_recurring is (?:required|invalid)|auto_recurring_invalid)/i, 'recorrencia_invalida'],
];

export function classificarErroGateway(erro, { criacao = false, operacao } = {}) {
  const statusHttp = Number.isInteger(erro?.status) && erro.status >= 400 && erro.status <= 599 ? erro.status : undefined;
  const causas = [erro?.cause, erro?.causes].flatMap(lista => Array.isArray(lista) ? lista.slice(0, 10) : []);
  const campos = [erro?.message, erro?.error, ...causas.flatMap(causa => [causa?.code, causa?.description])];
  const codigoProvedor = [erro?.error, erro?.code, ...causas.map(causa => causa?.code)]
    .find(codigo => codigosProvedorSeguros.has(codigo));
  const motivo = motivosValidacao.find(([padrao]) => campos.some(campo =>
    typeof campo === 'string' && padrao.test(campo.slice(0, 500))))?.[1];
  const conflito = statusHttp === 409 || campos.some(campo =>
    typeof campo === 'string' && /idempoten|duplicat|already exists|in progress/i.test(campo.slice(0, 500)));
  const recusaDefinitiva = criacao && !conflito && (
    [401, 403].includes(statusHttp) || (statusHttp === 400 && ['ambiente_pagador_incompativel', 'retorno_invalido', 'pagador_invalido', 'recorrencia_invalida'].includes(motivo))
  );
  const codigo = conflito ? 'conflito_provedor'
    : [401, 403].includes(statusHttp) ? 'credencial_recusada'
    : statusHttp === 400 ? 'requisicao_recusada' : 'gateway_indisponivel';
  const mensagem = recusaDefinitiva
    ? 'O provedor recusou a criação do checkout. Revise a configuração e tente novamente.'
    : 'O provedor não confirmou a operação. Consulte a tentativa existente antes de tentar novamente.';
  return new ErroGatewayCheckout(codigo, mensagem, {
    ...(operacao && { operacao }),
    ...(codigoProvedor && { codigoProvedor }),
    statusHttp,
    motivo: conflito ? 'conflito_ou_idempotencia' : motivo || (statusHttp ? codigo : 'rede_timeout_ou_resposta_invalida'),
    recusaDefinitiva,
  });
}

export function resumirFalhaCheckout(erro) {
  if (!(erro instanceof ErroGatewayCheckout)) return 'erro interno ou banco indisponível';
  if (process.env.PAYMENT_MODE !== 'mp_test' && process.env.NODE_ENV !== 'development') return erro.codigo;
  return { codigo: erro.codigo, ...erro.diagnostico };
}
