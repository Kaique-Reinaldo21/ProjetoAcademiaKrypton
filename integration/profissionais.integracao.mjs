import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';

test('perfis, agenda, fichas e worker persistem em MySQL descartável', async t => {
  const url = new URL(process.env.DATABASE_URL);
  const socket = url.searchParams.get('socket') || '';
  assert.equal(url.protocol, 'mysql:');
  assert.equal(url.hostname, 'localhost');
  assert.equal(url.pathname, '/krypton_perfis_teste');
  assert.match(socket, /^\/tmp\/krypton-perfis-test-[\w]+\/mysql\.sock$/);
  assert.equal([...url.searchParams.keys()].join(), 'socket');
  assert.equal(process.env.NODE_ENV, 'test');

  const executarSql = sql => execFileSync('mysql',
    ['--no-defaults', '--protocol=SOCKET', '--socket=' + socket, '-uroot', url.pathname.slice(1), '-e', sql],
    { env: { ...process.env, MYSQL_TEST_LOGIN_FILE: socket + '.cnf' } });
  const db = new PrismaClient();
  const [{ caminho, semRede }] = await db.$queryRaw`SELECT @@socket AS caminho, @@skip_networking AS semRede`;
  assert.equal(caminho, socket);
  assert.ok(semRede);
  const { default: compartilhado } = await import('../src/lib/prisma.js');
  const { criarRotasProfissionais } = await import('../src/routes/perfis-profissionais.routes.js');
  const { criarServicoDemo } = await import('../src/services/checkout-demo.service.js');
  const { processarUmaVez } = await import('../src/workers/notificacoes.worker.js');
  const { adquirir, enfileirar } = await import('../src/queues/notificacoes.queue.js');
  const { processarNotificacao } = await import('../src/jobs/notificacoes.job.js');
  const { default: authRoutes } = await import('../src/routes/auth.routes.js');
  const { default: usuarioRoutes } = await import('../src/routes/usuario.routes.js');
  const { gerarPdfProfissional } = await import('../src/lib/pdf-profissional.js');

  const host = express();
  host.use(express.json());
  const checkoutRecepcao = criarServicoDemo(db, () => {});
  host.use('/profissionais', criarRotasProfissionais({ checkoutDemo: checkoutRecepcao,
    metodosCheckout: { resumo: tipo => ({ tipo, valor_centavos: 8900 }), iniciar: (usuarioId, tipo, unidade, metodo, registrar) => {
      assert.equal(metodo, 'qr_krypton');
      return checkoutRecepcao.iniciar(usuarioId, tipo, unidade, registrar);
    } },
    db }));
  host.use('/auth', authRoutes);
  host.use('/usuario', usuarioRoutes);
  const servidor = await new Promise(resolve => { const s = host.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(async () => {
    await new Promise(resolve => servidor.close(resolve));
    await db.$disconnect();
    await compartilhado.$disconnect();
  });
  const origem = 'http://127.0.0.1:' + servidor.address().port;

  async function request(usuario, rota, method = 'GET', body, status = 200) {
    const token = usuario && jwt.sign({ id: usuario.id, versao_sessao: 0 }, process.env.JWT_SECRET, { expiresIn: '2m' });
    const resposta = await fetch(origem + rota, { method, headers: {
      ...(token && { Authorization: 'Bearer ' + token }), Origin: origem, 'Content-Type': 'application/json',
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    const dados = await resposta.json();
    assert.equal(resposta.status, status, rota + ' ' + (dados.erro || ''));
    return dados;
  }
  const api = (user, rota, ...args) => request(user, '/profissionais' + rota, ...args);
  async function pdfRequest(usuario, rota, method, bytes, extras = {}, status = 200) {
    const token = jwt.sign({ id: usuario.id, versao_sessao: 0 }, process.env.JWT_SECRET, { expiresIn: '2m' });
    const resposta = await fetch(origem + rota, { method, headers: {
      Authorization: 'Bearer ' + token, Origin: origem, 'Content-Type': 'application/pdf', ...extras,
    }, body: bytes });
    const tipo = resposta.headers.get('content-type') || '';
    const dados = tipo.includes('application/json') ? await resposta.json() : Buffer.from(await resposta.arrayBuffer());
    assert.equal(resposta.status, status, rota + ' ' + (dados?.erro || ''));
    return { resposta, dados };
  }
  const admin = await db.usuarios.create({ data: { nome: 'Admin fixture', email: 'admin@example.invalid', role: 'admin' } });
  const senha = 'Frase fictícia longa 123!';
  const cadastro = await request(null, '/auth/cadastro', 'POST', {
    nome: 'Aluno fixture', email: 'aluno@example.invalid', senha, data_nascimento: '2001-01-01', role: 'admin',
  }, 201);
  const a = cadastro.usuario;
  assert.equal(a.role, 'aluno');
  const elegibilidadeTeste = await db.usuarios.create({ data: { nome: 'Elegibilidade fixture', email: 'elegibilidade@example.invalid' } });
  assert.equal((await request(elegibilidadeTeste, '/usuario/perfil')).usuario.id, elegibilidadeTeste.id,
    'perfil pessoal segue acessível sem matrícula');
  await request(elegibilidadeTeste, '/usuario/treinos', 'GET', undefined, 403);
  await request(elegibilidadeTeste, '/usuario/agendamentos', 'GET', undefined, 403);
  await db.planos.create({ data: { usuario_id: elegibilidadeTeste.id, tipo: 'elite', ativo: true, inicio: new Date(Date.now() + 86400000) } });
  await request(elegibilidadeTeste, '/usuario/treinos', 'GET', undefined, 403);
  const checkoutPendente = await checkoutRecepcao.iniciar(elegibilidadeTeste.id, 'elite');
  await request(elegibilidadeTeste, '/usuario/treinos', 'GET', undefined, 403);
  await checkoutRecepcao.decidir(elegibilidadeTeste.id, checkoutPendente.tentativaId, 'pendente');
  await request(elegibilidadeTeste, '/usuario/treinos', 'GET', undefined, 403);
  await checkoutRecepcao.decidir(elegibilidadeTeste.id, checkoutPendente.tentativaId, 'recusar');
  await request(elegibilidadeTeste, '/usuario/treinos', 'GET', undefined, 403);
  const checkoutAprovado = await checkoutRecepcao.iniciar(elegibilidadeTeste.id, 'elite');
  await checkoutRecepcao.decidir(elegibilidadeTeste.id, checkoutAprovado.tentativaId, 'aprovar');
  await request(elegibilidadeTeste, '/usuario/treinos', 'GET');
  await request(elegibilidadeTeste, '/usuario/agendamentos', 'GET');
  const b = await db.usuarios.create({ data: { nome: 'Outro aluno', email: 'outro@example.invalid' } });
  const c = await db.usuarios.create({ data: { nome: 'Terceiro aluno', email: 'terceiro@example.invalid' } });
  const unidade = await db.unidades.create({ data: { nome: 'Unidade teste', endereco: 'Endereço fictício', cidade: 'Cidade teste' } });
  await db.planos.create({ data: { usuario_id: a.id, tipo: 'pro' } });
  await api(a, '/contas', 'POST', { nome: 'Negado' }, 403);
  async function criar(role, prefixo) {
    const email = prefixo + '@example.invalid';
    const c = await api(admin, '/contas', 'POST', { nome: prefixo, email, role, senha }, 201);
    assert.ok(!Object.hasOwn(c, 'senha_hash'));
    const login = await request(null, '/auth/login', 'POST', { email, senha });
    assert.equal(login.usuario.role, role);
    return c;
  }
  const p = await criar('personal', 'personal');
  const q = await criar('personal', 'outro-personal');
  const n = await criar('nutricionista', 'nutricao');
  const r = await criar('recepcao', 'recepcao');
  for (const profissional of [p, n]) await api(admin, '/contas/' + profissional.id + '/alunos/' + a.id, 'PUT', {});
  const payload = { aluno_id: a.id, titulo: 'Treino A', itens: [
    { divisao: 'A', nome: 'Agachamento', series: 3, repeticoes: '10', carga: '10 kg', descanso: '60 s' },
  ] };
  await api(p, '/fichas', 'POST', payload, 403);
  await db.planos.updateMany({ where: { usuario_id: a.id }, data: { tipo: 'elite' } });
  await api(r, '/fichas', 'POST', payload, 403);
  await api(q, '/fichas', 'POST', payload, 404);
  await api(p, '/fichas', 'POST', { ...payload, itens: [] }, 400);
  const treino = await api(p, '/fichas', 'POST', payload, 201);
  assert.equal((await api(p, '/fichas', 'POST', payload, 201)).id, treino.id);
  assert.equal(await db.jobs.count({ where: { tipo: 'treino_publicado' } }), 1);
  await api(p, '/fichas/' + treino.id, 'PUT', { ...payload, titulo: 'Treino A revisado' });
  await api(p, '/fichas/' + treino.id, 'PUT', { ...payload, titulo: 'Treino A revisado' });
  assert.equal(await db.jobs.count({ where: { tipo: 'treino_atualizado' } }), 1);
  await api(q, '/fichas/' + treino.id, 'PUT', payload, 404);
  assert.equal((await api(a, '/fichas?tipo=personal'))[0].titulo, 'Treino A revisado');
  await api(b, '/fichas?tipo=personal', 'GET', undefined, 403);
  await api(n, '/fichas', 'POST', {
    aluno_id: a.id, titulo: 'Plano fictício', itens: [{ refeicao: 'Almoço', horario: '12:30', alimentos: 'Arroz', quantidades: '1 porção' }],
  }, 201);
  assert.equal((await api(a, '/fichas?tipo=nutricionista'))[0].titulo, 'Plano fictício');

  const documentoPdf = gerarPdfProfissional({ tipo: 'personal', titulo: 'Treino PDF fictício', aluno: { nome: 'Aluno fixture' },
    profissional: { nome: 'Personal fixture' }, orientacoes: 'Material acadêmico de teste', itens: [] });
  const upload = await pdfRequest(p, '/profissionais/documentos', 'POST', documentoPdf,
    { 'X-Aluno-Id': String(a.id), 'X-Documento-Titulo': encodeURIComponent('Documento de teste') }, 201);
  const idDocumentoUpload = upload.dados.id;
  assert.equal(upload.dados.situacao, 'disponivel');
  assert.ok(!Object.hasOwn(upload.dados, 'conteudo') && !Object.hasOwn(upload.dados, 'sha256'));
  assert.equal((await api(a, '/documentos')).some(d => d.id === idDocumentoUpload), true);
  assert.equal((await api(p, '/documentos')).some(d => d.id === idDocumentoUpload), true);
  assert.equal((await pdfRequest(a, `/profissionais/documentos/${idDocumentoUpload}/arquivo`, 'GET')).resposta.headers.get('content-type'), 'application/pdf');
  await pdfRequest(b, `/profissionais/documentos/${idDocumentoUpload}/arquivo`, 'GET', undefined, {}, 403);
  await pdfRequest(q, `/profissionais/documentos/${idDocumentoUpload}/arquivo`, 'GET', undefined, {}, 404);
  await api(r, `/documentos/${idDocumentoUpload}/arquivo`, 'GET', undefined, 403);
  await pdfRequest(p, '/profissionais/documentos', 'POST', Buffer.from('%PDF-1.4 fake'),
    { 'X-Aluno-Id': String(a.id), 'X-Documento-Titulo': 'Inválido' }, 400);
  const solicitacaoPdf = await request(p, '/profissionais/documentos/gerar', 'POST', { ficha_id: treino.id }, 202);
  assert.equal(solicitacaoPdf.situacao, 'processando');
  for (let i = 0; i < 30; i++) {
    await processarUmaVez(db);
    const atual = await api(a, '/documentos');
    const gerado = atual.find(d => d.id === solicitacaoPdf.id);
    if (gerado?.situacao === 'disponivel') break;
  }
  const listaComGerado = await api(a, '/documentos');
  assert.equal(listaComGerado.find(d => d.id === solicitacaoPdf.id)?.situacao, 'disponivel');
  const downloadGerado = await pdfRequest(a, `/profissionais/documentos/${solicitacaoPdf.id}/arquivo`, 'GET');
  assert.ok(Buffer.from(downloadGerado.dados).subarray(0, 8).equals(Buffer.from('%PDF-1.4')));
  assert.equal(await db.notificacoes.count({ where: { destinatario_id: a.id, categoria: 'documento_disponivel' } }), 1);

  const data_hora = new Date(Date.now() + 3_600_000).toISOString();
  const agendamento = { profissional_id: p.id, tipo: 'personal', unidade_id: unidade.id, data_hora };
  await api(b, '/agenda', 'POST', agendamento, 403);
  const agenda = await api(a, '/agenda', 'POST', { ...agendamento, aluno_id: b.id }, 201);
  assert.equal(agenda.usuario_id, a.id);
  await api(r, '/agenda', 'POST', { ...agendamento, aluno_id: a.id }, 409);
  await api(q, '/agenda/' + agenda.id, 'PATCH', { acao: 'confirmar' }, 404);
  await api(r, '/agenda/' + agenda.id, 'PATCH', { acao: 'confirmar' });
  await api(p, '/agenda/' + agenda.id, 'PATCH', { acao: 'reagendar', data_hora: new Date(Date.now() + 7_200_000).toISOString() });
  await api(a, '/agenda/' + agenda.id, 'PATCH', { acao: 'cancelar' });
  const operacao = await api(r, '/agenda', 'POST', { ...agendamento, aluno_id: a.id }, 201);
  await api(p, '/agenda/' + operacao.id, 'PATCH', { acao: 'confirmar' });
  await api(p, '/agenda/' + operacao.id, 'PATCH', { acao: 'concluir' });
  await api(r, '/recepcao', 'POST', { aluno_id: a.id, unidade_id: unidade.id, motivo: 'Atendimento fictício' }, 201);
  assert.equal((await api(r, '/recepcao')).ultimos.length, 1);
  await api(r, '/recepcao/matricula-simulada', 'POST', { aluno_id: b.id, tipoPlano: 'basico', unidade_id: unidade.id, metodo: 'qr_krypton', confirmacao: false }, 400);
  const dadosMatricula = { aluno_id: b.id, tipoPlano: 'basico', unidade_id: unidade.id, metodo: 'qr_krypton' };
  const revisaoMatricula = await api(r, '/recepcao/matricula-simulada/revisar', 'POST', dadosMatricula);
  const corpoMatricula = { ...dadosMatricula, revisao: revisaoMatricula.revisao, confirmacao: true };
  executarSql(`CREATE TRIGGER falha_auditoria_inicio BEFORE INSERT ON auditoria_contas
    FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falha de teste'`);
  try {
    await api(r, '/recepcao/matricula-simulada', 'POST', corpoMatricula, 500);
    assert.equal(await db.checkout_tentativas.count({ where: { usuario_id: b.id } }), 0);
    assert.equal(await db.transacoes_pagamento.count({ where: { usuario_id: b.id } }), 0);
  } finally {
    executarSql(`DROP TRIGGER falha_auditoria_inicio`);
  }
  const matricula = await api(r, '/recepcao/matricula-simulada', 'POST', corpoMatricula, 201);
  assert.equal(matricula.origem, 'demo');
  assert.equal((await api(r, '/recepcao/matricula-simulada/pendentes')).tentativas.some(t => t.id === matricula.tentativaId), true,
    'a recepção consegue recuperar a própria tentativa após recarregar a página');
  const tentativaMatricula = await db.checkout_tentativas.findUnique({ where: { id: matricula.tentativaId } });
  const transacaoMatricula = await db.transacoes_pagamento.findFirst({ where: { tentativa_id: matricula.tentativaId } });
  const auditoriaIniciada = await db.auditoria_contas.findFirst({ where: { usuario_id: b.id, evento: 'mat-' + matricula.tentativaId.replaceAll('-', '') } });
  assert.equal(tentativaMatricula.status, 'pendente');
  assert.equal(transacaoMatricula.status, 'pending');
  assert.equal(await db.planos.count({ where: { usuario_id: b.id, ativo: true } }), 0);
  executarSql(`CREATE TRIGGER falha_auditoria_fim BEFORE UPDATE ON auditoria_contas
    FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falha de teste'`);
  try {
    await api(r, `/recepcao/matricula-simulada/${matricula.tentativaId}/confirmar`, 'POST', { acao: 'aprovar', confirmacao: true }, 500);
    assert.equal((await db.checkout_tentativas.findUnique({ where: { id: matricula.tentativaId } })).status, 'pendente');
    assert.equal((await db.transacoes_pagamento.findFirst({ where: { tentativa_id: matricula.tentativaId } })).status, 'pending');
    assert.equal(await db.planos.count({ where: { usuario_id: b.id } }), 0);
    assert.ok(await db.auditoria_contas.findUnique({ where: { id: auditoriaIniciada.id } }));
  } finally {
    executarSql(`DROP TRIGGER falha_auditoria_fim`);
  }
  const confirmacaoMatricula = await api(r, `/recepcao/matricula-simulada/${matricula.tentativaId}/confirmar`, 'POST', { acao: 'aprovar', confirmacao: true });
  assert.equal(confirmacaoMatricula.status, 'approved');
  const auditoriaMatricula = await db.auditoria_contas.findFirst({ where: { usuario_id: b.id, evento: 'mat-ok:' + matricula.tentativaId.replaceAll('-', '') } });
  assert.equal((await db.checkout_tentativas.findUnique({ where: { id: matricula.tentativaId } })).status, 'confirmado');
  assert.equal((await api(r, '/recepcao/matricula-simulada/pendentes')).tentativas.some(t => t.id === matricula.tentativaId), false);
  assert.equal((await db.transacoes_pagamento.findFirst({ where: { tentativa_id: matricula.tentativaId } })).status, 'approved');
  assert.equal(transacaoMatricula.origem, 'demo');
  assert.equal(auditoriaIniciada.autor_id, r.id);
  assert.equal(auditoriaMatricula.autor_id, r.id);
  assert.equal(auditoriaMatricula.usuario_id, b.id);
  const dadosRecusada = { aluno_id: c.id, tipoPlano: 'pro', metodo: 'qr_krypton' };
  const revisaoRecusada = await api(r, '/recepcao/matricula-simulada/revisar', 'POST', dadosRecusada);
  const matriculaRecusada = await api(r, '/recepcao/matricula-simulada', 'POST', { ...dadosRecusada, revisao: revisaoRecusada.revisao, confirmacao: true }, 201);
  const recusada = await api(r, `/recepcao/matricula-simulada/${matriculaRecusada.tentativaId}/confirmar`, 'POST', { acao: 'recusar', confirmacao: true });
  assert.equal(recusada.status, 'rejected');
  assert.equal(await db.planos.count({ where: { usuario_id: c.id, ativo: true } }), 0);
  assert.deepEqual(await api(q, '/agenda'), []);

  const pendentes = await db.jobs.count();
  assert.ok(pendentes >= 7);
  await db.$disconnect();
  const dono = await adquirir(db, 60_000);
  const outro = new PrismaClient();
  t.after(() => outro.$disconnect());
  await outro.jobs.update({ where: { id: dono.id }, data: { bloqueado_ate: new Date(0) } });
  const recuperado = await adquirir(outro, 60_000);
  assert.equal(recuperado.id, dono.id);
  await processarNotificacao(db, dono);
  assert.equal(await db.notificacoes.count({ where: { job_id: dono.id } }), 0);
  await processarNotificacao(outro, recuperado);
  assert.ok(await db.notificacoes.count({ where: { job_id: dono.id } }) > 0);
  await processarUmaVez(outro, async () => { throw Error('ERRO FICTÍCIO PRIVADO'); });
  const retry = await db.jobs.findFirst({ where: { erro: 'FALHA_PROCESSAMENTO' } });
  assert.ok(retry.programado_em > new Date());
  await db.jobs.update({ where: { id: retry.id }, data: { programado_em: new Date(0) } });
  for (let i = 0; i < pendentes * 2; i++) await Promise.all([processarUmaVez(db), processarUmaVez(outro)]);
  assert.equal(await db.jobs.count({ where: { situacao: 'concluido' } }), pendentes);
  await Promise.all([enfileirar(db, 'consulta_agendada', 'fixture-repetida', [a.id, a.id]),
    enfileirar(outro, 'consulta_agendada', 'fixture-repetida', [a.id])]);
  assert.equal(await db.jobs.count({ where: { idempotencia: 'fixture-repetida' } }), 1);
  await processarUmaVez(db);
  const documentoExpirado = await db.documentos_profissionais.create({ data: { aluno_id: a.id, profissional_id: p.id,
    tipo: 'personal', titulo: 'PDF expirado', nome_arquivo: 'expirado.pdf', origem: 'ficha', situacao: 'processando' }, select: { id: true } });
  const jobExpirado = await db.jobs.create({ data: { tipo: 'documento_pdf_gerar', payload: { documento_id: documentoExpirado.id },
    situacao: 'processando', tentativas: 5, limite: 5, programado_em: new Date(0), bloqueado_ate: new Date(0),
    bloqueio: '11111111-1111-4111-8111-111111111111', idempotencia: 'documento-expirado-ultima-tentativa' } });
  await processarUmaVez(db);
  assert.equal((await db.jobs.findUnique({ where: { id: jobExpirado.id } })).situacao, 'falhou');
  assert.equal((await db.documentos_profissionais.findUnique({ where: { id: documentoExpirado.id } })).situacao, 'falhou');
  const minhas = await api(a, '/notificacoes');
  for (const categoria of ['consulta_agendada','consulta_confirmada','consulta_reagendada','consulta_cancelada','treino_publicado','treino_atualizado','alimentacao_publicada']) {
    assert.ok(minhas.itens.some(i => i.categoria === categoria), categoria);
  }
  for (const categoria of ['treino_publicado', 'treino_atualizado']) {
    assert.equal(minhas.itens.find(i => i.categoria === categoria).destino, '/dashboard.html#treinos');
  }
  const legadoDocumento = await db.jobs.create({ data: {
    tipo: 'documento_disponivel', payload: { destinatarios: [a.id] }, situacao: 'processando', tentativas: 1, limite: 5,
    bloqueio: '11111111-1111-4111-8111-111111111111', bloqueado_ate: new Date(Date.now() + 60_000),
    idempotencia: 'documento-job-legado-sem-categoria',
  } });
  await processarNotificacao(db, legadoDocumento);
  const notificacaoLegada = await db.notificacoes.findFirst({ where: { job_id: legadoDocumento.id } });
  assert.equal(notificacaoLegada.destino, '/dashboard.html#arquivos');
  assert.ok((await api(r, '/notificacoes')).itens.every(i => i.categoria.startsWith('consulta')));
  await api(b, '/notificacoes/' + minhas.itens[0].id, 'PATCH', {}, 404);
  await api(a, '/notificacoes/' + minhas.itens[0].id, 'PATCH', {});
  await api(a, '/notificacoes/lidas', 'PATCH', {});
  assert.equal((await api(a, '/notificacoes')).nao_lidas, 0);
  await api(admin, '/contas/' + p.id, 'PATCH', { ativo: false });
  await api(p, '/agenda', 'GET', undefined, 401);

  const login = () => request(null, '/auth/login', 'POST', { email: 'aluno@example.invalid', senha });
  const anterior = (await login()).token;
  const comToken = (token, rota, method = 'GET') =>
    fetch(origem + '/auth' + rota, { method, headers: { Authorization: 'Bearer ' + token } });
  assert.equal((await comToken(anterior, '/me')).status, 200);
  assert.equal((await comToken(anterior, '/logout', 'POST')).status, 200);
  assert.equal((await comToken(anterior, '/me')).status, 401);
  const atual = (await login()).token;
  assert.equal((await comToken(anterior, '/logout', 'POST')).status, 200);
  assert.equal((await comToken(atual, '/me')).status, 200);
});
