## Panoramica

Lo Skruuvi è un gioco di prese con licita per quattro giocatori, che si gioca con un mazzo standard da 52 carte. Questa implementazione segue le regole di:

- https://www.pagat.com/auctionwhist/skruuvi.html
- https://web.archive.org/web/20200716095115/https://www.klubi.fi/site/assets/files/1157/handbook_skruuvi.pdf

La partita normale prevede 24 mani con coppie a rotazione. Il gioco supporta le due modalità normali principali (Kitty e Kotka) e una serie Bolshevik facoltativa.

## Componenti e termini

- **Mazziere**: ruota in senso orario dopo ogni mano completata.
- **Kitty**: un pacchetto extra di 4 carte nelle mani con Kitty.
- **Kotka**: tipo di mano senza kitty.
- **Giocatori principali**: chi ha dichiarato e il suo compagno attuale.
- **Difensori**: i due avversari del lato principale.
- **Misère di tutti passo**: ramo speciale quando tutti passano al primo giro di licita.
- **Contro / Surcontro**: il moltiplicatore porta il valore del contratto a x2 / x3.

## Struttura della partita

- **Giocatori**: 4 posti (N, E, S, O).
- **Durata della partita normale**: 24 mani.
- **Schema delle mani in ogni blocco da 8**:
  - Mani 1-4: Kitty
  - Mani 5-8: Kotka
- **Rotazione delle coppie per serie di 8 mani**:
  - Mani 1-8: N/S contro E/O
  - Mani 9-16: N/E contro S/O
  - Mani 17-24: N/O contro E/S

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

Se il livello della prima dichiarazione era inferiore a 6, i difensori si scambiano una carta tra loro prima della fase del contro.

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

- Le variazioni del gioco normale si applicano all'assegnazione delle coppie a rotazione in vigore.
- Il vincitore della partita dopo la mano 24 è chi ha il punteggio totale individuale più alto.
- Un punteggio massimo pari è un pareggio.

## Ramo Misère di tutti passo

- Nelle mani con Kitty, le carte del kitty vengono date una a ciascun giocatore.
- Si svolge la sequenza obbligatoria di scambio con il compagno.
- Si apre la finestra di contro/surcontro di tutti passo.
- Poi inizia il gioco normale delle prese, con l'attacco alla sinistra del mazziere.

## Serie Bolshevik

Il Bolshevik è supportato come serie separata facoltativa.

### Regole della serie

- Fino a 8 mani Bolshevik in una serie.
- Un giocatore non dovrebbe dichiarare Bolshevik due volte nella stessa serie.
- Il giro di licita comprende solo i giocatori che non hanno ancora dichiarato nella serie.

### Licita Bolshevik

- I giocatori idonei agiscono una volta, in senso orario, a partire dal mazziere.
- Ciascuno sceglie passo o bolshevik.
- Se resta un solo dichiarante, quel giocatore è il dichiarante.
- Se dichiarano in più, si decide in ordine di dichiarazione:
  - bolshevik = mantiene la dichiarazione
  - passo = si ritira
- Se tutti passano in una mano non obbligata, la mano viene annullata e il mazziere ruota.
- **Regola dell'obbligo**: quando le mani rimaste sono pari ai giocatori che non hanno ancora dichiarato, l'ultimo giocatore idoneo non può passare se nessuno ha dichiarato.

### Svolgimento della mano Bolshevik

- Il dichiarante prende il kitty scoperto (4 carte).
- Il dichiarante dà una carta a ciascun difensore.
- Il dichiarante sceglie il contratto: 7 misère oppure seme/grand di livello 7.
- Seguono il contro dei difensori e il surcontro del dichiarante.
- L'attacco spetta all'avversario alla destra del dichiarante.

### Punteggio Bolshevik

- Il dichiarante segna contro i tre difensori singolarmente.
- I difensori si dividono equamente il valore opposto.
- La serie conserva i totali grezzi; alla chiusura, i totali vengono divisi per 3 prima di essere sommati a quelli della partita.

## Applicazione deterministica delle convenzioni

Questa implementazione applica rigorosamente regole deterministiche di segnalazione e infrazione:

- I pacchetti di scambio da 4 carte (Kitty e Kotka) devono essere:
  - di un solo seme (4), oppure
  - una divisione 3+1 (o 1+3) di semi nell'ordine di invio,
    con i valori in ordine decrescente all'interno di ogni serie di un seme.
- La segnalazione del seme del compagno viene registrata dagli scambi dei difensori e di tutti passo.
- Nel gioco non Bolshevik, se il compagno di chi attacca ha contrato e chi attacca ha un seme segnalato registrato, attaccare con un altro seme comporta una penalità deterministica.
- Le infrazioni sono punite con penalità fisse di punti (`-5`) al posto che le commette.

## Strategia di gioco

- Nel Kitty e nel Kotka, proteggi l'informazione negli scambi da 4 carte con pacchetti raggruppati per seme e ordinati dal più alto al più basso.
- Nella licita, tratta con cautela le aperture di Kotka: il minimo di livello 6 fa salire il rischio in fretta se la mano è debole.
- Nella licita estesa, coordinati col compagno su fit e carte di controllo; evita di esagerare con mani al limite fino a subire penalità contrate.
- Nei contratti di misère, tieni d'occhio gli assi: le penalità crescono con il numero della presa e possono decidere la mano.
- Nel ramo di tutti passo, usa lo scambio obbligatorio per preparare uscite sicure e ridurre le prese forzate più avanti.
- Nel decidere un contro da difensore, valuta se il dichiarante probabilmente mancherà di almeno una presa, non solo quante carte alte hai.
- Nel Bolshevik, conserva la tua unica dichiarazione per serie ed evita impegni precoci a meno che il vantaggio del kitty sia chiaro.
- Nell'arco delle 24 mani, tieni sotto controllo la varianza evitando contratti ad alto moltiplicatore senza una strada chiara per le prese, perché le coppie a rotazione amplificano le oscillazioni.
