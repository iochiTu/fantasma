# Notas de versão do Fantasmai

## Unreleased

+ [Added] Fantasmai Cloud: entre com um código enviado para o seu e-mail, e suas telas, chats, recursos e histórico de gerações são sincronizados automaticamente entre seus dispositivos.
+ [Added] Gere imagens e vídeos com os modelos do Fantasmai usando créditos. Os botões de gerar mostram quanto cada geração vai custar, e parar uma geração devolve os créditos.
+ [Added] Compre pacotes de créditos pelo menu da conta.
+ [Added] Convide amigos com seu código de indicação; vocês dois ganham créditos quando eles entram.
+ [Added] A interface está disponível em inglês, espanhol, japonês, português do Brasil e chinês simplificado. Ela segue o idioma do navegador até você escolher um em Configurações → Preferências ou no menu de idioma.
+ [Added] Um app móvel do Fantasmai para Android e iOS que usa a mesma conta e os mesmos créditos.
+ [Added] O site agora mostra o que o Fantasmai faz antes de você entrar, como funciona com o ChatGPT e o Claude, e um campo para sua primeira ideia, que se abre como um vídeo novo depois que você entra.
+ [Added] Conecte o Gemini, o Grok e o Muse ao Fantasmai, além do Claude, ChatGPT, Codex e Cursor. O menu da conta → Agentes e API tem os passos de cada um, e o app móvel copia o endereço e abre a página certa.
+ [Changed] O assistente da tela e o agente de Criar respondem no seu idioma.
+ [Changed] A biblioteca de prompts mostra os prompts no seu idioma, com títulos e tags traduzidos.
+ [Changed] Os plugins vêm da fonte de plugins do Fantasmai e mostram nomes, guias e configurações no seu idioma.
+ [Changed] Com o Fantasmai Cloud, a geração usa só modelos do Fantasmai: seus próprios canais, chaves de API e instalações de plugins ficam desativados.
+ [Changed] Nas histórias e nos vídeos completos, as imagens de uma cena agora combinam melhor entre si: a primeira é criada antes, e as outras seguem o lugar, a luz e o visual dela. O modelo de imagem também recebe a indicação de qual imagem de referência mostra cada personagem, lugar ou estilo.

## v1.1.0 - 2026-12-19

+ [Added] Ao arrastar nós na tela, eles se alinham aos nós próximos e aparecem guias. Segure Alt ao arrastar para desativar.
+ [Added] Com suas próprias chaves de API, Configurações → Preferências define o valor padrão de cada opção de geração, usado pelos novos nós da tela e pela página Criar.
+ [Changed] A tela mostra as imagens originais. Configurações → Preferências → Criar miniaturas das imagens (desativado por padrão) volta a criar miniaturas para as imagens adicionadas depois.
+ [Changed] Animações mais suaves, indicadores de carregamento, barras de rolagem mais finas e uma janela de atalhos de teclado mais clara.
+ [Fixed] Trocar de nó ou fechar o painel de prompt durante uma geração ou nova tentativa não a cancela mais.
+ [Fixed] Gerar de novo ou tentar de novo uma imagem não a envia mais como sua própria referência, e arquivos soltos sem tipo de arquivo são reconhecidos.
+ [Fixed] Com suas próprias chaves de API, endereços de canal que já terminam em uma versão (como `/api/v3` do Volcano Ark) funcionam, e o Seedance aceita imagens, vídeos e áudios da tela como referências.

## v1.0.0 - 2026-11-24

+ [Changed] O Fantasmai é baseado no Infinite Canvas 1.0.0: as versões web e local são produtos separados, organizados em Início, Criar, Tela, Recursos e Inspiração.
+ [Changed] A versão 1.0.0 não lê dados do Infinite Canvas v0.20.0 ou anteriores; a versão web usa um novo armazenamento do navegador, então o conteúdo antigo não é trazido.
+ [Added] Um sistema de plugins redesenhado, com instalação e atualização online.
+ [Added] Um agente reconstruído: converse para criar na página Criar e nas telas, e conecte agentes externos por MCP.
+ [Changed] O plugin do Codex é instalado direto do GitHub; não é mais preciso clonar o repositório.
