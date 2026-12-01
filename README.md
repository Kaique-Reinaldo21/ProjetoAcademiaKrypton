<div align="center">
  <img src="public/logo.png" alt="Logotipo da Academia Krypton" width="140">
  <h1>Academia Krypton</h1>
  <p>Sistema integrado de gestão de academias</p>
  <p>
    <a href="https://projetoacademiakrypton.onrender.com/">Aplicação web</a> ·
    <a href="https://academia-krypton.gitbook.io/academia-krypton-docs/">Documentação oficial</a> ·
    <a href="https://projetoacademiakrypton.onrender.com/api-docs.html">Referência da API</a> ·
    <a href="https://drive.google.com/file/d/1T6nbHeTBPJ_pVfFMplTKtmy17PutEmuQ/view?usp=sharing">Apresentação Acadêmica — Vídeo Demonstrativo</a>
  </p>
</div>

## Sobre o projeto

A Academia Krypton é uma plataforma web desenvolvida como projeto acadêmico do curso de Desenvolvimento de Software Multiplataforma da FATEC Itaquera – Prof. Miguel Reale.

Seu objetivo é digitalizar e centralizar os processos de uma academia, integrando alunos, recepcionistas, personal trainers, nutricionistas e administração em um único ambiente.

## Funcionalidades

- Cadastro, autenticação e controle de acesso por perfil.
- Consulta de planos e unidades, contratação de planos e checkout acadêmico.
- Área do aluno com acompanhamento de atividades, treinos, alimentação e agendamentos.
- Gestão de alunos, atendimentos, agenda e profissionais.
- Elaboração de fichas de treino e planos alimentares personalizados.
- Painel administrativo com indicadores e gerenciamento de contas.
- Processamento assíncrono e notificações internas.

O ambiente público destina-se à demonstração acadêmica. Os pagamentos são simulados, sem cobranças reais.

## Tecnologias

| Camada | Tecnologias |
| --- | --- |
| Frontend | HTML, CSS, JavaScript e Bootstrap |
| Backend | Node.js, Express e API REST |
| Banco de dados | MySQL e Prisma ORM |
| Autenticação | JWT, bcryptjs e Google OAuth 2.0 |
| Integrações | Mercado Pago (teste), QR Code e SMTP |
| Infraestrutura | Render e Oracle Cloud |

## Documentação

A documentação oficial reúne os guias de instalação e configuração, a arquitetura do sistema, os modelos de dados, os requisitos, as regras de negócio e os casos de uso.

- [Documentação oficial — GitBook](https://academia-krypton.gitbook.io/academia-krypton-docs/)
- [Referência interativa da API — Swagger UI](https://projetoacademiakrypton.onrender.com/api-docs.html)
- [Especificação OpenAPI no repositório](public/openapi.json)
- [Guia de configuração local](docs/GUIA-FACULDADE.md)

## Checkout acadêmico e homologação local

O ambiente oficial usa `PAYMENT_MODE=demo`, com QR Code e Mercado Pago simulado. A integração externa `mp_test` é exclusiva de desenvolvimento, com MySQL local dedicado e IDs distintos para vendedor e comprador. Confira as duas contas no painel do Mercado Pago. Use uma conexão direta com o MySQL local, sem túneis ou proxies para o banco oficial.

A homologação com mocks e MySQL 8 descartável confirmou a persistência da tentativa, um único plano e uma única transação com `live_mode: true`, inclusive após reconciliações concorrentes e repetição sequencial. [Guia técnico](docs/mercadopago-teste-local.md) · [Instruções do GitBook](docs/GITBOOK-ATUALIZACAO.md)

## Contexto acadêmico

**Instituição:** FATEC Itaquera – Prof. Miguel Reale  
**Curso:** Desenvolvimento de Software Multiplataforma

Projeto desenvolvido em equipe, com aplicação de conceitos de Engenharia de Software, desenvolvimento web e gestão de projetos.
