## Panoramica

Gin Rummy per due giocatori con un mazzo standard da 52 carte, basato sulle [regole di Pagat.com](https://www.pagat.com/rummy/ginrummy.html). I giocatori pescano e scartano per formare combinazioni, cercando di avere meno punti morti possibile (le carte che non fanno parte di nessuna combinazione). Una partita completa si gioca a 100 punti in più mani.

## Preparazione

- **Mazzo**: mazzo standard da 52 carte (A, 2, 3, 4, 5, 6, 7, 8, 9, 10, J, Q, K in fiori ♣️, quadri ♦️, cuori ♥️ e picche ♠️).
- **Ordine**: nelle scale l'asso è solo basso (A-2-3). L'ordine è: A 2 3 4 5 6 7 8 9 10 J Q K.
- **Distribuzione**: 10 carte a ciascun giocatore. Una carta viene girata scoperta (la "carta scoperta") per iniziare gli scarti.
- **Prima mano**: il primo mazziere è scelto a caso, come se ciascuno pescasse una carta e desse le carte chi pesca la più bassa. Poi dà le carte chi ha vinto la mano precedente.
- **Pile comuni**: la pila degli scarti (`discard`, scoperta) e il mazzo (`deck`, coperto).

## Svolgimento del turno

### L'inizio della mano

Il primo turno segue un ordine particolare per la carta scoperta:

1. **Chi non dà le carte** ha per primo la possibilità di prendere la carta scoperta. Se la prende, deve scartare per finire il turno.
2. Se passa, può prenderla **chi ha dato le carte**.
3. Se passano entrambi, **chi non dà** pesca la carta in cima al mazzo e il gioco prosegue normalmente.

### Turni normali

Ogni turno ha due fasi:

**Fase 1: Pescare**
Devi iniziare il turno pescando una carta:

- **Pescare dal mazzo**: prendi la carta in cima al mazzo coperto.
- **Prendere lo scarto**: prendi la carta in cima agli scarti (tranne nel primissimo turno, se hai appena passato come chi dà le carte).
  _Nota: se peschi dagli scarti, non puoi scartare la stessa carta nello stesso turno._

**Fase 2: Combinare e scartare**
Dopo aver pescato, puoi sistemare le tue combinazioni spostando carte dalla mano alle tue pile di combinazioni. Quando sei pronto, scarta una carta per finire il turno. Se hai calato delle combinazioni, lo scarto tenta di chiudere la mano:

- **Scarto (senza combinazioni)**: finisci il turno normalmente mettendo una carta negli scarti.
- **Bussata (combinazioni calate)**: se i tuoi punti morti sono 10 o meno (dopo lo scarto), la mano finisce con una bussata.
- **Gin (combinazioni calate)**: se hai 0 punti morti (dopo lo scarto), la mano finisce con un gin.

Se le combinazioni non sono valide o i punti morti sono troppi, lo scarto viene rifiutato e devi sistemare le combinazioni prima di riprovare.

**Visibilità delle combinazioni**: le pile di combinazioni sono sempre scoperte per entrambi i giocatori. Durante il turno puoi riordinare liberamente le tue combinazioni, anche riprendendo carte in mano. Puoi iniziare a calare combinazioni solo quando la tua mano è già in grado di bussare.

## Bussata, gin e attacco di carte

### Gin (mano perfetta)

- **Requisito**: esattamente 0 punti morti.
- **Punteggio**: chi chiude segna un bonus di 20 punti più il totale dei punti morti dell'avversario.
- **Attacco**: l'avversario non può attaccare carte a un gin.

### Bussata (buona mano)

- **Requisito**: 10 o meno punti morti.
- **Attacco**: l'avversario può attaccare le proprie carte morte alle combinazioni di chi ha bussato (ad esempio un quarto re a un tris di re). L'attacco si fa a mano: sposta carte dalla tua mano alle pile di combinazioni di chi ha bussato, e puoi anche calare le tue combinazioni. Premi **Fine** quando hai finito di attaccare (puoi finire prima se ti è sfuggito qualcosa).
- **Punteggio**:
  - Se i punti morti di chi ha bussato sono meno di quelli dell'avversario (dopo gli attacchi), segna la differenza.
  - **Controbussata**: se l'avversario ha gli stessi punti morti o meno di chi ha bussato, l'avversario segna la differenza più un bonus di 10 punti.

### Calcolo dei punti morti

- **Valore delle carte**: Asso = 1, 2-10 = valore numerico, J/Q/K = 10.
- **Combinazioni**:
  - **Tris e poker**: 3 o 4 carte dello stesso valore.
  - **Scale**: 3 o più carte consecutive dello stesso seme (l'asso è basso).

### Mano bloccata

Chi pesca la terzultima carta del mazzo non può bussare: scarta, e con solo 2 carte nel mazzo e nessuno che abbia bussato, la mano viene annullata e non si assegna nessun punto. Dà di nuovo le carte lo stesso giocatore.

## Punteggio della partita

La partita finisce quando un giocatore raggiunge **100 punti**.

### Bonus

- **Bonus partita**: 100 punti per aver vinto la partita.
- **Bonus mano**: 20 punti per ogni mano vinta durante la partita. Questi bonus non contano per i 100 punti.
- **Cappotto**: se chi perde non ha segnato nessun punto nella partita, il bonus partita è di 200 punti invece di 100. I bonus mano non vengono raddoppiati.

## Strategia

- **Bussare presto**: bussare presto può sorprendere l'avversario con molti punti morti.
- **Puntare al gin**: se hai pochissimi punti morti, può valere la pena aspettare il gin per non rischiare una controbussata.
- **Seguire gli scarti**: guarda cosa prende l'avversario dagli scarti, per non dargli le carte che gli servono.
