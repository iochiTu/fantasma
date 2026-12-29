# Notas de la versión de Fantasmai

## Unreleased

+ [Added] Fantasmai Cloud: inicia sesión con un código que llega a tu correo, y tus lienzos, chats, recursos e historial de generaciones se sincronizan automáticamente entre tus dispositivos.
+ [Added] Genera imágenes y videos con los modelos de Fantasmai usando créditos. Los botones de generar muestran cuánto costará cada generación, y detener una generación devuelve sus créditos.
+ [Added] Compra paquetes de créditos desde el menú de la cuenta.
+ [Added] Invita a tus amigos con tu código de referido; ambos reciben créditos cuando se unen.
+ [Added] La interfaz está disponible en inglés, español, japonés, portugués de Brasil y chino simplificado. Sigue el idioma del navegador hasta que elijas uno en Configuración → Preferencias o en el menú de idioma.
+ [Added] Una app móvil de Fantasmai para Android e iOS que usa la misma cuenta y los mismos créditos.
+ [Added] El sitio web muestra qué hace Fantasmai antes de iniciar sesión, cómo funciona con ChatGPT y Claude, y un cuadro para tu primera idea, que se abre como un video nuevo cuando inicias sesión.
+ [Added] Conecta Gemini, Grok y Muse a Fantasmai, además de Claude, ChatGPT, Codex y Cursor. El menú de la cuenta → Agentes y API tiene los pasos de cada uno, y la app móvil copia la dirección y abre la página correcta.
+ [Changed] El asistente del lienzo y el agente de Crear responden en tu idioma.
+ [Changed] La biblioteca de prompts muestra los prompts en tu idioma, con títulos y etiquetas traducidos.
+ [Changed] Los plugins vienen de la fuente de plugins de Fantasmai y muestran sus nombres, guías y ajustes en tu idioma.
+ [Changed] Con Fantasmai Cloud, la generación usa solo modelos de Fantasmai: tus propios canales, claves de API e instalaciones de plugins quedan desactivados.
+ [Changed] En las historias y los videos completos, las imágenes de una escena ahora se parecen más entre sí: primero se crea la primera y las demás siguen su lugar, su luz y su aspecto. Además, el modelo de imagen sabe qué imagen de referencia muestra a cada personaje, lugar o estilo.

## v1.1.0 - 2026-12-19

+ [Added] Al arrastrar nodos en el lienzo, se alinean con los nodos cercanos y aparecen guías. Mantén Alt al arrastrar para desactivarlo.
+ [Added] Con tus propias claves de API, Configuración → Preferencias define el valor predeterminado de cada opción de generación, que usan los nodos nuevos del lienzo y la página Crear.
+ [Changed] El lienzo muestra las imágenes originales. Configuración → Preferencias → Crear miniaturas de imágenes (desactivado por defecto) vuelve a crear miniaturas para las imágenes que agregues después.
+ [Changed] Animaciones más fluidas, marcadores de carga, barras de desplazamiento más finas y un cuadro de atajos de teclado más claro.
+ [Fixed] Cambiar de nodo o cerrar el panel de prompt mientras se genera o reintenta ya no lo cancela.
+ [Fixed] Regenerar o reintentar una imagen ya no la envía como su propia referencia, y se reconocen los archivos soltados sin tipo de archivo.
+ [Fixed] Con tus propias claves de API, funcionan las direcciones de canal que ya terminan en una versión (como `/api/v3` de Volcano Ark), y Seedance acepta imágenes, videos y audio del lienzo como referencias.

## v1.0.0 - 2026-11-24

+ [Changed] Fantasmai está basado en Infinite Canvas 1.0.0: la versión web y la local son productos separados, organizados en Inicio, Crear, Lienzo, Recursos e Inspiración.
+ [Changed] La versión 1.0.0 no lee datos de Infinite Canvas v0.20.0 o anteriores; la versión web usa un almacenamiento del navegador nuevo, así que el contenido antiguo no se traslada.
+ [Added] Un sistema de plugins rediseñado, con instalación y actualización en línea.
+ [Added] Un agente reconstruido: chatea para crear en la página Crear y en los lienzos, y conecta agentes externos mediante MCP.
+ [Changed] El plugin de Codex se instala directamente desde GitHub; ya no hace falta clonar el repositorio.
