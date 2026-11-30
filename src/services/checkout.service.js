import { randomUUID } from 'node:crypto';
import prisma from '../lib/prisma.js';
import { emTesteMercadoPago, urlExternaMercadoPago, validarPagadorTeste } from '../config/mercadopago-teste.js';
import {
  PLANOS_MP,
  criarCheckoutAssinatura,
  consultarAssinatura,
  possuiPagamentoAprovado,
  diagnosticarPagamento,
  obterPagamentoAprovado,
  buscarAssinaturasPorPagador,
  assinaturaSemFaturas,
  validarConfiguracaoCheckout,
} from '../gatewary/mercadopago.js';

import { ErroGatewayCheckout } from '../gatewary/erros-checkout.js';
import { ErroCheckout } from '../lib/erro-checkout.js';
import { concluirAuditoriaMatricula } from './auditoria-matricula.service.js';
import { dataHojeAcademia } from './elegibilidade-aluno.service.js';

export { ErroCheckout };

export const camposHistoricoPagamento = {
  id: true, origem: true, status: true, valor_centavos: true, moeda: true, criado_em: true,
  tentativa: { select: { tipo: true, metodo: true } },
};

export function criarServicoCheckout({ prisma, criarCheckoutAssinatura, consultarAssinatura, possuiPagamentoAprovado, diagnosticarPagamento, obterPagamentoAprovado, buscarAssinaturasPorPagador, assinaturaSemFaturas, validarConfiguracaoCheckout, validarPagador, origemFinanceira = () => 'mercadopago', simulado = false }) {
const metodo = simulado ? 'mercadopago_simulado' : 'mercadopago';
const pagamentoDemoId = id => 'demo_mp_' + id;

async function iniciarCheckout(usuarioId, tipo, unidadeIdInformada, registrarInicio) {
  if (typeof tipo !== 'string' || !Object.hasOwn(PLANOS_MP, tipo)) {
    throw new ErroCheckout('Selecione um plano válido (basico, pro ou elite).');
  }

  if (validarConfiguracaoCheckout) validarConfiguracaoCheckout();

  const { usuario, tentativa, checkoutDemo } = await prisma.$transaction(async tx => {
  // O bloqueio serializa as reservas do mesmo aluno antes de consultar tentativas.
  await tx.$queryRaw`SELECT id FROM usuarios WHERE id = ${Number(usuarioId)} FOR UPDATE`;
  const usuario = await tx.usuarios.findUnique({
    where: { id: Number(usuarioId) },
    select: { id: true, email: true, role: true },
  });
  if (!usuario || usuario.role !== 'aluno') {
    throw new ErroCheckout('Somente alunos podem contratar planos.', 403);
  }

  if (validarPagador) validarPagador(usuario.email);

  let unidadeId = null;
  if (tipo === 'basico') {
    unidadeId = Number(unidadeIdInformada);
    if (!Number.isSafeInteger(unidadeId) || unidadeId <= 0) {
      throw new ErroCheckout('Selecione uma unidade válida para o plano Básico.');
    }
    const unidade = await tx.unidades.findUnique({ where: { id: unidadeId }, select: { id: true } });
    if (!unidade) throw new ErroCheckout('Unidade não encontrada.', 404);
  }

  const pendente = await tx.checkout_tentativas.findFirst({
    where: { usuario_id: usuario.id, status: { in: ['pendente', 'aguardando'] } },
  });
  if (pendente) {
    throw new ErroCheckout(
      'Já existe um checkout em andamento. Conclua-o ou solicite suporte para cancelamento.',
      409
    );
  }

  // Evita iniciar outra cobrança recorrente enquanto a assinatura anterior continua ativa.
  const recorrente = await tx.planos.findFirst({
    where: {
      usuario_id: usuario.id,
      ativo: true,
      mp_preapproval_id: { not: null },
    },
    select: { id: true },
  });
  if (recorrente) {
    throw new ErroCheckout(
      'Sua assinatura recorrente já está ativa. A troca requer atualização ou cancelamento da cobrança atual; procure o suporte.',
      409
    );
  }

  const id = randomUUID();
  // O adaptador de demonstração é local e permite persistir reserva e resposta inicial em uma transação.
  const checkoutDemo = simulado ? await criarCheckoutAssinatura({ tipo, email: usuario.email, tentativaId: id }) : null;
  const tentativa = await tx.checkout_tentativas.create({
    data: {
      id,
      usuario_id: usuario.id,
      tipo,
      unidade_id: unidadeId,
      status: checkoutDemo ? 'aguardando' : 'pendente',
      metodo,
      ...(checkoutDemo && { mp_preapproval_id: checkoutDemo.id, resposta_mp_demo: 'pendente' }),
    },
  });
  if (checkoutDemo) {
    await tx.transacoes_pagamento.create({ data: {
      mp_payment_id: pagamentoDemoId(id), mp_preapproval_id: checkoutDemo.id,
      usuario_id: usuario.id, tentativa_id: id, valor_centavos: Math.round(PLANOS_MP[tipo].valor * 100),
      moeda: 'BRL', status: 'pending', origem: 'demo_mercadopago',
    } });
  }

  if (checkoutDemo) await registrarInicio?.(tx, id);
  return { usuario, tentativa, checkoutDemo };
  }, { isolationLevel: 'ReadCommitted' });

  if (checkoutDemo) return { url: checkoutDemo.url, tentativaId: tentativa.id };

  let checkout;
  try {
    checkout = await criarCheckoutAssinatura({ tipo, email: usuario.email, tentativaId: tentativa.id });
  } catch (erro) {
    if (emTesteMercadoPago() && erro instanceof ErroGatewayCheckout && erro.diagnostico.recusaDefinitiva) {
      const baixa = await prisma.checkout_tentativas.updateMany({
        where: { id: tentativa.id, metodo, status: 'pendente', mp_preapproval_id: null },
        data: { status: 'recusado' },
      });
      if (!baixa.count) throw new ErroCheckout('Tentativa alterada durante o checkout; consulte a situação atual.', 409);
    }
    throw erro;
  }
  const gravacao = await prisma.checkout_tentativas.updateMany({
    where: { id: tentativa.id, status: 'pendente', mp_preapproval_id: null },
    data: { status: 'aguardando', mp_preapproval_id: checkout.id },
  });
  if (!gravacao.count) {
    const atual = await prisma.checkout_tentativas.findUnique({ where: { id: tentativa.id } });
    if (!atual || atual.mp_preapproval_id !== checkout.id || !['aguardando', 'confirmado'].includes(atual.status)) {
      throw new ErroCheckout('Tentativa alterada durante o checkout; revisão manual necessária.', 409);
    }
  }
  return { url: checkout.url, tentativaId: tentativa.id };
}

async function pagadorConfere(assinatura, usuario, tentativa, resultados) {
  if (!simulado && emTesteMercadoPago()) {
    const pagadorTesteId = process.env.MP_TEST_PAGADOR_ID?.trim();
    if (!pagadorTesteId || String(assinatura.payer_id) !== pagadorTesteId) return false;
  }
  if (typeof assinatura.payer_email === 'string' && assinatura.payer_email) {
    return assinatura.payer_email.toLowerCase() === usuario.email.toLowerCase();
  }
  if (simulado || !emTesteMercadoPago() || !Number.isSafeInteger(assinatura.payer_id) || assinatura.payer_id <= 0) return false;
  validarPagador(usuario.email);
  // O recurso de detalhes pode omitir o e-mail. A busca do provedor permite filtrar por pagador.
  const porPagador = resultados ?? await buscarAssinaturasPorPagador(usuario.email);
  const correspondentes = porPagador.filter(item => item?.external_reference === tentativa.id);
  return correspondentes.length === 1 && correspondentes[0].id === assinatura.id &&
    correspondentes[0].payer_id === assinatura.payer_id;
}

function recorrenciaConfere(recorrencia, plano) {
  return Boolean(plano && recorrencia?.frequency === 1 && recorrencia.frequency_type === 'months' &&
    recorrencia.currency_id === 'BRL' && Number(recorrencia.transaction_amount) === plano.valor);
}

async function confirmarCheckoutPorAssinatura(preapprovalId, { pagamentoId } = {}) {
  if (typeof preapprovalId !== 'string' || !/^[a-zA-Z0-9_-]{8,120}$/.test(preapprovalId)) {
    throw new ErroCheckout('Identificador de assinatura inválido.');
  }
  const tentativa = await prisma.checkout_tentativas.findUnique({
    where: { mp_preapproval_id: preapprovalId, metodo },
  });
  if (!tentativa) return { status: 'desconhecido' };
  if (tentativa.status === 'confirmado') return { status: 'confirmado' };
  if (tentativa.status !== 'aguardando') return { status: tentativa.status };

  // Nunca aceitar 'aprovado' enviado pelo front-end ou pelo webhook como comprovante.
  const assinatura = await consultarAssinatura(preapprovalId);
  if (
    String(assinatura.id) !== preapprovalId ||
    (assinatura.status !== 'authorized' && !(simulado && assinatura.status === 'canceled')) ||
    assinatura.external_reference !== tentativa.id ||
    (!simulado && emTesteMercadoPago() && String(assinatura.collector_id) !== process.env.MP_TEST_VENDEDOR_ID?.trim()) ||
    (!simulado && emTesteMercadoPago() && !recorrenciaConfere(assinatura.auto_recurring, PLANOS_MP[tentativa.tipo]))
  ) {
    return { status: 'aguardando' };
  }

  const usuario = await prisma.usuarios.findUnique({
    where: { id: tentativa.usuario_id },
    select: { id: true, email: true },
  });
  if (usuario?.email && validarPagador) validarPagador(usuario.email);
  if (!usuario?.email || !await pagadorConfere(assinatura, usuario, tentativa)) {
    throw new ErroCheckout('Dados do pagador incompatíveis com a tentativa.', 409);
  }

  if (simulado && assinatura.status === 'canceled') {
    const status = await prisma.$transaction(async tx => {
      const recusada = await tx.checkout_tentativas.updateMany({
        where: { id: tentativa.id, metodo, status: 'aguardando' },
        data: { status: 'recusado' },
      });
      if (!recusada.count) {
        return (await tx.checkout_tentativas.findUnique({ where: { id: tentativa.id } }))?.status || 'desconhecido';
      }
      await tx.transacoes_pagamento.update({
        where: { mp_payment_id: pagamentoDemoId(tentativa.id) },
        data: { status: 'rejected', atualizado_em: new Date() },
      });
      await concluirAuditoriaMatricula(tx, tentativa.usuario_id, tentativa.id);
      return 'recusado';
    });
    return { status };
  }

  const pago = await obterPagamentoAprovado(preapprovalId, tentativa.tipo, { pagamentoId });
  if (!pago || typeof pago.id !== 'string' || !/^[1-9][0-9]{0,99}$/.test(pago.id) || pago.status !== 'approved' || pago.moeda !== 'BRL' || pago.valor_centavos !== Math.round(PLANOS_MP[tentativa.tipo]?.valor * 100)) return { status: 'aguardando' };

  const status = await prisma.$transaction(async tx => {
    const aquisicao = await tx.checkout_tentativas.updateMany({
      where: {
        id: tentativa.id,
        status: 'aguardando',
        mp_preapproval_id: preapprovalId,
      },
      data: { status: 'confirmado' },
    });
    if (aquisicao.count === 0) {
      const atual = await tx.checkout_tentativas.findUnique({ where: { id: tentativa.id } });
      return atual?.status || 'desconhecido';
    }

    const assinaturaExistente = await tx.planos.findFirst({
      where: {
        usuario_id: usuario.id,
        ativo: true,
        mp_preapproval_id: { not: null },
      },
      select: { id: true },
    });
    if (assinaturaExistente) {
      // Não substituir cobrança recorrente pré-existente em andamento.
      throw new ErroCheckout('Há outra assinatura recorrente ativa; atualização manual necessária.', 409);
    }

    await tx.planos.updateMany({
      where: { usuario_id: usuario.id, ativo: true },
      data: { ativo: false },
    });
    const inicio = dataHojeAcademia();
    const vencimento = new Date(inicio);
    vencimento.setUTCDate(vencimento.getUTCDate() + 30);

    const planoCriado = await tx.planos.create({
      data: {
        usuario_id: usuario.id,
        tipo: tentativa.tipo,
        unidade_id: tentativa.unidade_id,
        ativo: true,
        inicio,
        vencimento,
        mp_preapproval_id: simulado ? null : preapprovalId,
      },
    });
    if (simulado) {
      await tx.transacoes_pagamento.update({
        where: { mp_payment_id: pagamentoDemoId(tentativa.id) },
        data: { plano_id: planoCriado.id, status: 'approved', atualizado_em: new Date() },
      });
      await concluirAuditoriaMatricula(tx, usuario.id, tentativa.id);
    } else await tx.transacoes_pagamento.create({ data: {
      mp_payment_id: pago.id, mp_preapproval_id: preapprovalId,
      usuario_id: usuario.id, tentativa_id: tentativa.id, plano_id: planoCriado.id,
      valor_centavos: pago.valor_centavos, moeda: pago.moeda, status: pago.status,
      data_fatura: pago.data_fatura || null, origem: origemFinanceira(),
    } });
    return 'confirmado';
  }, { isolationLevel: 'ReadCommitted' });

  return { status };
}

// Retorna motivos operacionais sem criar cobranças nem liberar reservas incertas.
async function reconciliarCheckout(tentativaId, { dryRun = false, somenteVerificar = false, pagamentoId } = {}) {
  if (pagamentoId !== undefined && (simulado || !emTesteMercadoPago() ||
      typeof pagamentoId !== 'string' || !/^[1-9][0-9]{0,99}$/.test(pagamentoId))) {
    throw new ErroCheckout('Identificador de pagamento inválido para esta operação.');
  }
  const tentativa = await prisma.checkout_tentativas.findUnique({ where: { id: tentativaId, metodo } });
  if (!tentativa) return { status: 'desconhecido' };
  if (!['pendente', 'aguardando'].includes(tentativa.status)) return { status: tentativa.status };
  const usuario = await prisma.usuarios.findUnique({ where: { id: tentativa.usuario_id }, select: { id: true, email: true } });
  const plano = PLANOS_MP[tentativa.tipo];
  if (!usuario?.email || !plano) return { status: 'revisao_manual', motivo: 'dados_locais_invalidos' };
  if (validarPagador) validarPagador(usuario.email);

  let candidatos;
  let resultados;
  if (tentativa.mp_preapproval_id) {
    candidatos = [await consultarAssinatura(tentativa.mp_preapproval_id)];
  } else {
    resultados = await buscarAssinaturasPorPagador(usuario.email);
    candidatos = resultados.filter(item => item?.external_reference === tentativa.id);
    if (!candidatos.length) return { status: 'revisao_manual', motivo: 'assinatura_nao_encontrada' };
    if (candidatos.length !== 1) return { status: 'revisao_manual', motivo: 'multiplas_assinaturas' };
    // A busca pode omitir campos: obtenha os detalhes antes de associar.
    if (typeof candidatos[0]?.id !== 'string') return { status: 'revisao_manual', motivo: 'dados_incompativeis' };
    const idEncontrado = candidatos[0].id;
    const detalhes = await consultarAssinatura(idEncontrado);
    if (detalhes?.id !== idEncontrado) return { status: 'revisao_manual', motivo: 'dados_incompativeis' };
    candidatos = [detalhes];
  }
  const assinatura = candidatos[0];
  const id = assinatura?.id;
  const externoTeste = !simulado && emTesteMercadoPago();
  let validacao;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(id) ||
      (tentativa.mp_preapproval_id && id !== tentativa.mp_preapproval_id)) validacao = 'id_assinatura';
  else if (assinatura.external_reference !== tentativa.id) validacao = 'referencia_tentativa';
  else if (assinatura.reason !== 'Academia Krypton - Plano ' + plano.nome ||
      !recorrenciaConfere(assinatura.auto_recurring, plano)) validacao = 'plano_ou_recorrencia';
  else if (externoTeste && String(assinatura.collector_id) !== process.env.MP_TEST_VENDEDOR_ID?.trim()) validacao = 'vendedor';
  else if (!['pending', 'authorized', ...(externoTeste ? ['canceled'] : [])].includes(assinatura.status)) validacao = 'status_assinatura';
  else if (!await pagadorConfere(assinatura, usuario, tentativa, resultados)) validacao = 'pagador';
  if (validacao) return { status: 'revisao_manual', motivo: 'dados_incompativeis', ...(externoTeste && { validacao }) };
  if (assinatura.status === 'canceled') {
    if (!await assinaturaSemFaturas(id)) return { status: 'revisao_manual', motivo: 'faturas_presentes_ou_inconclusivas' };
    if (dryRun) return { status: 'diagnostico', assinatura: 'canceled', encerramento_seguro: true };
    const baixa = await prisma.checkout_tentativas.updateMany({
      where: { id: tentativa.id, metodo, status: { in: ['pendente', 'aguardando'] }, mp_preapproval_id: tentativa.mp_preapproval_id },
      data: { status: 'recusado', mp_preapproval_id: id },
    });
    if (!baixa.count) return { status: 'revisao_manual', motivo: 'alteracao_concorrente' };
    return { status: 'recusado' };
  }
  if (dryRun) {
    let diagnostico = { pagamento_aprovado: false, motivo: 'assinatura_ainda_pendente' };
    if (assinatura.status === 'authorized') {
      if (externoTeste && diagnosticarPagamento) {
        diagnostico = await diagnosticarPagamento(id, tentativa.tipo, { pagamentoId, assinatura });
      } else {
        const aprovado = await possuiPagamentoAprovado(id, tentativa.tipo, { pagamentoId });
        diagnostico = { pagamento_aprovado: aprovado,
          motivo: aprovado ? 'pagamento_elegivel' : 'pagamento_elegivel_nao_encontrado' };
      }
    }
    return { status: 'diagnostico', assinatura: assinatura.status, ...diagnostico, plano_ativado: false };
  }
  if (!tentativa.mp_preapproval_id) {
    const associacao = await prisma.checkout_tentativas.updateMany({
      where: { id: tentativa.id, status: 'pendente', mp_preapproval_id: null },
      data: { mp_preapproval_id: id, status: 'aguardando' },
    });
    if (!associacao.count) {
      const atual = await prisma.checkout_tentativas.findUnique({ where: { id: tentativa.id } });
      if (!atual || atual.mp_preapproval_id !== id || !['aguardando', 'confirmado'].includes(atual.status)) {
        return { status: 'revisao_manual', motivo: 'alteracao_concorrente' };
      }
    }
  } else if (tentativa.status === 'pendente') {
    const associacao = await prisma.checkout_tentativas.updateMany({
      where: { id: tentativa.id, status: 'pendente', mp_preapproval_id: id },
      data: { status: 'aguardando' },
    });
    if (!associacao.count) {
      const atual = await prisma.checkout_tentativas.findUnique({ where: { id: tentativa.id } });
      if (!atual || atual.mp_preapproval_id !== id || !['aguardando', 'confirmado'].includes(atual.status)) return { status: 'revisao_manual', motivo: 'alteracao_concorrente' };
    }
  }
  if (externoTeste && assinatura.status === 'pending') {
    if (somenteVerificar || pagamentoId) return { status: 'aguardando', motivo: 'assinatura_ainda_pendente' };
    if (!assinatura.init_point) return { status: 'aguardando', motivo: 'link_indisponivel' };
    return { status: 'aguardando', url: urlExternaMercadoPago(assinatura.init_point) };
  }
  return confirmarCheckoutPorAssinatura(id, { pagamentoId });
}

async function consultarCheckout(usuarioId, tentativaId) {
  const tentativa = await prisma.checkout_tentativas.findFirst({
    where: { id: tentativaId, usuario_id: Number(usuarioId), metodo },
    select: { status: true, mp_preapproval_id: true },
  });
  if (!tentativa) throw new ErroCheckout('Checkout não encontrado.', 404);
  if (tentativa.status === 'aguardando' && tentativa.mp_preapproval_id) {
    return confirmarCheckoutPorAssinatura(tentativa.mp_preapproval_id);
  }
  if (simulado && ['confirmado', 'recusado'].includes(tentativa.status)) {
    await concluirAuditoriaMatricula(prisma, Number(usuarioId), tentativaId);
  }
  return { status: tentativa.status };
}

  return { iniciarCheckout, confirmarCheckoutPorAssinatura, consultarCheckout, reconciliarCheckout };
}

export const { iniciarCheckout, confirmarCheckoutPorAssinatura, consultarCheckout, reconciliarCheckout } = criarServicoCheckout({
  prisma, criarCheckoutAssinatura, consultarAssinatura, possuiPagamentoAprovado, diagnosticarPagamento, obterPagamentoAprovado, buscarAssinaturasPorPagador, assinaturaSemFaturas, validarConfiguracaoCheckout,
  validarPagador: validarPagadorTeste, origemFinanceira: () => emTesteMercadoPago() ? 'mercadopago_test' : 'mercadopago',
});
