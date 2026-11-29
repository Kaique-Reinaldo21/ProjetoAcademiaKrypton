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
MP_TEST_CREDENCIAL_CONFIRMADA=
MP_BACK_URL=https://checkout-homologacao.example.invalid/checkout/success
mercado_pago_access_token=
```

Gere um segredo local para `JWT_SECRET` e cole o resultado apenas no `.env`:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Crie contas **de teste** brasileiras distintas de vendedor e comprador. Entre na conta de vendedor de teste e crie a aplicação de Assinaturas. Para esse fluxo, o guia oficial indica o Access Token da seção **Produção da aplicação do vendedor de teste**. Coloque-o em `MP_TEST_ACCESS_TOKEN` após confirmar que a conta é de teste. Preencha `MP_TEST_PAGADOR_EMAIL` com o e-mail exato do comprador e `MP_TEST_CREDENCIAL_CONFIRMADA=ASSINATURAS_TESTE` após a conferência. Mantenha a credencial legada vazia e use somente dados de teste fornecidos pelo Mercado Pago.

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

O segundo comando cadastra unidades fictícias para contratar o Básico. Com a aplicação e o túnel em execução, abra a URL de retorno no navegador. Sem identificador de assinatura, ela deve redirecionar para `/dashboard.html?pagamento=pendente`. Faça o login e inicie a compra pela origem local `http://localhost:3000`.

## Repetição do teste externo

Abra o endereço local da aplicação no navegador e entre como o aluno fictício, selecione um plano e escolha Mercado Pago API de teste. Confira o redirecionamento ao checkout hospedado e entre nele com a conta de comprador de teste. Use apenas dados e meios de pagamento de teste do Mercado Pago. Depois do retorno HTTPS, reabra o painel no mesmo endereço local em que fez login e acompanhe o status. A autorização por si só mantém a tentativa aguardando. A matrícula é ativada após a confirmação da primeira fatura de teste.

Se houver recusa, anote apenas `statusHttp`, `codigo`, `motivo` e `recusaDefinitiva` do terminal. Uma recusa reconhecida na criação encerra a reserva local. Conflitos de idempotência, erros de rede, timeouts e respostas inconclusivas mantêm a reserva. Em caso de 409, abra a tentativa pendente pelo painel e use **Verificar ou retomar no Mercado Pago**. A busca exige uma assinatura correspondente ao pagador, à referência e ao plano. Quando o detalhe não traz o e-mail, o Krypton cruza o ID do pagador com a busca filtrada pelo e-mail de teste. Uma busca vazia não prova ausência de assinatura.

Para encerrar uma pendência conhecida, confirme a identidade e o cancelamento da assinatura no painel do vendedor de teste e repita a verificação no Krypton. A reserva local é encerrada apenas quando a API confirma cancelamento e uma consulta completa de faturas retorna total zero. Faturas existentes ou resultados inconclusivos exigem revisão individual. Tentativas antigas sem vínculo remoto suficiente também exigem revisão individual.

Na pasta do projeto, o operador local pode usar os mesmos comandos em PowerShell e Linux:

```text
node --env-file=.env scripts/reconciliar-checkout.js listar
node --env-file=.env scripts/reconciliar-checkout.js verificar UUID_DA_TENTATIVA --dry-run
node --env-file=.env scripts/reconciliar-checkout.js verificar UUID_DA_TENTATIVA
```

O modo `--dry-run` é apenas de leitura. A associação de uma assinatura existente não faz outro POST ao provedor. O link de retomada aparece no checkout autenticado.

## Evidência

As suítes automatizadas usam provedor simulado em memória e banco descartável. O teste contra a API externa depende da sessão com as duas contas de teste e de um retorno HTTPS autorizado. PIX Krypton e Mercado Pago simulado mantêm seus fluxos acadêmicos.
