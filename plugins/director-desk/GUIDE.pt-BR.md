# Mesa de direção 3D

Ative a Mesa de direção 3D em "Configurações → Plugins". Escolha "Mesa de direção 3D" em "Nós e ferramentas de extensão" na barra inferior da tela e clique em "Abrir a mesa de direção" no novo nó.

1. Escolha um personagem, um objeto ou uma câmera em "Objetos da cena", à esquerda, e ajuste suas propriedades à direita. A janela central alterna entre a visão do diretor e a visão da câmera. Em telas estreitas, use "Cena" e "Propriedades" para abrir os painéis laterais.
2. Selecione uma câmera ou um personagem e clique em "Desenhar trajetória" em "Trajetória", à direita. Pressione e arraste a partir do ponto inicial na janela de visualização e solte para salvar. A vista de cima é boa para movimentos no chão; as vistas frontal e lateral permitem desenhar subidas e descidas. Na prévia ou na gravação, os personagens giram ao longo da trajetória, alternam os passos e param no final. "Tempo de percurso" usa por padrão o tempo que você levou para desenhar; aumente para ir mais devagar e diminua para ir mais rápido. Pressione Esc enquanto redesenha para cancelar e manter a trajetória original.
3. Clique em "Foto" na parte de baixo da janela de visualização ou fotografe a partir de uma câmera escolhida. A imagem é adicionada à tela e ligada ao nó da Mesa de direção. "Mais ferramentas" tira vistas em quatro ou doze direções.
4. Clique em "Gravar" para reproduzir todas as trajetórias juntas a partir do segundo zero e depois em "Parar a gravação". Sem trajetórias, você também pode mover a visão ou mudar a cena manualmente. Um vídeo sem som do enquadramento atual é adicionado à tela como nó de vídeo. Fechar a Mesa de direção durante a gravação também encerra a gravação e salva o vídeo.
5. Ligue uma imagem ao nó da Mesa de direção e clique em "Usar imagem conectada" em "Fundo panorâmico", nas propriedades da cena, para usá-la como fundo.
6. Fechar no canto superior direito (ou pressionar Esc) salva a cena e volta para a tela; abra o mesmo nó de novo para continuar editando. Cada nó de Mesa de direção guarda sua própria cena.

Em "Layout de câmeras", no topo, escolha "Órbita ao redor do alvo", informe o objeto alvo, a distância, a altura em relação ao alvo e o número de tomadas, e clique em "Adicionar tomadas" depois de gerar o layout. A distância precisa ser maior que zero e o número de tomadas um inteiro positivo; a altura pode ser negativa. As tomadas existentes são mantidas, e um lote inteiro de novas tomadas pode ser desfeito de uma vez. Fechar o painel de layout ou sair da cena descarta resultados que você não aplicou.

As ferramentas da Mesa de direção para o chat integrado e os agentes externos (ler os alvos das câmeras, adicionar tomadas em órbita) precisam que a Mesa de direção esteja aberta; caso contrário, pedem que você a abra.

O editor é adaptado do [3D Director Desk](https://github.com/jiguang132/storyai-3d-director-desk) e usa personagens procedurais. Veja o LICENSE no pacote para a licença do código-fonte.
