# ENCARTE

Banca digital de encartes de supermercados. As etapas iniciais incluem a fundação web, o schema com permissões e o acesso administrativo.

## Desenvolvimento

Requer Node.js 24 ou superior.

1. Execute `npm ci`.
2. Para ativar o painel, siga o [guia de ambiente](docs/DEPLOY.md), preencha `.env.local` usando `.env.example` e provisione o primeiro proprietário.
3. Execute `npm run dev` e abra `/admin`.

Execute `npm run icons` após editar os SVGs em `brand/`.

## Verificação

```sh
npm run typecheck
npm run lint
npm test
npm run build
npx playwright install --only-shell chromium
npm run test:e2e
```

Os testes Playwright usam respostas controladas do Supabase. Os testes SQL e o teste de cadastro público usam a stack local do Supabase conforme o [guia de ambiente](docs/DEPLOY.md).

[Arquitetura](docs/ARCHITECTURE.md) · [Segurança](docs/SECURITY.md) · [Histórico](docs/CHANGELOG.md)
