import { ErroGatewayCheckout } from '../gatewary/erros-checkout.js';

const falhar = codigo => { throw new ErroGatewayCheckout(codigo, 'Mercado Pago de teste indisponível neste ambiente.'); };

export function emTesteMercadoPago(env = process.env) {
  return env.PAYMENT_MODE === 'mp_test';
}

export function validarBancoTesteMercadoPago(env = process.env) {
  if (!emTesteMercadoPago(env) || env.NODE_ENV !== 'development' || env.RENDER || env.RENDER_EXTERNAL_HOSTNAME || env.DEMO_DEPLOYMENT) falhar('mp_teste_ambiente');
  let url;
  try { url = new URL(env.DATABASE_URL); }
  catch { falhar('mp_teste_banco'); }
  if (url.protocol !== 'mysql:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.pathname !== '/academia_kripton_checkout_test' || url.search || url.hash ||
      env.DATABASE_URL.includes('?') || env.DATABASE_URL.includes('#')) falhar('mp_teste_banco');
}

export function validarCredencialTesteMercadoPago(env = process.env) {
  validarBancoTesteMercadoPago(env);
  const token = env.MP_TEST_ACCESS_TOKEN?.trim();
  const pagador = env.MP_TEST_PAGADOR_EMAIL?.trim().toLowerCase();
  const vendedorId = env.MP_TEST_VENDEDOR_ID?.trim();
  const pagadorId = env.MP_TEST_PAGADOR_ID?.trim();
  if (env.MP_TEST_CREDENCIAL_CONFIRMADA !== 'ASSINATURAS_TESTE' || !token || !/^[^\s@]+@testuser\.com$/.test(pagador || '') ||
      !/^[1-9][0-9]{0,19}$/.test(vendedorId || '') || !/^[1-9][0-9]{0,19}$/.test(pagadorId || '') ||
      vendedorId === pagadorId || env.mercado_pago_access_token?.trim()) falhar('mp_teste_credencial');
  return { token, pagador, vendedorId, pagadorId };
}

export function validarPagadorTeste(email, env = process.env) {
  if (emTesteMercadoPago(env) && (typeof email !== 'string' || email.trim().toLowerCase() !== validarCredencialTesteMercadoPago(env).pagador)) {
    falhar('mp_teste_pagador');
  }
}

export function urlExternaMercadoPago(valor) {
  let url;
  try { url = new URL(valor); } catch { falhar('mp_url_invalida'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^(?:[a-z0-9-]+\.)*mercadopago\.com(?:\.br)?$/.test(url.hostname)) falhar('mp_url_invalida');
  return url.href;
}

export function retornoLocalMercadoPago(env = process.env) {
  const padrao = 'http://localhost:' + (env.PORT || '3000');
  let origem;
  try { origem = new URL(env.MP_TEST_ORIGEM_LOCAL || padrao); }
  catch { falhar('mp_teste_origem_local'); }
  if (origem.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(origem.hostname) ||
      origem.username || origem.password || origem.href !== origem.origin + '/') falhar('mp_teste_origem_local');
  return origem.origin + '/dashboard.html#faturas';
}
