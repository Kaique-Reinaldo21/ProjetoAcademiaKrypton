# Mercado Pago em homologação local

O checkout externo usa `POST /preapproval` para criar assinatura sem plano associado com `status: pending`, recorrência mensal em BRL, pagador de teste, referência única da tentativa e URL de retorno. O SDK 3.6.1 envia a chave de idempotência da tentativa. A criação externa de teste faz uma única chamada. A confirmação continua exigindo assinatura autorizada e pagamento aprovado com `live_mode=false`.

Fontes oficiais: [assinatura pendente sem plano](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/integration-configuration/subscription-no-associated-plan/pending-payments), [roteiro de testes de Assinaturas](https://www.mercadopago.com.br/developers/pt/news/2023/11/16/Questions-on-how-to-test-your-integration--), [SDK Node.js](https://github.com/mercadopago/sdk-nodejs).

## Preparação

1. Instale as dependências com `npm ci`. Crie o schema descartável `academia_kripton_checkout_test` no MySQL local. Use uma conta do MySQL com acesso a esse schema.
2. Configure um arquivo local de ambiente ignorado pelo Git. Defina `NODE_ENV=development`, `PAYMENT_MODE=mp_test` e `DATABASE_URL` com `localhost`, `127.0.0.1` ou `[::1]`. A porta pode ser a do MySQL local, inclusive a padrão 3306. A URL deve usar `mysql://`, o schema reservado e nenhum parâmetro adicional. Não edite `demo-db.js`.
3. Crie contas **de teste** distintas de vendedor e comprador no painel do Mercado Pago, ambas da região Brasil. Entre na conta de teste do vendedor e crie a aplicação de Assinaturas. Para o fluxo pendente, o roteiro oficial indica o Access Token da seção **Produção da aplicação da conta de vendedor de teste**. Use esse token em `MP_TEST_ACCESS_TOKEN` somente após conferir a identidade da conta de teste. Nunca use token de uma conta comercial. O prefixo do token não comprova o ambiente.
4. Defina `MP_TEST_CREDENCIAL_CONFIRMADA=ASSINATURAS_TESTE` após conferir a conta e `MP_TEST_PAGADOR_EMAIL` com o e-mail exato do comprador de teste. Cadastre o aluno fictício com esse e-mail. Deixe ausentes `mercado_pago_access_token`, `RENDER`, `RENDER_EXTERNAL_HOSTNAME` e `DEMO_DEPLOYMENT`.
5. Defina `MP_BACK_URL=https://SEU_HOST_DE_HOMOLOGACAO/checkout/success` usando um host HTTPS de homologação autorizado que aponte para a aplicação local. O modo de teste exige um nome de host HTTPS e rejeita o retorno HTTP em loopback que o código anterior aceitava. Configure um `JWT_SECRET` local.
6. Com esse ambiente carregado no terminal, execute `npm run test:integration:migrate` para aplicar as migrations no schema reservado. Com um arquivo `.env`, a alternativa é `node --env-file=.env integration/migrate.mjs`. Se for testar o Básico, cadastre unidades no banco local com `npm run demo:unidades:local`. Inicie a aplicação com `npm start`.

## Repetição do teste externo

Abra o endereço local da aplicação no navegador e entre como o aluno fictício, selecione um plano e escolha Mercado Pago API de teste. Confira o redirecionamento ao checkout hospedado e entre nele com a conta de comprador de teste. Use apenas dados e meios de pagamento de teste do Mercado Pago. Depois do retorno HTTPS, reabra o painel no mesmo endereço local em que fez login e acompanhe o status. A autorização por si só mantém a tentativa aguardando. A matrícula é ativada após a confirmação da primeira fatura de teste.

Se houver recusa, anote apenas `statusHttp`, `codigo`, `motivo` e `recusaDefinitiva` do terminal. Uma recusa reconhecida na criação encerra a reserva local. Conflitos de idempotência, erros de rede, timeouts e respostas inconclusivas mantêm a reserva. Em caso de 409, abra a tentativa pendente pelo painel e use **Verificar ou retomar no Mercado Pago**. A busca exige uma assinatura correspondente ao pagador, à referência e ao plano. Quando o detalhe não traz o e-mail, o Krypton cruza o ID do pagador com a busca filtrada pelo e-mail de teste. Uma busca vazia não prova ausência de assinatura.

Para encerrar uma pendência conhecida, confirme a identidade e o cancelamento da assinatura no painel do vendedor de teste e repita a verificação no Krypton. A reserva local é encerrada apenas quando a API confirma cancelamento e uma consulta completa de faturas retorna total zero. Faturas existentes ou resultados inconclusivos exigem revisão individual. Tentativas antigas sem vínculo remoto suficiente também exigem revisão individual.

Com o mesmo ambiente de teste carregado, o operador local pode usar:

```text
node scripts/reconciliar-checkout.js listar
node scripts/reconciliar-checkout.js verificar <id-da-tentativa> --dry-run
node scripts/reconciliar-checkout.js verificar <id-da-tentativa>
```

O modo `--dry-run` é apenas de leitura. A associação de uma assinatura existente não faz outro POST ao provedor. O link de retomada aparece no checkout autenticado.

## Evidência

As suítes automatizadas usam provedor simulado em memória e banco descartável. O teste contra a API externa depende da sessão com as duas contas de teste e de um retorno HTTPS autorizado. PIX Krypton e Mercado Pago simulado mantêm seus fluxos acadêmicos.
