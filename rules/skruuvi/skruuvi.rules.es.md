## Resumen

Skruuvi es un juego de bazas con subasta para cuatro jugadores, que se juega con una baraja estándar de 52 cartas. Esta implementación sigue las reglas de:

- https://www.pagat.com/auctionwhist/skruuvi.html
- https://web.archive.org/web/20200716095115/https://www.klubi.fi/site/assets/files/1157/handbook_skruuvi.pdf

La partida normal consta de 24 manos en tres series de 8, en las que cada jugador hace pareja una serie con cada uno de los demás, en los dos modos normales (Kitty y Kotka). No se juegan las series Bolshevik, que según el manual y Pagat solo se juegan si todos los jugadores lo acuerdan.

## Componentes y términos

- **Dealer (reparte)**: pasa a la izquierda tras cada mano completada.
- **Kitty**: un paquete extra de 4 cartas en las manos con Kitty.
- **Kotka**: tipo de mano sin kitty.
- **Jugadores principales**: el apostante y su compañero actual.
- **Defensores**: los dos rivales del bando principal.
- **Misère de todos pasan**: rama especial cuando todos pasan en la primera ronda de subasta.
- **Doblo / Redoblo**: el multiplicador sube el valor del contrato a x2 / x3.

## Estructura de la partida

- **Jugadores**: 4, llamados Norte, Este, Sur y Oeste por sus puestos en la primera serie. Los compañeros se sientan siempre uno frente al otro, así que el turno alterna entre los dos bandos.
- **Duración de la partida normal**: 24 manos.
- **Patrón de manos en cada bloque de 8**:
  - Manos 1-4: Kitty
  - Manos 5-8: Kotka
- **Cambio de puestos entre series**: tras las manos 8 y 16, Norte se queda en su puesto y los otros tres se mueven un puesto en el sentido de las agujas del reloj, saltando el de Norte, de modo que cada jugador hace pareja una serie con cada uno de los demás. La mesa muestra a cada uno en su nuevo puesto y anuncia el cambio. Cada jugador conserva su nombre, su mano y su puntuación.
  - Manos 1-8: N/S contra E/O (en sentido horario N, E, S, O)
  - Manos 9-16: N/E contra O/S (en sentido horario N, O, E, S)
  - Manos 17-24: N/O contra S/E (en sentido horario N, S, O, E)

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
- Un jugador principal puede pasar mientras la apuesta esté por debajo del mínimo, pero la subasta no puede terminar ahí: alguien debe subirla.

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

Si la primera apuesta de los jugadores principales en la subasta fue de nivel inferior a 6, los defensores intercambian una carta entre sí antes de la fase de doblo. Una apuesta baja de un defensor no cuenta.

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

- Los dos compañeros de un bando se anotan el resultado de la mano; cada jugador lleva su propio total a lo largo de las series.
- El ganador de la partida tras la mano 24 es quien tenga la puntuación total individual más alta.
- Un empate en la puntuación más alta es un empate.

## Rama de Misère de todos pasan

- En las manos con Kitty, las cartas del kitty se reparten una a cada jugador.
- Se hace la secuencia obligatoria de intercambio con el compañero.
- Se abre la ventana de doblo/redoblo de todos pasan.
- Después empieza el juego normal de bazas, con salida a la izquierda de quien reparte.

## Estrategia

- En Kitty y Kotka, protege la información en los intercambios de 4 cartas con paquetes agrupados por palo y ordenados de mayor a menor.
- En la subasta, ten cuidado con las aperturas de Kotka: el mínimo de nivel 6 aumenta el riesgo muy rápido si tu mano es floja.
- En la subasta ampliada, coordínate con tu compañero según el fit y las cartas de control; no te pases pujando con manos justas y acabes con penalizaciones dobladas.
- En los contratos de misère, vigila los ases de cerca: las penalizaciones por ases crecen con el número de baza y pueden decidir la mano.
- En la rama de todos pasan, usa el intercambio obligatorio para preparar salidas seguras y evitar ganar bazas a la fuerza más adelante.
- Al decidir un doblo como defensor, fíjate en si el declarante probablemente se quedará al menos una baza corto, no solo en el número de cartas altas.
- A lo largo de las 24 manos, controla la varianza evitando contratos de multiplicador alto sin un camino claro de bazas, porque cambiar de compañero en cada serie amplifica las oscilaciones.
