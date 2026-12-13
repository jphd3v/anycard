## Panoramica

Lo Skruuvi è un gioco di prese con licita per quattro giocatori, che si gioca con un mazzo standard da 52 carte. Questa implementazione segue le regole di:

- https://www.pagat.com/auctionwhist/skruuvi.html
- https://web.archive.org/web/20200716095115/https://www.klubi.fi/site/assets/files/1157/handbook_skruuvi.pdf

La partita normale prevede 24 mani in tre serie da 8, in cui ogni giocatore fa coppia per una serie con ciascuno degli altri, nelle due modalità normali (Kitty e Kotka). Le serie Bolshevik, che secondo il manuale e Pagat si giocano solo se tutti i giocatori sono d'accordo, non si giocano.

## Componenti e termini

- **Mazziere**: passa a sinistra dopo ogni mano completata.
- **Kitty**: un pacchetto extra di 4 carte nelle mani con Kitty.
- **Kotka**: tipo di mano senza kitty.
- **Giocatori principali**: chi ha dichiarato e il suo compagno attuale.
- **Difensori**: i due avversari del lato principale.
- **Misère di tutti passo**: ramo speciale quando tutti passano al primo giro di licita.
- **Contro / Surcontro**: il moltiplicatore porta il valore del contratto a x2 / x3.

## Struttura della partita

- **Giocatori**: 4, chiamati Nord, Est, Sud e Ovest dai loro posti nella prima serie. I compagni siedono sempre uno di fronte all'altro, così il turno si alterna tra i due lati.
- **Durata della partita normale**: 24 mani.
- **Schema delle mani in ogni blocco da 8**:
  - Mani 1-4: Kitty
  - Mani 5-8: Kotka
- **Cambio di posto tra le serie**: dopo le mani 8 e 16, Nord resta al suo posto e gli altri tre si spostano di un posto in senso orario, saltando quello di Nord, così ogni giocatore fa coppia per una serie con ciascuno degli altri. Il tavolo mostra ognuno al suo nuovo posto e annuncia il cambio. Ogni giocatore conserva nome, mano e punteggio.
  - Mani 1-8: N/S contro E/O (in senso orario N, E, S, O)
  - Mani 9-16: N/E contro O/S (in senso orario N, O, E, S)
  - Mani 17-24: N/O contro S/E (in senso orario N, S, O, E)

## Preparazione e distribuzione

- **Mazzo**: 52 carte standard, valori 2..10, J, Q, K, A.
- **Mano con Kitty**: 12 carte a ogni giocatore + kitty di 4 carte.
- **Mano Kotka**: 13 carte a ogni giocatore, senza kitty.
- **Mescolata deterministica**: ogni mano viene mescolata a partire dal seme della partita e dal numero della mano.

## Licita e contratto (gioco normale)

La licita procede in senso orario a partire dal mazziere.

### Ordine delle dichiarazioni

- **Ordine con Kitty**: misère < picche < fiori < quadri < cuori < grand.
- **Ordine Kotka**: picche < fiori < quadri < cuori < misère < grand.
- Ogni dichiarazione deve superare strettamente la precedente.
- Nel Kotka la dichiarazione di apertura deve essere almeno di livello 6.

### Esiti della licita

- Se tutte e quattro le prime chiamate sono passo, la partita entra nel ramo **Misère di tutti passo**.
- Se esiste una dichiarazione più alta e poi seguono 8 passi consecutivi, la licita finisce e il lato di chi ha dichiarato passa alle fasi di scambio e di licita estesa.

### Licita estesa

Dopo lo scambio dei giocatori principali:

- Agiscono solo i due giocatori principali.
- Finisce dopo 4 passi consecutivi.
- Livello minimo del contratto finale:
  - Kitty: livello 5 o più
  - Kotka: livello 6 o più
- Un giocatore principale può passare finché la dichiarazione è sotto il minimo, ma la licita non può finire lì: qualcuno deve alzarla.

### Finestre del contro

- I difensori hanno la possibilità di contrare, in ordine.
- Se c'è un contro, i giocatori principali hanno la possibilità di surcontrare, in ordine.
- Il moltiplicatore è x1, x2 o x3.

## Fasi di scambio

### Ramo Kitty

1. Chi ha dichiarato passa 4 carte al compagno.
2. Il compagno distribuisce una carta a ciascuno degli altri tre giocatori.
3. Inizia la licita estesa.

### Ramo Kotka

1. Chi ha dichiarato passa 4 carte al compagno.
2. Il compagno restituisce 4 carte.
3. Inizia la licita estesa.

### Scambio dei difensori (solo Kitty)

Se la prima dichiarazione dei giocatori principali nella licita era di livello inferiore a 6, i difensori si scambiano una carta tra loro prima della fase del contro. Una dichiarazione bassa di un difensore non conta.

### Scambio di tutti passo

Nel ramo di tutti passo, ogni giocatore fa uno scambio obbligatorio di una carta con il compagno, in una sequenza fissa.

## Il gioco

- Si giocano 13 prese.
- Bisogna rispondere al seme, se possibile.
- Vincitore della presa:
  - L'atout più alto, se il contratto ha un seme di atout.
  - Altrimenti la carta più alta del seme di attacco.
- Il vincitore della presa attacca la successiva.

## Punteggio

### Valori dei contratti

Per i contratti di livello 5/6/7:

- Atout/grand mantenuto: 25 / 35 / 50
- Misère mantenuta: 10 / 20 / 35
- Prese in più: 2 ai livelli 5 e 6, nessuna al 7
- Prima presa in meno:
  - Atout/grand: 5 / 10 / 15
  - Misère: 10 / 15 / 20
- Ulteriori prese in meno: 5 ciascuna

### Moltiplicatori e penalità

- Contro = x2, surcontro = x3.
- Le penalità per gli assi nella misère e in tutti passo si applicano in base al numero della presa.
- Le penalità per gli assi non vengono moltiplicate.

### Conteggio per lato e per partita

- Entrambi i compagni di un lato segnano il risultato della mano; ogni giocatore tiene il proprio totale per tutte le serie.
- Il vincitore della partita dopo la mano 24 è chi ha il punteggio totale individuale più alto.
- Un punteggio massimo pari è un pareggio.

## Ramo Misère di tutti passo

- Nelle mani con Kitty, le carte del kitty vengono date una a ciascun giocatore.
- Si svolge la sequenza obbligatoria di scambio con il compagno.
- Si apre la finestra di contro/surcontro di tutti passo.
- Poi inizia il gioco normale delle prese, con l'attacco alla sinistra del mazziere.

## Strategia di gioco

- Nel Kitty e nel Kotka, proteggi l'informazione negli scambi da 4 carte con pacchetti raggruppati per seme e ordinati dal più alto al più basso.
- Nella licita, tratta con cautela le aperture di Kotka: il minimo di livello 6 fa salire il rischio in fretta se la mano è debole.
- Nella licita estesa, coordinati col compagno su fit e carte di controllo; evita di esagerare con mani al limite fino a subire penalità contrate.
- Nei contratti di misère, tieni d'occhio gli assi: le penalità crescono con il numero della presa e possono decidere la mano.
- Nel ramo di tutti passo, usa lo scambio obbligatorio per preparare uscite sicure e ridurre le prese forzate più avanti.
- Nel decidere un contro da difensore, valuta se il dichiarante probabilmente mancherà di almeno una presa, non solo quante carte alte hai.
- Nell'arco delle 24 mani, tieni sotto controllo la varianza evitando contratti ad alto moltiplicatore senza una strada chiara per le prese, perché cambiare compagno a ogni serie amplifica le oscillazioni.
