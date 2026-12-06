# Guia do Renderizador multiformato

Edite trechos de páginas web, texto formatado e gráficos vetoriais na mesma tela.

## Adicionar conteúdo

Depois de ativar o plugin, adicione um nó "Renderizador de conteúdo" pelo menu de criação da tela. Selecione-o e clique em "Editar" na barra de ferramentas, escolha HTML, Markdown ou SVG no topo, digite o conteúdo e clique em "Prévia" para ver o resultado.

- **HTML**: mostra um trecho de página web; use a barra de ferramentas do nó para alternar entre edição, prévia e interação.
- **Markdown**: escreva títulos, listas, código e links e veja o resultado formatado.
- **SVG**: escreva ou cole gráficos vetoriais e veja a prévia.

## Gerar com IA

Clique no nó para abrir uma caixa de prompt abaixo dele. Escreva o que deseja e pressione Enter ou clique em enviar: o modelo de texto padrão gera conteúdo no formato atual e o mostra na hora. Se o nó já tiver conteúdo, ele é revisado; o texto dos nós conectados serve de referência. Escolha um modelo de texto nas configurações de canais antes de gerar.

## Usar texto de nós anteriores

Ligue um nó de texto a um nó no formato HTML e use {{input}} no HTML para inserir esse texto; assim fica fácil colocar o texto gerado em um modelo de apresentação.

## Trabalhar com o nó

Digite no editor para mudar o conteúdo; use a área ao redor do nó e a barra de ferramentas para movê-lo ou redimensioná-lo. Ative "Interagir" antes de usar controles dentro de uma prévia HTML.

Desativar o plugin não apaga o conteúdo da tela; ative-o de novo para continuar editando e visualizando.
