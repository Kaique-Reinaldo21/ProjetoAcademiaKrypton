// Uso explícito por operador autorizado; nunca cria assinaturas nem aceita aprovação manual.
import { ErroGatewayCheckout, resumirFalhaCheckout } from '../src/gatewary/erros-checkout.js';
import { ErroCheckout } from '../src/lib/erro-checkout.js';
import { validarDestinoAdministrativo } from './reconciliar-checkout-guard.js';

let prisma;
let etapa = 'validar_argumentos';
try {
  const [comando, id, ...opcoes] = process.argv.slice(2);
  const dryRun = opcoes.includes('--dry-run');
  const opcoesPagamento = opcoes.filter(opcao => /^--pagamento=[1-9][0-9]{0,99}$/.test(opcao));
  const pagamentoId = opcoesPagamento[0]?.split('=')[1];
  const listar = comando === 'listar' && !id;
  const verificar = comando === 'verificar' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id || '') &&
    opcoesPagamento.length <= 1 && opcoes.length === Number(dryRun) + opcoesPagamento.length;
  if (!listar && !verificar) {
    console.error('Uso: node scripts/reconciliar-checkout.js listar | verificar <id-da-tentativa> [--dry-run] [--pagamento=<id>]');
    process.exitCode = 1;
  } else {
    // Exige URL explícita antes de importar o gateway que carrega dotenv.
    etapa = 'validar_banco_local';
    validarDestinoAdministrativo(process.env.DATABASE_URL);
    if (process.env.PAYMENT_MODE === 'mp_test') {
      const { validarBancoTesteMercadoPago } = await import('../src/config/mercadopago-teste.js');
      validarBancoTesteMercadoPago();
    }
    etapa = 'carregar_banco_local';
    ({ default: prisma } = await import('../src/lib/prisma.js'));
    if (comando === 'listar') {
      etapa = 'listar_tentativas_locais';
      const tentativas = await prisma.checkout_tentativas.findMany({
        where: { metodo: 'mercadopago', status: { in: ['pendente', 'aguardando'] } },
        select: { id: true, usuario_id: true, tipo: true, status: true, mp_preapproval_id: true, created_at: true, updated_at: true },
        orderBy: { created_at: 'asc' }, take: 100,
      });
      console.log(JSON.stringify(tentativas, null, 2));
    } else {
      etapa = 'reconciliar_tentativa';
      const { reconciliarCheckout } = await import('../src/services/checkout.service.js');
      const resultado = await reconciliarCheckout(id, { dryRun, somenteVerificar: true, pagamentoId });
      console.log(JSON.stringify(resultado));
    }
  }
} catch (error) {
  const diagnostico = error instanceof ErroGatewayCheckout ? resumirFalhaCheckout(error)
    : error instanceof ErroCheckout ? { codigo: 'validacao_checkout', mensagem: error.message }
    : { codigo: 'configuracao_ou_banco_local' };
  console.error('Reconciliação não concluída.', JSON.stringify({ etapa: diagnostico.operacao || etapa, ...diagnostico }));
  process.exitCode = 1;
} finally {
  if (prisma) await prisma.$disconnect();
}
