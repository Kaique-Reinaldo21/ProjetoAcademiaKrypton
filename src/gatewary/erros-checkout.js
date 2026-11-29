export class ErroGatewayCheckout extends Error {
  constructor(codigo, mensagem, diagnostico = {}) {
    super(mensagem);
    this.name = 'ErroGatewayCheckout';
    this.codigo = codigo;
    this.diagnostico = diagnostico;
  }
}

const motivosValidacao = [
  [/both payer and collector must be real or test users/i, 'ambiente_pagador_incompativel'],
  [/(?:invalid back_url|back_url (?:is (?:required|invalid)|must be)|back_url_invalid)/i, 'retorno_invalido'],
  [/(?:invalid payer_email|payer_email is (?:required|invalid)|payer_email_invalid)/i, 'pagador_invalido'],
  [/(?:invalid auto_recurring|auto_recurring is (?:required|invalid)|auto_recurring_invalid)/i, 'recorrencia_invalida'],
];

export function classificarErroGateway(erro, { criacao = false } = {}) {
  const statusHttp = Number.isInteger(erro?.status) && erro.status >= 400 && erro.status <= 599 ? erro.status : undefined;
  const causas = Array.isArray(erro?.causes) ? erro.causes.slice(0, 10) : [];
  const campos = [erro?.message, erro?.error, ...causas.flatMap(causa => [causa?.code, causa?.description])];
  const motivo = motivosValidacao.find(([padrao]) => campos.some(campo =>
    typeof campo === 'string' && padrao.test(campo.slice(0, 500))))?.[1];
  const conflito = statusHttp === 409 || campos.some(campo =>
    typeof campo === 'string' && /idempoten|duplicat|already exists|in progress/i.test(campo.slice(0, 500)));
  const recusaDefinitiva = criacao && !conflito && (
    [401, 403].includes(statusHttp) || (statusHttp === 400 && Boolean(motivo))
  );
  const codigo = conflito ? 'conflito_provedor'
    : [401, 403].includes(statusHttp) ? 'credencial_recusada'
    : statusHttp === 400 ? 'requisicao_recusada' : 'gateway_indisponivel';
  const mensagem = recusaDefinitiva
    ? 'O provedor recusou a criação do checkout. Revise a configuração e tente novamente.'
    : 'O provedor não confirmou a operação. Consulte a tentativa existente antes de tentar novamente.';
  return new ErroGatewayCheckout(codigo, mensagem, {
    statusHttp,
    motivo: conflito ? 'conflito_ou_idempotencia' : motivo || (statusHttp ? codigo : 'rede_timeout_ou_resposta_invalida'),
    recusaDefinitiva,
  });
}

export function resumirFalhaCheckout(erro) {
  if (!(erro instanceof ErroGatewayCheckout)) return 'erro interno ou banco indisponível';
  if (process.env.NODE_ENV !== 'development') return erro.codigo;
  const { statusHttp, motivo, recusaDefinitiva } = erro.diagnostico;
  return { codigo: erro.codigo, statusHttp, motivo, recusaDefinitiva };
}
