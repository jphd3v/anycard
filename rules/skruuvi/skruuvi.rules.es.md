## Resumen

Skruuvi es un juego de bazas con subasta para cuatro jugadores, que se juega con una baraja estándar de 52 cartas. Esta implementación sigue las reglas de:

- https://www.pagat.com/auctionwhist/skruuvi.html
- https://web.archive.org/web/20200716095115/https://www.klubi.fi/site/assets/files/1157/handbook_skruuvi.pdf

La partida normal consta de 24 manos con parejas rotativas. El juego admite los dos modos normales principales (Kitty y Kotka) y una serie Bolshevik opcional.

## Componentes y términos

- **Dealer (reparte)**: rota en el sentido de las agujas del reloj tras cada mano completada.
- **Kitty**: un paquete extra de 4 cartas en las manos con Kitty.
- **Kotka**: tipo de mano sin kitty.
- **Jugadores principales**: el apostante y su compañero actual.
- **Defensores**: los dos rivales del bando principal.
- **Misère de todos pasan**: rama especial cuando todos pasan en la primera ronda de subasta.
- **Doblo / Redoblo**: el multiplicador sube el valor del contrato a x2 / x3.

## Estructura de la partida

- **Jugadores**: 4 asientos (N, E, S, O).
- **Duración de la partida normal**: 24 manos.
- **Patrón de manos en cada bloque de 8**:
  - Manos 1-4: Kitty
  - Manos 5-8: Kotka
- **Rotación de parejas por series de 8 manos**:
  - Manos 1-8: N/S contra E/O
  - Manos 9-16: N/E contra S/O
  - Manos 17-24: N/O contra E/S

## Preparación y reparto

- **Baraja**: 52 cartas estándar, valores 2..10, J, Q, K, A.
- **Mano con Kitty**: 12 cartas a cada jugador + kitty de 4 cartas.
- **Mano Kotka**: 13 cartas a cada jugador, sin kitty.
- **Barajado determinista**: cada mano se baraja a partir de la semilla de la partida y el número de mano.

## Subasta y contrato (juego normal)

La subasta avanza en el sentido de las agujas del reloj desde quien reparte.

### Orden de las apuestas

- **Orden con Kitty**: misère < picas < tréboles < diamantes < corazones < grand.
- **Orden Kotka**: picas < tréboles < diamantes < corazones < misère < grand.
- Cada apuesta debe superar estrictamente a la anterior.
- En Kotka, la apuesta de apertura debe ser al menos de nivel 6.

### Resultados de la subasta

- Si las cuatro primeras declaraciones son paso, la partida entra en la rama de **Misère de todos pasan**.
- Si hay una apuesta más alta y después se producen 8 pasos seguidos, la subasta termina y el bando del apostante pasa a las fases de intercambio y ampliación.

### Subasta ampliada

Tras el intercambio de los jugadores principales:

- Solo actúan los dos jugadores principales.
- Termina tras 4 pasos seguidos.
- Nivel mínimo del contrato final:
  - Kitty: nivel 5 o más
  - Kotka: nivel 6 o más

### Ventanas de doblo

- Los defensores tienen oportunidad de doblar por orden.
- Si se dobla, los jugadores principales tienen oportunidad de redoblar por orden.
- El multiplicador es x1, x2 o x3.

## Fases de intercambio

### Rama Kitty

1. El apostante pasa 4 cartas a su compañero.
2. El compañero reparte una carta a cada uno de los otros tres jugadores.
3. Empieza la subasta ampliada.

### Rama Kotka

1. El apostante pasa 4 cartas a su compañero.
2. El compañero le devuelve 4 cartas al apostante.
3. Empieza la subasta ampliada.

### Intercambio de defensores (solo Kitty)

Si el nivel de la primera apuesta fue inferior a 6, los defensores intercambian una carta entre sí antes de la fase de doblo.

### Intercambio de todos pasan

En la rama de todos pasan, cada jugador hace un intercambio obligatorio de una carta con su compañero, en un orden fijo.

## Juego de las bazas

- Se juegan 13 bazas.
- Hay que seguir el palo si se puede.
- Ganador de la baza:
  - La triunfo más alta, si el contrato tiene palo de triunfo.
  - Si no, la carta más alta del palo de salida.
- El ganador de la baza sale en la siguiente.

## Puntuación

### Valores de los contratos

Para contratos de nivel 5/6/7:

- Triunfos/grand cumplido: 25 / 35 / 50
- Misère cumplida: 10 / 20 / 35
- Bazas de más: 2 en los niveles 5 y 6, ninguna en el 7
- Primera baza de menos:
  - Triunfos/grand: 5 / 10 / 15
  - Misère: 10 / 15 / 20
- Bazas de menos adicionales: 5 cada una

### Multiplicadores y penalizaciones

- Doblo = x2, redoblo = x3.
- Las penalizaciones por ases en misère y en todos pasan se aplican según el número de baza.
- Las penalizaciones por ases no se multiplican.

### Cuentas por bando y por partida

- Los cambios del juego normal se aplican a la asignación de parejas rotativas vigente.
- El ganador de la partida tras la mano 24 es quien tenga la puntuación total individual más alta.
- Un empate en la puntuación más alta es un empate.

## Rama de Misère de todos pasan

- En las manos con Kitty, las cartas del kitty se reparten una a cada jugador.
- Se hace la secuencia obligatoria de intercambio con el compañero.
- Se abre la ventana de doblo/redoblo de todos pasan.
- Después empieza el juego normal de bazas, con salida a la izquierda de quien reparte.

## Serie Bolshevik

Bolshevik se admite como una serie independiente opcional.

### Reglas de la serie

- Hasta 8 manos Bolshevik en una serie.
- Un jugador no debería declarar Bolshevik dos veces en la misma serie.
- La ronda de subasta incluye solo a los jugadores que aún no han declarado en la serie.

### Subasta Bolshevik

- Los jugadores elegibles actúan una vez, en sentido horario, empezando por quien reparte.
- Cada uno elige paso o bolshevik.
- Si queda un solo apostante, ese jugador es el declarante.
- Si apuestan varios, se resuelve por orden de apuesta:
  - bolshevik = mantiene la declaración
  - paso = se retira
- Si todos pasan en una mano no obligatoria, la mano se anula y rota quien reparte.
- **Regla de obligatoriedad**: cuando las manos restantes igualan a los jugadores que aún no han declarado, el último jugador elegible no puede pasar si nadie ha apostado.

### Desarrollo de la mano Bolshevik

- El declarante coge el kitty descubierto (4 cartas).
- El declarante da una carta a cada defensor.
- El declarante elige el contrato: 7 misère o palo/grand de nivel 7.
- Después vienen el doblo de los defensores y el redoblo del declarante.
- La salida es del rival a la derecha del declarante.

### Puntuación Bolshevik

- El declarante puntúa contra cada uno de los tres defensores por separado.
- Los defensores se reparten a partes iguales el valor opuesto.
- La serie conserva los totales en bruto; al cerrarse, los totales se dividen entre 3 antes de sumarse a los de la partida.

## Aplicación determinista de convenciones

Esta implementación aplica estrictamente reglas deterministas de señales e infracciones:

- Los paquetes de intercambio de 4 cartas (Kitty y Kotka) deben ser:
  - de un solo palo (4), o
  - una división de palos 3+1 (o 1+3) en el orden de envío,
    con los valores en orden descendente dentro de cada serie de un palo.
- La señal de palo del compañero se registra a partir de los intercambios de defensores y de todos pasan.
- En juego no Bolshevik, si el compañero de quien sale ha doblado y quien sale tiene una señal registrada, salir con otro palo supone una penalización determinista.
- Las infracciones se puntúan con penalizaciones fijas de puntos (`-5`) al asiento infractor.

## Estrategia

- En Kitty y Kotka, protege la información en los intercambios de 4 cartas con paquetes agrupados por palo y ordenados de mayor a menor.
- En la subasta, ten cuidado con las aperturas de Kotka: el mínimo de nivel 6 aumenta el riesgo muy rápido si tu mano es floja.
- En la subasta ampliada, coordínate con tu compañero según el fit y las cartas de control; no te pases pujando con manos justas y acabes con penalizaciones dobladas.
- En los contratos de misère, vigila los ases de cerca: las penalizaciones por ases crecen con el número de baza y pueden decidir la mano.
- En la rama de todos pasan, usa el intercambio obligatorio para preparar salidas seguras y evitar ganar bazas a la fuerza más adelante.
- Al decidir un doblo como defensor, fíjate en si el declarante probablemente se quedará al menos una baza corto, no solo en el número de cartas altas.
- En Bolshevik, guarda tu única declaración por serie y no te comprometas pronto salvo que la ventaja del kitty sea clara.
- A lo largo de las 24 manos, controla la varianza evitando contratos de multiplicador alto sin un camino claro de bazas, porque las parejas rotativas amplifican las oscilaciones.
