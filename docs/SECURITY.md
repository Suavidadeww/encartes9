# Segurança

O cadastro público está desativado no Supabase Auth. O painel consulta `current_admin_role()` com a sessão atual e bloqueia contas sem papel ativo. As políticas RLS aplicam a mesma autorização nas tabelas. O proprietário gerencia configurações e financeiro. O editor gerencia categorias, supermercados e encartes.

O código do painel é carregado por rota. O service worker exclui o painel, seu módulo de JavaScript e as requisições ao Supabase do cache. Cloudflare Pages envia `X-Robots-Tag: noindex, nofollow` e `Cache-Control: no-store` em `/admin` e suas subrotas.

O build valida que `VITE_SUPABASE_ANON_KEY` é uma chave pública. Guarde credenciais de servidor, senhas e chaves de provedores no ambiente correspondente. Mantenha a configuração de IA no Vault quando as funções desse módulo forem adicionadas.

Alterações nas tabelas administrativas geram registros de auditoria com ator quando a operação usa uma sessão Auth, horário e dados anteriores e posteriores. Valores de configurações e referências de segredo dos provedores ficam de fora do registro. Somente o proprietário lê o histórico.

Os arquivos dos três buckets são privados. Mantenha as gravações de arquivos nos serviços que validam o conteúdo. Os testes SQL cobrem contas anônimas, sem papel, proprietários e editores.

O histórico de um supermercado é consultado por uma função que verifica o papel da sessão e retorna somente eventos do cadastro solicitado e nomes dos campos alterados. O log completo segue restrito ao proprietário.
