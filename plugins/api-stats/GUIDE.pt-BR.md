# Guia de Chamadas de modelos

Veja quantas vezes os modelos são chamados, a taxa de sucesso, os tempos e o uso de tokens que eles retornam. Abra uma chamada para ver seus parâmetros, a solicitação real e a resposta, e descobrir por que uma geração falhou ou quais parâmetros estavam errados.

## Primeiros passos

1. Ative "Chamadas de modelos" na lista de plugins.
2. Abra a aba "Chamadas de modelos" em "Configurações → Plugins → Chamadas de modelos". Para ter um atalho na barra lateral, ative "Mostrar chamadas de modelos na barra lateral" em "Configurações de estatísticas" (desativado por padrão).
3. Gere conteúdo ou converse com um modelo; as novas chamadas aparecem nas estatísticas automaticamente.

Chamadas feitas antes de ativar o plugin não são registradas. Desativar o plugin interrompe o registro e mantém os registros existentes.

## Configurações

Altere-as na aba de configurações em "Configurações → Plugins → Chamadas de modelos" e clique em "Salvar configurações".

- **Mostrar chamadas de modelos na barra lateral**: desativado por padrão. Quando ativado, um atalho "Chamadas de modelos" aparece na barra lateral.
- **Período padrão**: hoje, últimos 7 dias, últimos 30 dias ou todo o período; usado na próxima vez que você abrir as estatísticas. O padrão são os últimos 30 dias.
- **Registrar novas chamadas**: desative para pausar o registro sem apagar o que já existe; chamadas em andamento ainda registram o resultado final. Ative de novo para voltar a registrar.
- **Registrar solicitações e respostas**: ativado por padrão. Salva prompts, texto das mensagens, nomes de ferramentas e um resumo do texto retornado, além da solicitação real enviada ao serviço do modelo nas chamadas de imagem, áudio e vídeo, para ajudar na depuração. Quando desativado, as novas chamadas guardam só o modelo, o tipo, a duração e os tokens.

As configurações pertencem a este plugin e são salvas no navegador atual ou na área de trabalho local; elas se mantêm ao atualizar, recarregar ou desativar o plugin.

## Filtrar e consultar

Filtre por período, tipo de chamada, canal, modelo e resultado. Mude para "Por dia" para ver a variação diária e clique em uma data para ver as chamadas daquele dia; "Por modelo" compara o número de chamadas e os tempos entre modelos.

Em "Chamadas", clique em "Ver" para consultar os parâmetros da chamada (prompt, mensagens, nome da ferramenta, número de recursos, configurações), a solicitação real e um resumo da resposta (texto, status da tarefa, código de erro). A solicitação real é o endereço, os cabeçalhos e o corpo que o script de chamada enviou ao serviço do modelo, junto com o status e o conteúdo retornados pelo serviço. Ela é registrada só nas chamadas de imagem, áudio e vídeo, não nas de texto e chat. Chamadas com falha mostram uma mensagem e um código de erro: a explicação do próprio serviço, quando ele a retornou, ou uma mensagem fixa do app; endereços e chaves nunca são exibidos.

"Exportar chamadas filtradas" baixa todas as chamadas que correspondem ao filtro, independentemente da página atual. "Limpar chamadas" pede confirmação e apaga só os registros de chamadas, não as configurações do plugin.

## Como entender os números

- **Taxa de sucesso**: chamadas bem-sucedidas divididas pela soma das bem-sucedidas e das com falha. Chamadas canceladas, em andamento e com "Resultado não confirmado" não entram na conta.
- **Duração média**: conta só as chamadas bem-sucedidas e com falha. P95 significa que pelo menos 95% dessas chamadas não demoraram mais que esse valor.
- **Uso de tokens**: soma só o uso que o modelo realmente retornou; "—" indica que nada foi retornado. Custos não são estimados.
- **Chamadas de vídeo**: cada geração de vídeo ocupa uma linha. Ela aparece como "Em andamento" após o envio e passa a bem-sucedida ou com falha quando chega o resultado final; a duração vai do envio ao resultado. A solicitação real inclui o envio e a última consulta de status. Consultas intermediárias de "ainda gerando" não são registradas separadamente.
- **Chamadas de chat**: uma conversa pode chamar o modelo várias vezes; cada chamada é contada, e os resumos da conversa aparecem separadamente.

As estatísticas não incluem chamadas feitas pelos próprios agentes externos e não registram cada solicitação repetida dentro de uma geração. Chamadas sem resultado quando a página foi atualizada ou o plugin foi desativado aparecem como "Resultado não confirmado" e não são repetidas automaticamente.

## Onde os dados ficam

A versão web guarda os registros no navegador atual; a área de trabalho local, na área de trabalho atual. Com "Registrar solicitações e respostas" ativado, são salvos os prompts, o texto das mensagens e os resumos das respostas (até 8.000 caracteres cada e as 12 mensagens mais recentes). Chamadas de imagem, áudio e vídeo também salvam a solicitação real, incluindo o endereço do serviço e os cabeçalhos, com as chaves mascaradas; de imagens e outros arquivos são registrados só o tipo e o tamanho. Ao desativar essa opção, os novos registros deixam de incluir conteúdo; os existentes são mantidos.

Os registros nunca são enviados nem apagados automaticamente.
