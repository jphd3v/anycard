## Resumen

Gin Rummy para dos jugadores con una baraja estándar de 52 cartas, basado en las [reglas de Pagat.com](https://www.pagat.com/rummy/ginrummy.html). Los jugadores roban y descartan para formar combinaciones y reducir las cartas sueltas (las que no forman parte de ninguna combinación). Una partida completa se juega a 100 puntos en varias manos.

## Preparación

- **Baraja**: Baraja estándar de 52 cartas (A, 2, 3, 4, 5, 6, 7, 8, 9, 10, J, Q, K en tréboles ♣️, diamantes ♦️, corazones ♥️ y picas ♠️).
- **Orden**: En las escaleras, el as es solo bajo (A-2-3). El orden es: A 2 3 4 5 6 7 8 9 10 J Q K.
- **Reparto**: 10 cartas para cada jugador. Se da la vuelta a una carta (la "carta visible") para empezar el descarte.
- **Primer reparto**: El primer repartidor se elige al azar, como si cada jugador sacara una carta y repartiera quien saca la más baja. Después, reparte el ganador de cada mano.
- **Montones comunes**: el montón de descarte (`discard`, boca arriba) y el mazo (`deck`, boca abajo).

## Desarrollo del turno

### El inicio de la mano

El primer turno sigue un orden especial con la carta visible:

1. El **jugador que no reparte** tiene la primera opción de quedarse la carta visible. Si la toma, debe descartar para terminar su turno.
2. Si el que no reparte pasa, el **repartidor** puede tomarla.
3. Si los dos pasan, el que **no reparte** roba la carta de arriba del mazo y la partida sigue con normalidad.

### Turnos normales

Cada turno tiene dos fases:

**Fase 1: Robar**
Debes empezar tu turno robando una carta:

- **Robar del mazo**: toma la carta de arriba del mazo boca abajo.
- **Tomar el descarte**: toma la carta de arriba del descarte (salvo en el primerísimo turno, si acabas de pasar como repartidor).
  _Nota: si robas del descarte, no puedes descartar esa misma carta en el mismo turno._

**Fase 2: Combinar y descartar**
Después de robar, puedes ordenar tus combinaciones pasando cartas de tu mano a tus montones de combinaciones. Cuando estés listo, descarta una carta para terminar tu turno. Si has bajado combinaciones, el descarte intenta cerrar la mano:

- **Descarte (sin combinaciones)**: termina tu turno con normalidad poniendo una carta en el descarte.
- **Cierre (con combinaciones bajadas)**: si tus puntos sueltos son 10 o menos (tras descartar), la mano termina con un cierre.
- **Gin (con combinaciones bajadas)**: si tienes 0 puntos sueltos (tras descartar), la mano termina con gin.

Si tus combinaciones no son válidas o tienes demasiados puntos sueltos, el descarte se rechaza y debes ajustar tus combinaciones antes de volver a intentarlo.

**Visibilidad de las combinaciones**: Los montones de combinaciones están siempre boca arriba para los dos jugadores. Puedes reordenar tus combinaciones libremente durante tu turno, incluso devolviendo cartas a tu mano. Solo puedes empezar a bajar combinaciones cuando tu mano ya puede cerrar.

## Cierre, gin y añadir cartas

### Gin (mano perfecta)

- **Requisito**: exactamente 0 puntos sueltos.
- **Puntuación**: quien cierra gana una bonificación de 20 puntos más el total de puntos sueltos del rival.
- **Añadir**: el rival no puede añadir cartas contra un gin.

### Cierre (buena mano)

- **Requisito**: 10 o menos puntos sueltos.
- **Añadir**: el rival puede añadir sus cartas sueltas a las combinaciones de quien cerró (por ejemplo, un cuarto rey a un trío de reyes). Se hace a mano: pasa cartas de tu mano a los montones de combinaciones de quien cerró, y también puedes bajar tus propias combinaciones. Pulsa **Terminar** cuando hayas acabado de añadir (puedes terminar antes si se te pasa algo).
- **Puntuación**:
  - Si los puntos sueltos de quien cierra son menos que los del rival (tras añadir cartas), gana la diferencia.
  - **Contracierre**: si el rival tiene los mismos puntos sueltos o menos que quien cerró, el rival gana la diferencia más una bonificación de 10 puntos.

### Cálculo de los puntos sueltos

- **Valor de las cartas**: As = 1, 2-10 = su número, J/Q/K = 10.
- **Combinaciones**:
  - **Tríos y póquer**: 3 o 4 cartas del mismo número.
  - **Escaleras**: 3 o más cartas consecutivas del mismo palo (el as es bajo).

### Mano bloqueada

Quien roba la antepenúltima carta del mazo no puede cerrar: descarta, y con solo 2 cartas en el mazo y sin que nadie haya cerrado, la mano se anula y no se da ningún punto. Vuelve a repartir el mismo repartidor.

## Puntuación de la partida

La partida termina cuando un jugador llega a **100 puntos**.

### Bonificaciones

- **Bonificación de partida**: 100 puntos por ganar la partida.
- **Bonificación por mano**: 20 puntos por cada mano ganada durante la partida. Estas bonificaciones no cuentan para los 100 puntos.
- **Blanca**: si el perdedor no anotó ningún punto en la partida, la bonificación de partida es de 200 puntos en lugar de 100. Las bonificaciones por mano no se duplican.

## Estrategia

- **Cerrar pronto**: cerrar pronto puede pillar al rival con muchos puntos sueltos.
- **Esperar al gin**: si tus puntos sueltos son muy pocos, quizá merezca la pena esperar al gin para que no te hagan un contracierre.
- **Seguir el descarte**: fíjate en lo que el rival toma del descarte para no darle las cartas que necesita.
