## Panoramica

**Bridge a rubber** completo per quattro giocatori in coppie fisse (Nord+Sud contro Est+Ovest), basato sulle [regole ufficiali di Pagat.com](https://www.pagat.com/auctionwhist/bridge.html#rubber). Questa versione segue il formato tradizionale a rubber: il rubber finisce quando una coppia ha vinto due giochi, e allora vince la coppia con il punteggio totale più alto.

## Preparazione

- **Mazzo**: mazzo standard da 52 carte.
- **Ordine**: l'asso è la carta più alta (A K Q J 10 9 8 7 6 5 4 3 2).
- **Giocatori**: 4 giocatori in coppie fisse: **Nord e Sud contro Est e Ovest**.
- **Distribuzione**: a ogni giocatore vengono date 13 carte.
- **Vulnerabilità**: una coppia diventa «in zona» dopo aver vinto il suo primo gioco, e questo aumenta sia i suoi bonus sia le sue penalità.

## Svolgimento

La partita attraversa tre fasi:

### Fase 1: Licita

I giocatori fanno le loro dichiarazioni a turno, a partire dal mazziere:

- **Dichiarazioni**: da 1♣️ a 7NT. Ogni dichiarazione deve superare la precedente (livello più alto, oppure stesso livello con un seme più alto: ♣️ < ♦️ < ♥️ < ♠️ < NT).
- **Passo**: salti il turno. La licita finisce dopo tre passi consecutivi (o quattro se nessuno dichiara).
- **Contro**: si può dire sulla dichiarazione di un avversario per alzare la posta.
- **Surcontro**: si può dire sul contro di un avversario per alzare la posta ancora di più.

### Fase 2: Gioco delle prese

- **Attacco**: attacca il giocatore alla sinistra del dichiarante.
- **Morto**: il compagno del dichiarante (il morto) scopre le sue carte. Il dichiarante gioca entrambe le mani.
- **Rispondere al seme**: bisogna rispondere al seme di attacco, se possibile. Vince la briscola più alta; altrimenti vince la carta più alta del seme di attacco.

### Fase 3: Punteggio

I punti si segnano in due categorie:

- **Sotto la linea**: punti per le prese dichiarate e mantenute. La prima coppia che raggiunge **100 punti** vince un gioco. Si traccia allora una nuova linea: entrambe le coppie ripartono da zero per il gioco successivo, ma i punti già segnati sotto la linea contano ancora nei totali.
- **Sopra la linea**: bonus per le prese in più, gli slam, gli onori e il rubber completato, e penalità per i contratti caduti (prese in meno).
- **Fine del rubber**: quando una coppia ha vinto due giochi, segna il bonus del rubber. Poi ogni coppia somma tutto ciò che ha sopra e sotto la linea, e vince la coppia con il totale più alto, anche se non è quella che ha vinto due giochi. A totali uguali è un pareggio.

## Dettagli del punteggio

| Seme                             | Punti per presa (oltre la sesta) |
| :------------------------------- | :------------------------------- |
| **Fiori** (♣️) / **Quadri** (♦️) | 20 punti                         |
| **Cuori** (♥️) / **Picche** (♠️) | 30 punti                         |
| **Senza atout** (NT)             | 40 la prima, 30 le altre         |

### Bonus e penalità

- **Bonus del rubber**: 700 punti se si vince 2-0; 500 punti se si vince 2-1.
- **Slam**: 500 per il piccolo slam (12 prese), 1000 per il grande slam (13 prese). Di più se in zona.
- **Contro/Surcontro**: moltiplica il valore delle prese e aumenta molto i bonus per le prese in più e le penalità per le prese in meno.
- **Onori**: in un contratto a colore, il giocatore che ha le cinque atout più alte (A K Q J 10) segna 150 per la sua coppia; quattro delle cinque nella stessa mano segnano 100. A senza atout, il giocatore che ha tutti e quattro gli assi segna 150. Gli onori contano per la coppia che li ha, sia il dichiarante, il morto o un difensore, in base alle mani distribuite, e si segnano dopo il gioco, che il contratto sia mantenuto o no.

### Note sull'implementazione

- **Sessione unica**: questa versione tiene il conto dell'intero rubber finché una coppia non vince due giochi.

## Strategia di gioco

- **Licita**: punta al «gioco» (3NT, 4♥️, 4♠️ o 5♣️/5♦️) per segnare 100 punti sotto la linea in una sola mano.
- **Difesa**: se in zona, fai attenzione a non esagerare con la licita: le penalità per il contratto caduto sono molto più alte.
- **Dichiarante**: sfrutta i punti forti del morto per far uscire le carte alte degli avversari con il sorpasso.

## Strategia di licita e consigli per l'IA

### Punti onore (HCP)

Usa la scala standard per valutare la forza della tua mano:

- **Asso**: 4 punti
- **Re**: 3 punti
- **Donna**: 2 punti
- **Fante**: 1 punto
- **Totale**: 40 punti nel mazzo.

### Aprire la licita

- **Passo**: con meno di 12 HCP di solito si passa, a meno di avere un seme molto lungo (6 o più carte).
- **Apertura a livello 1**: apri con 12–21 HCP. Preferisci il tuo seme più lungo (5 o più carte).
- **Apertura di 1NT**: per le mani bilanciate (senza vuoti né singoli) con **15–17 HCP**.

### Arrivare a manche e slam

Collabora col tuo compagno per arrivare al livello giusto in base ai vostri **HCP combinati**:

- **Manche (3NT, 4♥️, 4♠️)**: servono circa **25–26 HCP combinati**.
- **Manche (5♣️, 5♦️)**: servono circa **28–29 HCP combinati**.
- **Piccolo slam (livello 6)**: almeno **33 HCP combinati**. Non dichiarare il livello 6 se tu e il tuo compagno non avete quasi tutti gli onori alti.
- **Grande slam (livello 7)**: almeno **37 HCP combinati**. Cioè quasi tutti gli assi e i re del mazzo. **Dichiarare 7NT è rarissimo** e va fatto solo se sei sicuro di fare tutte le 13 prese.

### Strategia di risposta

- **Appoggiare il compagno**: se il compagno dichiara un seme e tu ne hai 3 o più carte, «alza» quel seme al livello giusto in base ai tuoi punti.
- **Nuovo seme**: dichiarare un nuovo seme indica 6 o più HCP ed è «forzante» (il compagno non deve passare).
- **Risposta a senza atout**: indica una mano bilanciata e un certo numero di punti (6–9 per 1NT, 10–12 per 2NT).

### Note per l'IA e l'implementazione

- **Vulnerabilità**: le penalità per il contratto caduto sono molto più alte se si è in zona. Se non hai i punti per una dichiarazione alta, **passa** invece di rischiare una penalità pesante.
- **Intervento**: dichiara sopra un avversario solo se hai un seme forte (5 o più carte) e 10 o più HCP.
- **Tre passi**: se la licita inizia con tre passi, la mano è «passata» e termina senza punti. Evita di passare con 12 o più HCP, così la tua coppia ha la possibilità di giocare.
