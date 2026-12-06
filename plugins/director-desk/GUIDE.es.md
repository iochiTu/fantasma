# Mesa de dirección 3D

Activa la Mesa de dirección 3D en «Configuración → Plugins». Elige «Mesa de dirección 3D» en «Nodos y herramientas de extensión» de la barra inferior del lienzo y haz clic en «Abrir la mesa de dirección» en el nodo nuevo.

1. Elige un personaje, un objeto o una cámara en «Objetos de la escena», a la izquierda, y ajusta sus propiedades a la derecha. El visor central cambia entre la vista de director y la vista de cámara. En pantallas estrechas, usa «Escena» y «Propiedades» para abrir los paneles laterales.
2. Selecciona una cámara o un personaje y haz clic en «Dibujar trayectoria» en «Trayectoria», a la derecha. Mantén pulsado y arrastra desde el punto de partida en el visor y suelta para guardar. La vista superior sirve para el movimiento por el suelo; las vistas frontal y lateral permiten dibujar subidas y bajadas. Durante la vista previa o la grabación, los personajes giran siguiendo la trayectoria, alternan los pasos y se detienen al final. «Tiempo de recorrido» toma de forma predeterminada lo que tardaste en dibujar; alárgalo para ir más despacio y acórtalo para ir más rápido. Pulsa Esc mientras vuelves a dibujar para cancelar y conservar la trayectoria original.
3. Haz clic en «Foto» en la parte inferior del visor o toma la foto desde una cámara concreta. La imagen se añade al lienzo y se conecta al nodo de la Mesa de dirección. «Más herramientas» permite tomar vistas en cuatro o doce direcciones.
4. Haz clic en «Grabar» para reproducir todas las trayectorias a la vez desde el segundo cero y después en «Detener la grabación». Sin trayectorias también puedes mover la vista o cambiar la escena a mano. Un video sin sonido del encuadre actual se añade al lienzo como nodo de video. Si cierras la Mesa de dirección mientras grabas, la grabación termina y el video se guarda.
5. Conecta una imagen al nodo de la Mesa de dirección y haz clic en «Usar imagen conectada» en «Fondo panorámico», dentro de las propiedades de la escena, para usarla como fondo.
6. Al cerrar arriba a la derecha (o pulsar Esc) la escena se guarda y vuelves al lienzo; abre de nuevo el mismo nodo para seguir editando. Cada nodo de Mesa de dirección guarda su propia escena.

En «Disposición de cámaras», arriba, elige «Órbita alrededor del objetivo», indica el objeto objetivo, la distancia, la altura relativa al objetivo y el número de tomas, y haz clic en «Añadir tomas» después de generar la disposición. La distancia debe ser mayor que cero y el número de tomas un entero positivo; la altura puede ser negativa. Las tomas existentes se conservan y todo un lote de tomas nuevas se puede deshacer de una vez. Cerrar el panel de disposición o salir de la escena descarta los resultados que no hayas aplicado.

Las herramientas de la Mesa de dirección para el chat integrado y los agentes externos (leer los objetivos de cámara, añadir tomas en órbita) necesitan que la Mesa de dirección esté abierta; si no lo está, piden que la abras.

El editor está adaptado de [3D Director Desk](https://github.com/jiguang132/storyai-3d-director-desk) y usa personajes procedurales. Consulta LICENSE en el paquete para la licencia del código fuente.
