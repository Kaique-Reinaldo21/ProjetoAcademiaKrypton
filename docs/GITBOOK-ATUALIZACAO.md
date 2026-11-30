# Atualização proposta para o GitBook

**Status:** material preparado no repositório; **a publicação direta no GitBook não foi realizada**.

O GitBook existente pode ser atualizado sem perder suas páginas atuais. Sugestão de navegação:

- **Comece aqui / Getting started / Primeros pasos**
  - Português — [Guia da Faculdade](GUIA-FACULDADE.md)
  - English — [Classroom Quickstart](QUICKSTART-EN.md)
  - Español — [Inicio rápido](INICIO-RAPIDO-ES.md)
- **Arquitetura existente** — Node.js, Express, Prisma, MySQL, serviços e rotas.
- **API de homologação** — `/api-docs.html` e `/openapi.json`. Rotas listadas conforme código atual.
- **Ambientes** — Windows PowerShell, Zorin/Linux, MySQL local versus Clever Cloud, Render.
- **Próximos módulos** — aluno, personal, nutricionista, recepção, administração, jobs.

Este conteúdo é uma base para sincronização/cópia editorial no GitBook. **Não confundir a trilíngue documentação com interface do site traduzida**: suporte PT/EN/ES no produto requer internacionalização de frontend/backend e deve ser projeto posterior.

## Checkout acadêmico e homologação do Mercado Pago

1. Em **Ambientes**, adicione o [guia técnico de homologação local](mercadopago-teste-local.md) e faça a referência cruzada com o [README](../README.md#checkout-acadêmico-e-homologação-local).
2. Registre os resultados locais da integração simulada com a `main`. Passaram 102 testes automatizados, 18 testes de integração e a suíte dos perfis profissionais. Foram aplicadas as 14 migrations existentes em MySQL 8 descartável.
3. Descreva a evidência com mocks de `live_mode: true`. Duas reconciliações concorrentes e uma repetição sequencial conservaram um único plano e uma única transação. Informe que a natureza fictícia das contas depende de conferência no painel do Mercado Pago.
4. Preserve a orientação de usar IDs distintos e conexão direta com o MySQL local. Túneis ou proxies de banco direcionados ao ambiente oficial são proibidos. Registre `PAYMENT_MODE=demo` como configuração do ambiente oficial.
5. Atualize a versão publicada do GitBook pelo fluxo editorial após a aprovação da integração.

## Evidências a atualizar depois do deploy
- Resultado local de `npm run check:env` e `npm run check:db` (sem segredos).
- Captura da documentação em `/api-docs.html`.
- Status das migrations, sem revelar informações privadas.
- Confirmação de quais unidades foram cadastradas por via administrativa legítima.
