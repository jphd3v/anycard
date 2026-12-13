## Panoramica

Casino alla finlandese (**Kasino**) per 2 giocatori con un mazzo standard da 52 carte, basato sulle [regole di Pagat.com](https://www.pagat.com/fishing/nordic_casino.html#finland). I giocatori prendono dalla tavola le carte dello stesso valore della carta giocata o la cui somma è uguale al suo valore. Svuotare la tavola dà un punto extra (**mökki**, la scopa). Vince chi arriva per primo a 16 punti.

## Preparazione

- **Mazzo**: mazzo standard da 52 carte.
- **Giocatori**: 2 giocatori.
- **Distribuzione**: ogni giocatore riceve 4 carte e, nella prima distribuzione della mano, 4 carte scoperte vanno in tavola.
- **Nuove distribuzioni**: quando le mani sono vuote, ogni giocatore riceve altre 4 carte (senza nuove carte in tavola), finché il mazzo non finisce.

## Valori di presa

Le carte hanno un valore diverso a seconda che siano in tavola o giocate dalla mano:

| Carta                    | Valore in tavola | Valore dalla mano |
| :----------------------- | :--------------- | :---------------- |
| **Asso**                 | 1                | **14**            |
| **10♦️ (Grande Kasino)** | 10               | **16**            |
| **2♠️ (Piccolo Kasino)** | 2                | **15**            |
| **Re**                   | 13               | 13                |
| **Donna**                | 12               | 12                |
| **Fante**                | 11               | 11                |
| **10 - 3**               | Valore numerico  | Valore numerico   |

_Nota: poiché un asso dalla mano vale 14 e in tavola vale 1, non si può prendere un asso singolo con un altro asso._

## Svolgimento del turno

Ogni turno consiste nel giocare esattamente una carta dalla mano.

### 1. Gioco della carta

Il giocatore gioca una carta dalla mano. Può scegliere se **Prendere** o **Lasciare**: giocare la carta sulla zona di **Presa** accanto alla tavola per prendere carte, oppure in tavola per lasciarla lì.

### 2. Presa (facoltativa)

Una carta giocata può prendere dalla tavola un numero qualsiasi di carte o di gruppi di carte che corrispondano al suo **valore dalla mano**.

- **Stesso valore**: si prende una carta con lo stesso valore in tavola (ad esempio un re prende un re).
- **Somma**: si prende un gruppo di carte la cui somma è il valore dalla mano (ad esempio un 10 prende un 7 e un 3).
- **Prese multiple**: in un solo turno si possono prendere più carte e più gruppi, se ognuno corrisponde da solo, per valore o per somma, al valore della carta giocata.

**Scegliere la presa**: se la carta può prendere più di un gruppo, scegli le carte in tavola che prende spostandole su **Presa**, poi premi **Prendi**. Puoi lasciare gruppi in tavola. Quando nessun'altra carta in tavola può aggiungersi a quelle scelte, la presa avviene subito; se la carta può prendere un solo gruppo, lo prende direttamente. I bot scelgono la presa con il **maggior numero di carte** e, a parità, quella con più carte che valgono punti (assi, Kasino e picche).

_La presa non è obbligatoria: puoi lasciare la carta in tavola anche se potresti prendere._

### 3. Carta lasciata

Se non prendi nulla, la carta giocata resta scoperta in tavola e diventa disponibile per le prese future.

## Punteggio

I punti si assegnano sia subito sia a fine mano. Vince il primo giocatore che arriva a **16 punti**.

### Punti immediati

Questi punti si assegnano nel momento in cui la carta viene presa:

- **Ogni asso**: 1 punto.
- **10♦️ (Grande Kasino)**: 2 punti.
- **2♠️ (Piccolo Kasino)**: 1 punto.
- **Mökki (scopa)**: 1 punto per aver svuotato tutta la tavola.
  - _I mökki si annullano_: ogni mökki ne annulla uno dell'avversario nella stessa mano, quindi conta solo la differenza. Con 2 mökki contro 1, chi ne ha 2 prende 1 punto.
  - _Limitazioni_: non si assegnano punti di mökki durante l'ultima distribuzione della mano, né quando uno dei giocatori ha 10 punti o più, contando anche quelli già presi in questa mano.

### Punti di fine mano

Si contano dopo che tutte le carte sono state giocate:

- **Più carte**: 1 punto (0 in caso di parità).
- **Più picche**: 2 punti (0 in caso di parità).

### Ultima presa

Non c'è nessun punto extra per l'ultima presa. Però le carte rimaste in tavola dopo l'ultimo turno vanno al giocatore che ha fatto l'ultima presa della mano.

## Vittoria

La partita finisce subito quando un giocatore raggiunge 16 punti. Se entrambi arrivano a 16 nello stesso turno, vince chi ha il punteggio più alto. Se i punteggi sono pari, vince chi ha più punti da assi e Kasino in questa mano, poi chi ha più picche, poi chi ha più carte. Solo se anche questi sono pari si gioca un'altra mano.

## Strategia

- **Il Grande e il Piccolo Kasino**: il 10♦️ (16) e il 2♠️ (15) sono le tue armi migliori. Visto che dalla mano valgono tanto, spesso prendono più gruppi di carte in una volta (ad esempio un 10♦️ può prendere 8+8, oppure 9+7, oppure 10+6).
- **La flessibilità dell'asso**: dalla mano l'asso vale 14, ma in tavola vale solo 1. Non puoi prendere un asso con un asso, quindi cerca di usare il tuo asso per prendere altre combinazioni (come un 9 e un 5) e tenere i tuoi assi lontani dall'avversario.
- **Gestire il mökki**: dato che i mökki si annullano, se l'avversario ha già svuotato la tavola conviene puntare a un mökki tuo per "cancellare" il suo punto bonus.
- **La soglia dei 10 punti**: una volta arrivato a 10 punti non puoi più guadagnare punti dai mökki. A quel punto concentrati sugli assi, sui Kasino e sulla maggioranza di picche e di carte.
- **Il conto finale**: nell'ultima distribuzione cerca di fare l'ultima presa. Anche se è un piccolo abbinamento, ti fa raccogliere tutte le carte rimaste in tavola, e spesso decide i punti per "più carte" o "più picche".
