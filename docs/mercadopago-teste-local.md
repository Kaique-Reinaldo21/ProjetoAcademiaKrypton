# Mercado Pago em homologação local

O checkout externo usa `POST /preapproval` para criar assinatura sem plano associado com `status: pending`, recorrência mensal em BRL, pagador de teste, referência única da tentativa e URL de retorno. O SDK 3.6.1 envia a chave de idempotência da tentativa. A criação externa de teste faz uma única chamada. A confirmação continua exigindo assinatura autorizada e pagamento aprovado com `live_mode=false`.

Fontes oficiais: [assinatura pendente sem plano](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/integration-configuration/subscription-no-associated-plan/pending-payments), [roteiro de testes de Assinaturas](https://www.mercadopago.com.br/developers/pt/news/2023/11/16/Questions-on-how-to-test-your-integration--), [SDK Node.js](https://github.com/mercadopago/sdk-nodejs).

## Baixar a branch e instalar

Use Git, Node.js 22 ou 24 com npm e MySQL **8** em execução local. No Windows, rode os blocos no PowerShell. Se `mysql.exe` não estiver no PATH, abra o cliente MySQL instalado ou chame o executável pelo caminho completo com `&`. No Linux, rode os blocos no terminal.

Em ambos:

```sh
git clone --branch fix/checkout-mercadopago-teste-recuperacao --single-branch https://github.com/Kaique-Reinaldo21/ProjetoAcademiaKrypton.git krypton-mp-teste
cd krypton-mp-teste
npm ci
```

Crie o arquivo local em uma cópia nova do repositório. Se já tiver um `.env`, preserve-o e transfira somente as configurações de teste necessárias.

**Windows (PowerShell)**

```powershell
Copy-Item .env.example .env
notepad .env
```

**Linux**

```sh
cp .env.example .env
nano .env
```

## MySQL e ambiente local

Em ambos os sistemas, conecte-se ao MySQL local como administrador. Ajuste `3306` se o serviço local usar outra porta. No Linux, se o administrador local autenticar por socket, use `sudo mysql` para executar o SQL de preparação.

```sh
mysql --protocol=TCP -h 127.0.0.1 -P 3306 -u root -p
```

No cliente MySQL, execute o SQL abaixo na sua instância local. Troque `SENHA_LOCAL_ESCOLHIDA` por uma senha exclusiva. Se o usuário já existir, reutilize as credenciais locais desse usuário. O comando de criação do schema preserva os dados existentes.

```sql
CREATE DATABASE IF NOT EXISTS academia_kripton_checkout_test CHARACTER SET utf8mb4;
CREATE USER 'krypton_mp_test'@'127.0.0.1' IDENTIFIED BY 'SENHA_LOCAL_ESCOLHIDA';
GRANT ALL PRIVILEGES ON academia_kripton_checkout_test.* TO 'krypton_mp_test'@'127.0.0.1';
EXIT;
```

No `.env`, ajuste estes valores. Codifique caracteres reservados na senha da URL, por exemplo `@` como `%40`. O host deve ser `localhost`, `127.0.0.1` ou `[::1]` e a URL deve ter o schema reservado sem parâmetros. Mantenha ausentes `RENDER`, `RENDER_EXTERNAL_HOSTNAME` e `DEMO_DEPLOYMENT` no ambiente do terminal.

```dotenv
PORT=3000
NODE_ENV=development
PAYMENT_MODE=mp_test
DATABASE_URL="mysql://krypton_mp_test:SENHA_LOCAL_ESCOLHIDA@127.0.0.1:3306/academia_kripton_checkout_test"
JWT_SECRET=SUBSTITUA_POR_UM_SEGREDO_LOCAL
MP_TEST_ACCESS_TOKEN=
MP_TEST_PAGADOR_EMAIL=
MP_TEST_VENDEDOR_ID=
MP_TEST_PAGADOR_ID=
MP_TEST_CREDENCIAL_CONFIRMADA=
MP_BACK_URL=https://checkout-homologacao.example.invalid/checkout/success
mercado_pago_access_token=
```

Gere um segredo local para `JWT_SECRET` e cole o resultado apenas no `.env`:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Crie contas **de teste** brasileiras distintas de vendedor e comprador. Entre na conta de vendedor de teste e crie a aplicação de Assinaturas. Para esse fluxo, o guia oficial indica o Access Token da seção **Produção da aplicação do vendedor de teste**. Coloque-o em `MP_TEST_ACCESS_TOKEN` após confirmar que a conta é de teste. Preencha `MP_TEST_PAGADOR_EMAIL` com o e-mail exato `@testuser.com` do comprador e `MP_TEST_VENDEDOR_ID` e `MP_TEST_PAGADOR_ID` com os IDs dessas contas de teste no Mercado Pago (não use o ID local do aluno). Configure `MP_TEST_CREDENCIAL_CONFIRMADA=ASSINATURAS_TESTE` somente após conferir os dois IDs. Mantenha a credencial legada vazia e use somente dados de teste fornecidos pelo Mercado Pago.

Use uma instância MySQL executada na própria máquina. A conexão local com o banco jamais pode usar túneis ou proxies que encaminhem tráfego ao banco oficial da Oracle Cloud ou a outro banco remoto. O túnel HTTPS descrito neste guia serve somente ao retorno HTTP da aplicação.

A configuração rejeita IDs iguais para vendedor e comprador. No modo `mp_test`, a aplicação exige `NODE_ENV=development`, sem Render ou implantação de demonstração, e o banco MySQL local dedicado `academia_kripton_checkout_test`. Antes de criar uma assinatura ou aprovar um pagamento, ela consulta `/users/me` para conferir que o titular do token é o vendedor configurado. A confirmação também compara o vendedor da assinatura e do pagamento, o comprador (ID e e-mail), a referência da tentativa, o ID da assinatura, o ID numérico da fatura, o ID do pagamento e seus vínculos. Pagamentos só passam com aprovação, BRL, valor exato do plano e estorno igual a zero; a chave de idempotência existente continua vinculada à tentativa.

**Limite da verificação:** a API confirma que os IDs e o token correspondem entre si, mas não fornece nesta integração um atestado verificável por código de que as contas são fictícias. `MP_TEST_CREDENCIAL_CONFIRMADA` e os IDs são uma confirmação operacional: confira-os na área **Contas de teste** do Mercado Pago e não use IDs de contas reais. A restrição ao modo de desenvolvimento e ao banco local reduz o alcance de um erro de configuração, mas não substitui essa conferência e não é proteção para publicar o modo `mp_test` em produção.

## Retorno HTTPS e execução

Use um endereço HTTPS público de homologação autorizado que encaminhe requisições ao servidor local. Com o agente ngrok instalado e autenticado na sua conta de homologação, por exemplo, abra outro terminal e mantenha este comando rodando durante o teste em Windows ou Linux:

```sh
ngrok http 3000
```

Copie o endereço HTTPS de encaminhamento exibido pelo agente e acrescente `/checkout/success`, por exemplo `https://SEU-ENDERECO.ngrok-free.app/checkout/success`. Salve essa URL em `MP_BACK_URL`. A URL deve ter um nome de host público e o caminho exato, sem query ou fragmento. Se o endereço mudar, atualize o `.env` e reinicie a aplicação. Use o túnel somente com a instância local de testes e feche-o ao terminar. [Documentação do ngrok](https://ngrok.com/docs/getting-started/)

Na pasta do projeto, execute os mesmos comandos em PowerShell e Linux:

```sh
node --env-file=.env integration/migrate.mjs
npm run demo:unidades:local
npm start
```

O segundo comando cadastra unidades fictícias para contratar o Básico. Com a aplicação e o túnel em execução, abra a URL de retorno no navegador. O retorno abre `http://localhost:3000/dashboard.html#faturas` por padrão. Se o login foi feito por outro endereço de loopback, configure `MP_TEST_ORIGEM_LOCAL` com a origem exata, por exemplo `http://127.0.0.1:3000`. O navegador usa a sessão que já existe naquela origem.

## Recuperar um pagamento existente

1. Quando a atualização estiver disponível no remoto autorizado, execute `git switch fix/checkout-mercadopago-teste-recuperacao` e `git pull --ff-only`. Mantenha o `.env` com `PAYMENT_MODE=mp_test`, as mesmas credenciais de teste e o schema local `academia_kripton_checkout_test`. Reinicie com `npm start`.
2. Entre pela mesma origem local usada no login e abra **Faturas**. Na linha **Mercado Pago teste externo** correspondente ao pagamento realizado, clique em **Verificar pagamento**. Essa ação só consulta a cobrança existente. Para recuperar a tentativa, o túnel pode ficar desligado.
3. Se continuar pendente ou ocorrer erro, rode o diagnóstico abaixo. Use o UUID da tentativa existente no banco local.

Os comandos funcionam em PowerShell e Linux com Node que ofereça `--env-file`.

```sh
node --env-file=.env scripts/reconciliar-checkout.js verificar UUID_DA_TENTATIVA --dry-run
```

Se o diagnóstico mostrar `pagamento_aprovado: true`, repita o comando sem `--dry-run` para registrar a confirmação e recarregue Faturas. O modo `--dry-run` só lê dados. O comando `listar` mostra até 100 tentativas pendentes locais.

Se a busca de faturas pelo ID da assinatura falhar ou retornar vazia, obtenha no painel do vendedor de teste o **ID numérico do pagamento já realizado**. Acrescente `--pagamento=ID_NUMERICO` ao comando de verificação, começando em modo `--dry-run`. Esse filtro encontra a fatura pelo pagamento. A recuperação ainda precisa encontrar a assinatura correta na fatura e confirmar o pagamento no provedor. Antes de repetir qualquer pagamento, conclua a investigação da tentativa existente.

## Diagnóstico das consultas

| Operação no log | Recurso consultado | O que verificar |
| --- | --- | --- |
| `consultar_assinatura` | `GET /preapproval/{id}` | Detalhes da assinatura vinculada, referência local, pagador, valor, moeda e status `authorized`. |
| `buscar_assinaturas` | `GET /preapproval/search?payer_email=…` | Vínculo por referência e ID do pagador quando necessário. Resposta paginada em `paging` e `results`. |
| `buscar_faturas` | `GET /authorized_payments/search` | Filtro `preapproval_id` ou `payment_id`, com `paging` e `results`. Cada item contém o ID de assinatura e os dados do pagamento em `payment`. |
| `consultar_fatura` | `GET /authorized_payments/{id}` | Consulta pelo ID da fatura recorrente quando indicada pelo webhook assinado. |
| `consultar_pagamento` | `GET /v1/payments/{id}` | Consulta pelo ID do pagamento ligado à fatura. Exige aprovação, ausência de estorno, BRL e valor do plano. `live_mode: true` só é aceito quando os IDs configurados de vendedor e pagador de teste e o e-mail do pagador coincidem com o pagamento. |

[Referência de Assinaturas do Mercado Pago](https://www.mercadopago.com.br/developers/pt/reference/online-payments/subscriptions/overview)

Se houver erro, compartilhe os campos sanitizados `etapa`, `operacao`, `endpoint`, `statusHttp`, `codigo`, `codigoProvedor`, `motivo` e `recusaDefinitiva`, quando presentes. O endpoint é exibido como modelo, sem identificadores nem parâmetros. A saída omite o conteúdo bruto do provedor. O 400 registrado antes desta atualização não identificava a consulta. O log obtido numa nova verificação identifica a etapa que falhar, caso o erro persista.

Uma resposta `dados_incompativeis` inclui a validação que falhou. Se a assinatura for válida e autorizada, o diagnóstico distingue uma busca vazia, faturas incompatíveis e um pagamento que não passou nas verificações. Faturas exibe tentativas pendentes vindas do banco local. O extrato passa a exibir a transação aprovada quando a confirmação é gravada.

Quando o diagnóstico retornar `pagamento_incompativel`, consulte `falhas_pagamento`. A lista reúne as regras que falharam nos pagamentos consultados e contém apenas códigos fixos, sem valores retornados pela API. `live_mode: true` só é aceito quando o titular do token, o vendedor da assinatura e do pagamento e o comprador da assinatura e do pagamento correspondem aos IDs configurados, e o e-mail do comprador também confere. Campo ausente, estorno, ID divergente ou ambiente fora do perfil local de teste é rejeitado. A correspondência de IDs não prova sozinha que as contas são fictícias; verifique-as na área Contas de teste antes de configurar o opt-in.

O guia oficial do Mercado Pago para testar Assinaturas descreve o uso de credenciais de produção de uma aplicação criada pelo **vendedor de teste** com um **comprador de teste**. O guia não especifica qual valor `GET /v1/payments/{id}` devolve em `live_mode` para essa combinação. Use o diagnóstico sobre o pagamento já existente para verificar o campo. [Guia oficial de testes](https://www.mercadopago.com.br/developers/pt/news/2023/11/16/Questions-on-how-to-test-your-integration--)

### Pagamento de duas contas de teste com `live_mode: true`

O `--dry-run` informa `vinculos_identidade` quando encontra um pagamento com `live_mode: true`. Para cada combinação encontrada, compara `collector_id` da assinatura e do pagamento e compara `payer_id` da assinatura com `payer.id` do pagamento. Cada comparação resulta em `coincide`, `diverge` ou `inconclusivo`, sem imprimir os IDs. A tentativa local é ligada pela referência externa e pelo ID da assinatura. A fatura liga a assinatura ao ID do pagamento. [Obter assinatura](https://www.mercadopago.com.br/developers/pt/reference/online-payments/subscriptions/get-preapproval/get) · [Buscar faturas](https://www.mercadopago.com.br/developers/pt/reference/online-payments/subscriptions/authorized-payment-search/get) · [Obter pagamento](https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-pro-preferences/get-payment/get)

O painel oficial mostra o User ID das contas de teste. A API de criação de usuários de teste devolve o ID da conta que acabou de criar. O recurso `/users/me` é citado pelo Mercado Pago para identificar o usuário autenticado por OAuth, e a resposta de emissão OAuth inclui `user_id`. Esses recursos ajudam a investigar o titular e os participantes. A documentação consultada não estabelece um contrato que, com o token de produção da aplicação de um vendedor de teste, comprove o tipo de ambas as contas existentes e o caráter fictício de um pagamento de assinatura marcado como `live_mode: true`. O exemplo da tag `test_user` na consulta de usuários do Mercado Livre tem outro contexto de API e autenticação. [Contas de teste](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro-preferences/test-accounts) · [Criar usuário de teste](https://www.mercadopago.com.br/developers/pt/reference/test_user/_users_test/post) · [OAuth](https://www.mercadopago.com.br/developers/pt/reference/authentication/oauth/_oauth_token/post) · [Consulta de usuários do Mercado Livre](https://developers.mercadolivre.com.br/pt_br/realizacao-de-testes/servico-consulta-de-usuarios)

A referência de pagamentos também exemplifica `payer.type: customer`. A comparação é literal e uma divergência de IDs requer verificar se ambos os recursos usam o mesmo tipo de identidade. Mesmo com os dois vínculos coincidentes, o diagnóstico mantém `ambiente_contas: nao_comprovado` e a tentativa em espera. Use o mesmo UUID para continuar investigando o pagamento existente. Se o provedor confirmar uma forma verificável de comprovar esse cenário, a regra poderá ser reavaliada na homologação. Até lá, preserve a tentativa e a assinatura existentes.

Para encerrar uma pendência, o Krypton exige confirmação de cancelamento da assinatura e uma resposta válida com total zero de faturas. Faturas existentes e respostas inconclusivas exigem revisão individual.

## Evidência

As suítes usam respostas fictícias do provedor e MySQL local descartável. A consulta de uma tentativa existente depende do ambiente local e das credenciais de teste.

### Evidências da homologação acadêmica

Na integração simulada com a `main`, passaram 102 testes automatizados, 18 testes de integração e a suíte adicional dos perfis profissionais. A validação aplicou as 14 migrations existentes em MySQL 8 descartável, sem adicionar migrations. Os testes cobriram os cinco perfis, matrículas, bloqueios por plano e o checkout acadêmico simulado.

O teste de integração do checkout externo usa respostas do Mercado Pago simuladas e mantém `live_mode: true` até a gravação. Duas reconciliações concorrentes e uma repetição sequencial preservam uma tentativa confirmada, um único plano e uma única transação `mercadopago_test`, sem novo POST de assinatura. O cenário comprova o comportamento do aplicativo com mocks. A natureza fictícia das contas usadas no provedor depende de conferência no painel. O ambiente oficial continua em `PAYMENT_MODE=demo`.
