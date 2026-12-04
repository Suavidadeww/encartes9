# Ambiente e publicação

## Supabase local

Com Docker disponível, execute na raiz do projeto:

```sh
npx supabase@3.5.0 start
npx supabase@3.5.0 test db
npx supabase@3.5.0 status -o json | node scripts/test-local-signup.ts
```

Copie `.env.example` para `.env.local` e informe a URL da API local e uma chave pública do Supabase. A saída de status também pode conter credenciais de servidor. Mantenha essa saída privada.

O seed local inclui categorias iniciais. Ele não cria contas. Execute o provisionamento abaixo para testar o acesso administrativo.

## Primeiro proprietário

1. Com as migrations aplicadas, desative **Allow new users to sign up** e o login anônimo nas configurações de Auth de qualquer projeto hospedado. Mantenha o provedor de e-mail habilitado. O projeto local tem essas opções em `supabase/config.jsonc`.
2. Em **Authentication → Users**, crie uma conta confirmada com e-mail e senha exclusivos. Copie o UUID da conta.
3. Abra `supabase/provision/first-owner.sql` no editor SQL privado, substitua o UUID de exemplo e execute o arquivo inteiro. O script valida a conta e protege o provisionamento contra execução repetida para uma conta diferente.
4. Em `/admin`, entre com a nova conta e verifique a indicação **Perfil proprietário**. A criação de novos administradores pelo painel entra em uma etapa posterior.

Use `npx supabase@3.5.0 gen types typescript --schema public` após alterações no schema para gerar os tipos da API antes de acrescentar novos clientes de dados.

## Cloudflare Pages

Conecte o repositório GitHub ao Pages. Configure Node.js 24, build com `npm run build` e diretório de saída `dist`. Use projetos Supabase distintos para preview e produção. Em cada ambiente, configure `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` com a URL e a chave pública correspondentes. Se o Supabase usar domínio personalizado, inclua esse host no `connect-src` de `public/_headers`.

O fallback SPA é nativo do Pages. O arquivo `public/_headers` controla a política de segurança e os cabeçalhos do manifesto, do service worker e da área administrativa.

## Verificar os cadastros

Com a conexão local configurada e a migration de catálogo aplicada, entre em `/admin`. Cadastre uma cidade e uma categoria ativas antes do primeiro supermercado. No cadastro de cidades, use **Definir como padrão**. No cadastro de supermercados, desative ou arquive um registro, consulte o filtro e abra **Histórico**.

## Operação de encartes e validade

Aplique as migrations no ambiente de teste. No Supabase local, execute também `npx supabase@3.5.0 functions serve`. Em um projeto remoto já vinculado à CLI, publique as quatro funções com `npx supabase@3.5.0 functions deploy flyer-upload ai-settings extract-validity purge-expired-flyers --use-api --no-verify-jwt`. As três funções do painel validam a sessão com Supabase Auth e consultam o papel no banco. A purga valida um segredo exclusivo do cron.

Para habilitar a agenda e a purga, gere um segredo aleatório de pelo menos 32 caracteres. Armazene-o no ambiente das Edge Functions em `ENCARTE_PURGE_SECRET` e no Vault em `encarte_purge_secret`. Salve no Vault, em `encarte_project_url`, a URL base do ambiente correspondente. Execute `supabase/provision/flyer-cron.sql` como postgres depois de implantar as funções. O agendador publica por minuto, tenta purgar por hora e limpa órfãos semanalmente. Antes de ativar deleções, configure `purge_dry_run` como true em `site_settings` e verifique o relatório da rotina de purga em homologação.

Os limites de upload e vigência são configurados em `site_settings` pelas chaves `image_mb`, `pdf_mb`, `max_pages`, `max_validity_days`, `default_validity_days`, `require_manual_dates`, `purge_grace_hours`, `abandoned_draft_days` e `purge_dry_run`. Os limites de upload também respeitam o teto do bucket. A cota local de cada provedor pode ser ajustada no painel.

Acesse **Encartes** no painel e salve um encarte com PDF ou imagens. Verifique a prévia, a ordenação, as sugestões e a confirmação que antecede a publicação. Em **Inteligência artificial**, um proprietário pode configurar os três slots de modelos com visão. Ative somente contas sem cobrança habilitada. O OpenRouter exige um modelo com sufixo `:free`. Para os demais provedores, a confirmação do proprietário controla a ativação, pois a situação de faturamento é externa ao ENCARTE. Com todos os slots indisponíveis, o painel tenta OCR local em português.

A função SQL `flyer_gone` informa quando uma URL deve responder HTTP 410. A rota pública de encarte responde HTTP 410 quando a vigência termina ou há tombstone. Se o supermercado continua público, a resposta oferece acesso à página dele.

## Catálogo público

Publique `public-flyer-media` no mesmo ambiente das migrations. No Supabase remoto vinculado à CLI, use `npx supabase@3.5.0 functions deploy public-flyer-media --use-api --no-verify-jwt`. A função consulta a vigência a cada requisição e transmite o arquivo do bucket privado. A assinatura de leitura do Storage fica no servidor.

Com o ambiente configurado, publique um encarte válido pelo painel, escolha a cidade em `/`, busque o supermercado pelo nome e abra o arquivo original. Para usar domínio próprio no Supabase, autorize sua origem em `connect-src` e `img-src` de `public/_headers`. O responsável pode definir o endereço de contato por meio da chave `public_contact_email` de `site_settings`. Revise os textos legais e o contato antes do lançamento.

Os três JPEGs de referência podem ser usados pelo teste de navegador com `ENCARTE_REFERENCE_DIR` apontando para a pasta que os contém. Eles não fazem parte dos assets publicados.

## Verificar o visualizador

Em homologação, publique pelo painel um encarte com várias imagens e outro com um PDF de mais de uma página. Abra ambos pelo catálogo, use **Próxima** e **Anterior**, alterne os modos de ajuste e teste a tela cheia. Em um celular, amplie com dois dedos e arraste a página. Abra o original pelo link da barra de controles.

Com o cache do navegador desativado, verifique na aba Rede que o PDF usa o worker da origem do site em `/assets/`. Uma publicação do frontend precisa incluir o diretório `dist` completo, com os recursos auxiliares em `dist/pdf`.

## Publicidade e campanhas

1. Aplique a migration de publicidade e execute [ad-cron.sql](../supabase/provision/ad-cron.sql) como postgres. O banco retira campanhas vencidas das consultas públicas de imediato e o job atualiza o status a cada minuto.
2. Publique as Edge Functions com o comando abaixo. Configure `ENCARTE_AD_CLICK_SECRET` com um segredo aleatório de pelo menos 32 caracteres nas Edge Functions. A função usa o segredo para deduplicar os cliques por sessão, campanha e janela de 30 minutos.
3. Em **Publicidade**, informe o Publisher ID e o ID numérico de cada bloco AdSense que deseja ativar. A prévia do painel é ilustrativa. O arquivo público `/ads.txt` reflete o Publisher ID salvo e é servido pela função do Cloudflare Pages. Use as mesmas duas variáveis públicas do Supabase no ambiente de execução das Pages Functions e no build. Publique o projeto com a pasta `functions` e o build em `dist`.
4. Em **Anunciantes e campanhas**, cadastre o anunciante, escolha uma posição e envie as versões para celular e computador (JPEG, PNG ou WebP de até 3 MB cada). Confira a vigência, a página de destino e a situação financeira antes de ativar.
5. Em homologação, confira o arquivo `/ads.txt`, o bloqueio do script até o consentimento, a revogação pelo rodapé e a exibição de uma campanha vigente. Clique no banner patrocinado de teste e confirme o registro no histórico. Para validar a aprovação da conta e a entrega de anúncios, use o painel oficial do Google AdSense. Para anúncios personalizados no EEE, Reino Unido ou Suíça, o Google exige uma CMP certificada com integração TCF. [Requisitos do Google para publishers](https://support.google.com/adsense/answer/13554116).

```sh
npx supabase@3.5.0 functions deploy public-ad ad-campaign-save --use-api --no-verify-jwt
```

O banco registra somente uma chave derivada para deduplicação e uma origem opcional. A preferência de cliques é independente da permissão para carregar o Google AdSense.

## Planos, assinaturas e financeiro

A migration comercial inclui Gratuito, Essencial e Destaque. O Gratuito começa com cinco encartes ativos. Essencial e Destaque ficam inativos até o proprietário definir o preço. Os limites iniciais de Essencial e Destaque são dez e vinte encartes. Use **Planos** para alterar valores, periodicidade, limites e benefícios.

Em **Assinaturas**, selecione um supermercado e um plano, informe a vigência e salve. Em seguida, use **Aprovar**. O último dia da vigência inclui o dia inteiro no fuso de São Paulo. A aprovação impede períodos sobrepostos para o mesmo supermercado. O limite de encartes considera publicações e reservas simultâneas em cada período. Após uma redução de limite, os encartes já no ar permanecem até o fim da vigência. O agendador reavalia novos encartes antes de publicar.

O destaque prioriza os encartes na home. A página comercial pode receber um texto próprio na assinatura. Para vincular um banner do plano, selecione o supermercado no cadastro da campanha. A consulta de visualizações usa os eventos já registrados para encartes vinculados. A instrumentação e os relatórios consolidados entram na etapa de estatísticas.

Em **Financeiro**, registre o lançamento, filtre pelo período de vencimento e exporte os resultados em CSV. Use **Registrar recebimento** quando o pagamento for confirmado fora do sistema. O Supabase calcula vencidos a partir do vencimento local. Comprovantes opcionais aceitam PDF, JPEG, PNG ou WebP de até 8 MB. A função verifica o proprietário e gera uma URL assinada de 60 segundos.

Aplique a migration e publique as funções abaixo. Se o Storage assinar com um endereço interno, defina `ENCARTE_RECEIPT_PUBLIC_URL` no ambiente das Edge Functions com a origem acessível ao navegador. No Supabase local padrão, use `http://127.0.0.1:54321`. Em homologação, crie uma assinatura pendente, confirme que o benefício está oculto e aprove a assinatura. Teste uma publicação acima do limite, depois confira um lançamento vencido, seu recebimento, o CSV e a URL do comprovante.

```sh
npx supabase@3.5.0 functions deploy finance-record ad-campaign-save --use-api --no-verify-jwt
```

## Estatísticas e dashboard

1. Aplique a migration de estatísticas. Configure `ENCARTE_ANALYTICS_SECRET` como segredo aleatório de pelo menos 32 caracteres no ambiente das Edge Functions. Defina `ENCARTE_ANALYTICS_ORIGINS` com as origens públicas autorizadas, separadas por vírgula e sem barra final. Use valores diferentes em homologação e produção.
2. Publique as funções abaixo. O registro de cliques patrocinados continua usando `ENCARTE_AD_CLICK_SECRET`. O banco limita as requisições por janela de um minuto. A função usa um HMAC temporário da rede ou da sessão para esse limite, sem gravar endereços IP.
3. Execute [analytics-cron.sql](../supabase/provision/analytics-cron.sql) como postgres. Os dados agregados são atualizados ao registrar eventos. O job reconcilia os últimos dias e remove eventos brutos com mais de 13 meses em lotes. Os relatórios mantêm os agregados após a purga do encarte.
4. Em homologação, abra o catálogo, recuse a coleta e verifique a ausência de chamadas a `public-stat`. Autorize **Estatísticas de uso** nas preferências, visite um encarte e recarregue a página. A visualização do mesmo encarte deve continuar única para a mesma sessão por 30 minutos. Revogue a escolha e verifique que a coleta para.
5. Abra o painel como proprietário e confira os próximos vencimentos, os rankings, o gráfico e o CSV em **Estatísticas**. Entre como editor para conferir os indicadores operacionais e a proteção das áreas restritas.

```sh
npx supabase@3.5.0 functions deploy public-stat public-ad --use-api --no-verify-jwt
```

Os períodos dos relatórios usam o fuso de São Paulo. O total de sessões no período soma os visitantes distintos de cada dia. A mesma sessão pode contar de novo em outro dia. Os rankings e as origens do CSV incluem até 20 itens por grupo. Os indicadores próprios são calculados a partir dos eventos do ENCARTE.

## SEO, PWA e publicação final

- Configure `VITE_SITE_URL` com a origem canônica HTTPS. No Cloudflare Pages, configure as variáveis públicas do Supabase para o build e as Pages Functions. Use `npm run build`, saída `dist` e pasta de funções `/functions` na raiz do repositório. O build gera HTML para as páginas estáticas e os supermercados públicos. As Pages Functions atendem sitemap, robots, ads.txt e metadados de encarte.
- Valide primeiro a branch de preview com seu próprio projeto Supabase. Consulte `/sitemap.xml`, abra diretamente um mercado e confira um encarte vigente e um vencido com as ferramentas de rede. Confirme as respostas 200 e 410, o canonical e as tags Open Graph. Ative o domínio de produção e verifique o HTTPS antes de anunciar o endereço.
- O navegador usa cache curto para consultas públicas gerais. Consultas de detalhe e mídia podem ficar até sete dias. As miniaturas têm limite de 150 arquivos. O cache de originais mantém até 80 MiB e registra os arquivos abertos no leitor. O aplicativo recusa mídia armazenada depois da validade registrada e invalida registros removidos assim que recebe essa informação do servidor. Uma remoção antecipada ocorrida enquanto o aparelho está desconectado só pode ser detectada quando ele voltar a se conectar. A coleta descarta eventos offline.
- Faça backup do banco antes da aplicação das migrations de produção. Guarde uma cópia criptografada, separe o acesso a Storage e Vault e exercite a restauração em homologação antes da publicação. Para rollback do frontend, restaure uma versão anterior em **Cloudflare Pages → Deployments**. Recuos do banco exigem uma estratégia própria de recuperação e conferência dos objetos no Storage. [Rollback do Cloudflare Pages](https://developers.cloudflare.com/pages/configuration/rollbacks/).
- Aplique as migrations no projeto correto e publique as funções de cada módulo conforme as etapas acima. A compilação do frontend depende da API pública para gerar os mercados. Publique novamente se um cadastro comercial precisar aparecer no HTML prerenderizado. O sitemap e as páginas de encarte consultam o catálogo atual.

```sh
npx supabase@3.5.0 functions deploy public-flyer-media --use-api --no-verify-jwt
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```
