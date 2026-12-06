# Guía del Renderizador multiformato

Edita fragmentos web, texto con formato y gráficos vectoriales en el mismo lienzo.

## Añadir contenido

Tras activar el plugin, añade un nodo «Renderizador de contenido» desde el menú de creación del lienzo. Selecciónalo y haz clic en «Editar» en la barra de herramientas, elige HTML, Markdown o SVG arriba, escribe el contenido y haz clic en «Vista previa» para ver el resultado.

- **HTML**: muestra un fragmento web; usa la barra de herramientas del nodo para cambiar entre edición, vista previa e interacción.
- **Markdown**: escribe títulos, listas, código y enlaces y mira el resultado con formato.
- **SVG**: escribe o pega gráficos vectoriales y mira la vista previa.

## Generar con IA

Haz clic en el nodo para abrir un cuadro de prompt debajo. Escribe lo que quieres y pulsa Intro o haz clic en enviar: el modelo de texto predeterminado genera contenido en el formato actual y lo muestra de inmediato. Si el nodo ya tiene contenido, se modifica en lugar de reemplazarse; el texto de los nodos conectados se usa como referencia. Elige un modelo de texto en los ajustes de canales antes de generar.

## Usar texto de nodos anteriores

Conecta un nodo de texto a un nodo en formato HTML y usa {{input}} en el HTML para insertar ese texto; así es fácil poner el texto generado en una plantilla de presentación.

## Trabajar con el nodo

Escribe en el editor para cambiar el contenido; usa la zona alrededor del nodo y la barra de herramientas para moverlo o cambiar su tamaño. Activa «Interactuar» antes de usar controles dentro de una vista previa HTML.

Desactivar el plugin no borra el contenido del lienzo; vuelve a activarlo para seguir editando y previsualizando.
