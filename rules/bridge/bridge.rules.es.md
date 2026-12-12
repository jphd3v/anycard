## Resumen

**Bridge rubber** completo para cuatro jugadores en parejas fijas (Norte+Sur contra Este+Oeste), basado en las [reglas oficiales de Pagat.com](https://www.pagat.com/auctionwhist/bridge.html#rubber). Esta versión sigue el formato tradicional de rubber: el rubber termina cuando una pareja ha ganado dos juegos, y entonces gana la pareja con más puntos en total.

## Preparación

- **Baraja**: baraja estándar de 52 cartas.
- **Orden**: el as es la carta más alta (A K Q J 10 9 8 7 6 5 4 3 2).
- **Jugadores**: 4 jugadores en parejas fijas: **Norte y Sur contra Este y Oeste**.
- **Reparto**: se reparten 13 cartas a cada jugador.
- **Vulnerabilidad**: una pareja pasa a ser «vulnerable» tras ganar su primer juego, lo que aumenta tanto sus bonificaciones como sus penalizaciones.

## Estructura del turno

La partida pasa por tres fases:

### Fase 1: Subasta

Los jugadores hacen sus declaraciones por turno, empezando por quien reparte:

- **Apuestas**: de 1♣️ a 7NT. Cada apuesta debe superar a la anterior (nivel más alto, o el mismo nivel con un palo más alto: ♣️ < ♦️ < ♥️ < ♠️ < NT).
- **Paso**: pierdes el turno. La subasta termina tras tres pasos seguidos (o cuatro si nadie apuesta).
- **Doblo**: se puede usar sobre la apuesta de un rival para subir lo que está en juego.
- **Redoblo**: se puede usar sobre el doblo de un rival para subirlo todavía más.

### Fase 2: Juego de las bazas

- **Salida**: sale el jugador a la izquierda del declarante.
- **Muerto**: el compañero del declarante (el muerto) pone sus cartas boca arriba. El declarante juega las dos manos.
- **Seguir el palo**: hay que seguir el palo de salida si se puede. Gana la triunfo más alta; si no hay triunfos, gana la carta más alta del palo de salida.

### Fase 3: Puntuación

Los puntos se anotan en dos categorías:

- **Bajo la línea**: puntos por las bazas apostadas y cumplidas. La primera pareja que llega a **100 puntos** gana un juego. Entonces se traza una nueva línea: las dos parejas empiezan el siguiente juego desde cero, pero los puntos ya anotados bajo la línea siguen contando en los totales.
- **Sobre la línea**: bonificaciones por bazas de más, eslemes, honores y rubber completado, y penalizaciones por contratos caídos (bazas de menos).
- **Fin del rubber**: cuando una pareja ha ganado dos juegos, anota la bonificación de rubber. Después cada pareja suma todo lo que tiene sobre y bajo la línea, y gana la pareja con el total más alto, aunque no sea la que ganó dos juegos. Si los totales son iguales, hay empate.

## Detalles de la puntuación

| Palo                                   | Puntos por baza (a partir de la 7.ª) |
| :------------------------------------- | :----------------------------------- |
| **Tréboles** (♣️) / **Diamantes** (♦️) | 20 puntos                            |
| **Corazones** (♥️) / **Picas** (♠️)    | 30 puntos                            |
| **Sin triunfo** (NT)                   | 40 la primera, 30 las demás          |

### Bonificaciones y penalizaciones

- **Bonificación de rubber**: 700 puntos por ganar 2-0; 500 puntos por ganar 2-1.
- **Eslemes**: 500 por small slam (12 bazas), 1000 por grand slam (13 bazas). Más si hay vulnerabilidad.
- **Doblo/Redoblo**: multiplica el valor de las bazas y aumenta mucho las bonificaciones por bazas de más y las penalizaciones por bazas de menos.
- **Honores**: en un contrato con triunfo, el jugador que tiene los cinco triunfos más altos (A K Q J 10) anota 150 para su pareja; cuatro de los cinco en una misma mano anotan 100. Sin triunfo, el jugador que tiene los cuatro ases anota 150. Los honores cuentan para la pareja que los tiene, sea el declarante, el muerto o un defensor, según las manos repartidas, y se anotan después del juego, se cumpla o no el contrato.

### Notas de la implementación

- **Sesión única**: esta versión lleva el rubber completo hasta que una pareja gana dos juegos.

## Estrategia

- **Subasta**: intenta llegar a «juego» (3NT, 4♥️, 4♠️ o 5♣️/5♦️) para anotar 100 puntos bajo la línea en una sola mano.
- **Defensa**: con vulnerabilidad, ten cuidado de no pasarte pujando: las penalizaciones por caerse son mucho mayores.
- **Declarante**: aprovecha los puntos fuertes del muerto para sacarles a los rivales sus cartas altas con la impasse.

## Estrategia de subasta y consejos para la IA

### Puntos de honor (HCP)

Usa la escala habitual para valorar tu mano:

- **As**: 4 puntos
- **Rey**: 3 puntos
- **Dama**: 2 puntos
- **Jota**: 1 punto
- **Total**: 40 puntos en la baraja.

### Abrir la subasta

- **Paso**: con menos de 12 HCP, lo normal es pasar, salvo que tengas un palo muy largo (6 o más cartas).
- **Abrir a nivel 1**: abre con 12–21 HCP. Elige de preferencia tu palo más largo (5 o más cartas).
- **Apertura de 1NT**: para manos equilibradas (sin vacíos ni singletons) con **15–17 HCP**.

### Llegar a juego y a eslem

Colabora con tu compañero para llegar al nivel adecuado según vuestros **HCP combinados**:

- **Juego (3NT, 4♥️, 4♠️)**: hacen falta unos **25–26 HCP combinados**.
- **Juego (5♣️, 5♦️)**: hacen falta unos **28–29 HCP combinados**.
- **Small slam (nivel 6)**: al menos **33 HCP combinados**. No apuestes nivel 6 si tu compañero y tú no tenéis casi todos los honores altos.
- **Grand slam (nivel 7)**: al menos **37 HCP combinados**. Es decir, casi todos los ases y reyes de la baraja. **Apostar 7NT es rarísimo** y solo conviene si estás seguro de ganar las 13 bazas.

### Estrategia de respuesta

- **Apoyar al compañero**: si tu compañero apuesta un palo y tú tienes 3 o más cartas en él, «súbelo» al nivel que corresponda según tus puntos.
- **Palo nuevo**: apostar un palo nuevo indica 6 o más HCP y es «forzante» (el compañero no debe pasar).
- **Respuesta sin triunfo**: indica mano equilibrada y un rango de puntos concreto (6–9 para 1NT, 10–12 para 2NT).

### Notas para la IA y la implementación

- **Vulnerabilidad**: las penalizaciones por caerse son mucho mayores con vulnerabilidad. Si no tienes puntos para una apuesta alta, **pasa** en lugar de arriesgar una gran penalización.
- **Intervención**: apuesta sobre un rival solo si tienes un palo fuerte (5 o más cartas) y 10 o más HCP.
- **Tres pasos**: si la subasta empieza con tres pasos, la mano queda «pasada» y termina sin puntos. Evita pasar con 12 o más HCP para que tu pareja tenga opción de jugar.
