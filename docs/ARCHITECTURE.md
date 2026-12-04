# Arquitetura

O frontend é uma SPA React 18 e TypeScript com Vite. Cloudflare Pages serve o build em `dist`. O catálogo público e o visualizador usam rotas próprias.

O PostgreSQL do Supabase tem RLS em todas as tabelas de aplicação. O catálogo anônimo usa views com `security_invoker`, permissões por coluna e filtros de vigência e atividade no banco. Páginas públicas devem usar um cliente anônimo separado da sessão administrativa. A view financeira calcula atraso no fuso `America/Sao_Paulo`.

Os buckets `flyers`, `receipts` e `ad-assets-private` são privados. A entrega pública de originais e miniaturas será feita por uma Edge Function de mídia que verifica a vigência e encaminha os bytes do arquivo. Isso protege os arquivos enviados para rascunhos, lançamentos futuros e encartes vencidos. O upload validado, o agendamento, a purga e os demais jobs entram com os respectivos módulos. Use o Supabase Storage API para gravar ou apagar os objetos.

O service worker guarda o shell público, exclui as rotas administrativas do fallback de navegação e pede confirmação antes de atualizar. As consultas públicas e a mídia do visualizador têm critérios de validade e limites de cache próprios.

## Catálogo administrativo

Listas consultam o Supabase com busca sem acentos, filtro e paginação por servidor. Formulários usam controle de versão em `updated_at` para evitar sobrescrever alterações simultâneas. A exclusão registra `deleted_at`, preserva vínculos e move o registro para o filtro **Arquivados**.

Uma cidade pode ser padrão por vez. Ao escolher outra, a troca ocorre na mesma transação. Antes de excluir ou desativar a cidade padrão, remova essa definição ou escolha outra cidade ativa.

O supermercado aceita URL de logotipo. O proprietário pode consultar o plano vigente calculado a partir das assinaturas aprovadas.

## Fluxo de encartes

O administrador cria o registro antes do upload. O servidor autoriza caminhos únicos no bucket privado com URLs assinadas de upload. As Edge Functions verificam MIME, assinatura, tamanho e número de páginas antes de vincular o lote. A troca de arquivos e a ordem são gravadas em transações, preservando o slug. Miniaturas usam caminhos próprios.

A validade pode vir de imagens redimensionadas de até duas páginas enviados aos slots de visão. Se a cadeia não encontrar uma data válida, o navegador carrega Tesseract e o modelo português do próprio site. O original permanece íntegro. Resultados sugeridos não sobrescrevem datas editadas manualmente.

O banco deixa de exibir um encarte assim que a vigência termina. A rotina horária reivindica um lote e consolida as métricas antes de remover os objetos pela API de Storage. Ela conclui o registro de remoção e apaga o encarte somente após confirmar a ausência dos objetos. Falhas permanecem disponíveis para retentativa.

## Catálogo público

O navegador consulta o Data API com a chave pública sem compartilhar a sessão administrativa. A pesquisa usa `unaccent` no PostgreSQL. Os filtros são codificados na URL e a cidade escolhida pode ser guardada no navegador. A grade usa os tamanhos originais já registrados para expor miniaturas responsivas sem cortar a imagem.

A consulta pública recebe identificadores e dimensões dos arquivos. Só a Edge Function resolve caminhos no Storage após consultar a view de vigência. O endpoint entrega os bytes originais quando solicitados, aceita intervalos de leitura e sinaliza que a resposta não deve ser cacheada. O visualizador usa o original e a data de validade recebidos da função de mídia para operar offline.

## Visualizador público

O leitor abre em `/:cidade/encarte/:slug` e carrega sua interface sob demanda. Nas imagens, exibe a miniatura disponível enquanto aguarda os bytes do original. Para PDFs, o PDF.js solicita o original ao mesmo endpoint de mídia e renderiza em canvas somente a página selecionada. O build inclui o worker versionado e os recursos de decodificação em `/pdf/`.

## Publicidade

O AdSense usa três posições configuradas pelo proprietário. O navegador só carrega o script com consentimento, e a função que serve ads.txt lê o Publisher ID da configuração pública.

Campanhas próprias usam um bucket privado. A função de mídia verifica vigência, anunciante e posição antes de transmitir o banner ou redirecionar para o endereço da campanha. O registro de cliques depende da preferência do visitante e usa deduplicação no banco. As mutações administrativas passam pela auditoria existente.

## Gestão comercial e financeira

A assinatura vigente e aprovada no banco determina os benefícios. A data final é exclusiva no banco. A interface converte o último dia informado no começo do dia seguinte em São Paulo. A coluna legada de plano do supermercado não concede benefícios.

Publicações, reservas e aprovações compartilham o bloqueio transacional por supermercado. A validação considera o início de sobreposições e as mudanças de plano no período do encarte. Se um agendamento perder a vaga, o job pode tentar de novo enquanto o encarte estiver vigente.

O financeiro usa uma view com RLS e status calculado. A função de comprovante verifica a sessão do proprietário antes de resolver a referência e assinar o arquivo privado. As alterações de planos, assinaturas e lançamentos usam a auditoria do banco.

## Estatísticas

O navegador solicita consentimento separado para visitas e visualizações. Um UUID temporário da sessão é transformado em HMAC diário na Edge Function. O banco serializa por sessão a deduplicação móvel de visualizações por 30 minutos, inclusive na passagem de dia. As origens guardam apenas rótulos ou domínios sanitizados.

Eventos aceitos alimentam os agregados diários na mesma transação. A identificação histórica dos encartes permanece nos agregados após a purga. Valores financeiros e relatórios detalhados exigem o papel de proprietário no banco.
