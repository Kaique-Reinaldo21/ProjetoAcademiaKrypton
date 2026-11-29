// Uso explícito por operador autorizado; nunca cria assinaturas nem aceita aprovação manual.
import { validarDestinoAdministrativo } from './reconciliar-checkout-guard.js';

let prisma;
try {
  const [comando, id, opcao, ...resto] = process.argv.slice(2);
  if (!((comando === 'listar' && !id) || (comando === 'verificar' && /^[a-f0-9-]{36}$/i.test(id || '') && (!opcao || opcao === '--dry-run') && resto.length === 0))) {
    throw new Error('Uso: node scripts/reconciliar-checkout.js listar | verificar <id-da-tentativa> [--dry-run]');
  }
  // Exige URL explícita antes de importar o gateway que carrega dotenv.
  validarDestinoAdministrativo(process.env.DATABASE_URL);
  if (process.env.PAYMENT_MODE === 'mp_test') {
    const { validarBancoTesteMercadoPago } = await import('../src/config/mercadopago-teste.js');
    validarBancoTesteMercadoPago();
  }
  ({ default: prisma } = await import('../src/lib/prisma.js'));
  if (comando === 'listar') {
    const tentativas = await prisma.checkout_tentativas.findMany({
      where: { metodo: 'mercadopago', status: { in: ['pendente', 'aguardando'] } },
      select: { id: true, usuario_id: true, tipo: true, status: true, mp_preapproval_id: true, created_at: true, updated_at: true },
      orderBy: { created_at: 'asc' }, take: 100,
    });
    console.log(JSON.stringify(tentativas, null, 2));
  } else {
    const { reconciliarCheckout } = await import('../src/services/checkout.service.js');
    const { url, ...resultado } = await reconciliarCheckout(id, { dryRun: opcao === '--dry-run' });
    console.log(JSON.stringify(url ? { ...resultado, link_disponivel_no_checkout: true } : resultado));
  }
} catch (error) {
  console.error('Reconciliação não concluída. Verifique o comando, a configuração local e a disponibilidade do provedor.');
  process.exitCode = 1;
} finally {
  if (prisma) await prisma.$disconnect();
}
