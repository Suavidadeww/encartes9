# Verificação da entrega

## Build e fluxos automatizados

- TypeScript estrito, ESLint e build de produção Vite.
- Vitest, Playwright Chromium, testes Deno e suítes SQL em PGlite.
- O Wrangler compilou as Pages Functions e serviu o build completo em localhost. A API usada para os testes de interface retornou dados controlados e os JPEGs de referência fornecidos.
- Os testes de PWA verificaram a instalabilidade reportada pelo Chromium, o convite após abrir o leitor, a recusa lembrada por 14 dias e a atualização após ação explícita. Uma leitura em cache reabriu offline, serviu um trecho de quatro bytes com HTTP 206 e recusou o original após a validade. O painel ficou fora do fallback offline.
- No emulador de Cloudflare Pages, a home, o supermercado prerenderizado e o encarte vigente retornaram HTTP 200. Um encarte vencido retornou HTTP 410 e encaminhou o visitante para o supermercado por um link. Sitemap e robots responderam como esperado.

## Qualidade medida

| Verificação | Resultado local |
| --- | --- |
| Lighthouse móvel na home com o catálogo de teste | Desempenho 96, acessibilidade 100 e SEO 100 |
| LCP e CLS | 2,31 s e 0,000 |
| Axe e largura horizontal | 15 combinações de página e viewport sem violações automatizadas ou rolagem horizontal da página |
| Fidelidade do JPEG | Os 1.477 × 2.363 pixels exibidos no leitor coincidiram com a decodificação do original |

A revisão de largura cobriu 360, 768 e 1.280 px na home, no supermercado, no leitor, na tela offline e no login. Os testes do leitor também verificaram duas páginas de um PDF pelo worker local, foco, teclado, tela cheia e gestos emulados.

## Validação em ambiente hospedado

A publicação ainda depende de acesso ao projeto Cloudflare Pages, de um repositório remoto ou projeto de upload direto definido e da conexão Supabase do ambiente de destino. O Wrangler local compilou e executou as funções, mas sua sessão não estava autenticada para publicar.

Depois da publicação, repita os testes de integração com a instância real do Supabase, incluindo Storage, Auth, funções, agendamentos, expiração e purga. Confira também anúncios habilitados na conta, instalação em aparelhos físicos Android e iOS e a prévia do compartilhamento no WhatsApp. A auditoria automatizada de acessibilidade tem cobertura complementar à leitura assistiva manual.

O procedimento de publicação e rollback está no [guia de implantação](DEPLOY.md).

