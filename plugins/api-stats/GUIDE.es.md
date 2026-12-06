# Guía de Llamadas a modelos

Consulta cuántas veces se llama a los modelos, la tasa de éxito, los tiempos y el uso de tokens que devuelven. Abre una llamada para ver sus parámetros, la solicitud real y la respuesta, y así averiguar por qué falló una generación o qué parámetros estaban mal.

## Primeros pasos

1. Activa «Llamadas a modelos» en la lista de plugins.
2. Abre la pestaña «Llamadas a modelos» en «Configuración → Plugins → Llamadas a modelos». Si quieres un acceso en la barra lateral, activa «Mostrar las llamadas a modelos en la barra lateral» en «Ajustes de estadísticas» (desactivado de forma predeterminada).
3. Genera contenido o chatea con un modelo; las llamadas nuevas aparecen en las estadísticas automáticamente.

Las llamadas hechas antes de activar el plugin no se registran. Al desactivarlo se deja de registrar y los registros existentes se conservan.

## Ajustes

Cámbialos en la pestaña de ajustes de «Configuración → Plugins → Llamadas a modelos» y haz clic en «Guardar ajustes».

- **Mostrar las llamadas a modelos en la barra lateral**: desactivado de forma predeterminada. Al activarlo aparece un acceso «Llamadas a modelos» en la barra lateral.
- **Periodo predeterminado**: hoy, los últimos 7 días, los últimos 30 días o todo; se usa la próxima vez que abras las estadísticas. El valor predeterminado son los últimos 30 días.
- **Registrar llamadas nuevas**: desactívalo para pausar el registro sin borrar lo existente; las llamadas en curso registran igualmente su resultado final. Vuelve a activarlo para seguir registrando.
- **Registrar solicitudes y respuestas**: activado de forma predeterminada. Guarda los prompts, el texto de los mensajes, los nombres de herramientas y un resumen del texto devuelto, además de la solicitud real enviada al servicio del modelo en las llamadas de imagen, audio y video, para facilitar la depuración. Si lo desactivas, las llamadas nuevas solo guardan el modelo, el tipo, la duración y los tokens.

Los ajustes pertenecen a este plugin y se guardan en el navegador actual o en el espacio de trabajo local; se conservan al actualizar, recargar o desactivar el plugin.

## Filtrar y consultar

Filtra por periodo, tipo de llamada, canal, modelo y resultado. Cambia a «Por día» para ver la evolución diaria y haz clic en una fecha para ver las llamadas de ese día; «Por modelo» compara el número de llamadas y los tiempos entre modelos.

En «Llamadas», haz clic en «Ver» para consultar los parámetros de la llamada (prompt, mensajes, nombre de herramienta, número de recursos, ajustes), la solicitud real y un resumen de la respuesta (texto, estado de la tarea, código de error). La solicitud real es la dirección, los encabezados y el cuerpo que el script de llamada envió finalmente al servicio del modelo, junto con el estado y el contenido que devolvió el servicio. Solo se registra en las llamadas de imagen, audio y video, no en las de texto y chat. Las llamadas fallidas muestran un mensaje y un código de error: la explicación del propio servicio si la devolvió o, si no, un mensaje fijo de la app; nunca se muestran direcciones ni claves.

«Exportar llamadas filtradas» descarga todas las llamadas que coinciden, sin importar la página actual. «Borrar llamadas» pide confirmación y solo elimina los registros de llamadas, no los ajustes del plugin.

## Cómo interpretar las cifras

- **Tasa de éxito**: llamadas correctas divididas entre la suma de correctas y fallidas. No cuenta las canceladas, las que están en curso ni las de «Resultado sin confirmar».
- **Duración media**: solo cuenta las llamadas correctas y fallidas. P95 significa que al menos el 95 % de esas llamadas no tardó más que ese valor.
- **Uso de tokens**: solo suma el uso que el modelo devolvió realmente; «—» indica que no devolvió ninguno. No se estiman costos.
- **Llamadas de video**: cada generación de video ocupa una fila. Aparece «En curso» tras enviarse y pasa a correcta o fallida al llegar el resultado final; la duración va del envío al resultado. La solicitud real incluye el envío y la última consulta de estado. Las consultas intermedias de «sigue generando» no se registran por separado.
- **Llamadas de chat**: una conversación puede llamar al modelo varias veces; cada llamada se cuenta y los resúmenes de conversación aparecen por separado.

Las estadísticas no incluyen las llamadas que hacen los agentes externos por su cuenta ni registran cada solicitud repetida dentro de una generación. Las llamadas sin resultado al actualizar la página o desactivar el plugin aparecen como «Resultado sin confirmar» y no se reintentan automáticamente.

## Dónde se guardan los datos

La versión web guarda los registros en el navegador actual; el espacio de trabajo local, en el espacio de trabajo actual. Con «Registrar solicitudes y respuestas» activado se guardan los prompts, el texto de los mensajes y los resúmenes de respuesta (hasta 8000 caracteres cada uno y los 12 mensajes más recientes). Las llamadas de imagen, audio y video también guardan la solicitud real, incluida la dirección del servicio y los encabezados, con las claves ocultas; de las imágenes y otros archivos solo se registran el tipo y el tamaño. Al desactivar este ajuste, los registros nuevos dejan de incluir contenido; los existentes se conservan.

Los registros nunca se suben ni se borran automáticamente.
