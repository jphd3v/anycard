## Yleiskatsaus

Skruuvi on neljän pelaajan huutokauppatikkipeli, jota pelataan tavallisella 52 kortin pakalla. Tämä toteutus noudattaa sääntöjä, jotka löytyvät osoitteista:

- https://www.pagat.com/auctionwhist/skruuvi.html
- https://web.archive.org/web/20200716095115/https://www.klubi.fi/site/assets/files/1157/handbook_skruuvi.pdf

Tavallinen ottelu käsittää 24 jakoa vaihtuvilla pareilla. Peli tukee molempia tavallisia jakotapoja (keskikorttijako ja Kotka) sekä valinnaista Bolshevik-sarjaa.

## Osat ja käsitteet

- **Jakaja**: vaihtuu myötäpäivään jokaisen pelatun jaon jälkeen.
- **Keskikortit**: 4 korttia, jotka jaetaan keskelle pöytää keskikorttijaossa.
- **Kotka**: jako ilman keskikortteja.
- **Pääpelaajat**: huutaja ja hänen nykyinen parinsa.
- **Puolustajat**: pääpuolen kaksi vastustajaa.
- **Kaikki passaavat -misääri**: erikoishaara, kun kaikki passaavat ensimmäisellä huutokierroksella.
- **Kontra / rekontra**: kerroin nostaa sopimuksen arvon tasolle x2 / x3.

## Ottelun rakenne

- **Pelaajat**: 4 paikkaa (P, I, E, L).
- **Tavallisen ottelun pituus**: 24 jakoa.
- **Jakojen kaava jokaisessa 8 jaon lohkossa**:
  - Jaot 1–4: keskikorttijako
  - Jaot 5–8: Kotka
- **Parien vaihtuminen 8 jaon sarjoittain**:
  - Jaot 1–8: P/E vastaan I/L
  - Jaot 9–16: P/I vastaan E/L
  - Jaot 17–24: P/L vastaan I/E

## Valmistelu ja jako

- **Pakka**: tavallinen 52 korttia, arvot 2..10, J, Q, K, A.
- **Keskikorttijako**: 12 korttia jokaiselle pelaajalle ja 4 keskikorttia.
- **Kotka-jako**: 13 korttia jokaiselle pelaajalle, ei keskikortteja.
- **Deterministinen sekoitus**: jokainen jako sekoitetaan pelin siemenluvusta ja jaon numerosta.

## Huutokauppa ja sopimus (tavallinen peli)

Huutokauppa etenee myötäpäivään jakajasta alkaen.

### Huutojärjestys

- **Keskikorttijaon huutojärjestys**: misääri < pata < risti < ruutu < hertta < grandi.
- **Kotka-järjestys**: pata < risti < ruutu < hertta < misääri < grandi.
- Huudon on aina ylitettävä edellinen.
- Kotkassa avaushuudon on oltava vähintään tasolla 6.

### Huutokaupan lopputulokset

- Jos kaikki neljä ensimmäistä huutoa ovat passeja, peli siirtyy **Kaikki passaavat -misääri** -haaraan.
- Jos korkein huuto on olemassa ja sen jälkeen tulee 8 peräkkäistä passia, huutokauppa päättyy ja huutajan puoli siirtyy vaihto- ja lisähuutovaiheisiin.

### Lisähuudot

Pääpelaajien vaihdon jälkeen:

- Vain kaksi pääpelaajaa toimii.
- Päättyy 4 peräkkäiseen passiin.
- Lopullisen sopimuksen vähimmäistaso:
  - Keskikorttijako: taso 5+
  - Kotka: taso 6+

### Kontra-vaiheet

- Puolustajat saavat kontrata vuorotellen.
- Jos kontrataan, pääpelaajat saavat rekontrata vuorotellen.
- Kerroin on x1, x2 tai x3.

## Vaihtovaiheet

### Keskikorttijako

1. Huutaja antaa 4 korttia parilleen.
2. Pari jakaa yhden kortin jokaiselle kolmelle muulle pelaajalle.
3. Lisähuudot alkavat.

### Kotka-haara

1. Huutaja antaa 4 korttia parilleen.
2. Pari antaa 4 korttia takaisin huutajalle.
3. Lisähuudot alkavat.

### Puolustajien vaihto (vain keskikorttijaossa)

Jos ensimmäinen huuto oli alle tasolla 6, puolustajat vaihtavat keskenään yhden kortin ennen kontravaihetta.

### Kaikki passaavat -vaihto

Kaikki passaavat -haarassa jokainen pelaaja tekee yhden pakollisen parin kortinvaihdon kiinteässä järjestyksessä.

## Pelaaminen

- Pelataan 13 tikkiä.
- Maata on tunnustettava, jos mahdollista.
- Tikin voittaja:
  - Korkein valttikortti, jos sopimuksella on valttimaa.
  - Muuten ulosmenon maan korkein kortti.
- Tikin voittaja aloittaa seuraavan tikin.

## Pisteytys

### Sopimusten arvot

Tason 5/6/7 sopimuksille:

- Täytetty valttisopimus/grandi: 25 / 35 / 50
- Täytetty misääri: 10 / 20 / 35
- Ylimääräiset tikit: 2 tasoilla 5 ja 6, ei tasolla 7
- Ensimmäinen puuttuva tikki:
  - Valtti/grandi: 5 / 10 / 15
  - Misääri: 10 / 15 / 20
- Muut puuttuvat tikit: 5 kukin

### Kertoimet ja rangaistukset

- Kontra = x2, rekontra = x3.
- Misäärin ja kaikki passaavat -jaon ässärangaistukset lasketaan tikin numeron mukaan.
- Ässärangaistuksia ei kerrota.

### Puolten ja ottelun kirjanpito

- Tavallisen pelin muutokset kirjataan voimassa olevaan vaihtuvien parien jakoon.
- Ottelun voittaja jaon 24 jälkeen on pelaaja, jolla on korkein henkilökohtainen kokonaispistemäärä.
- Jaettu korkein tulos on tasapeli.

## Kaikki passaavat -misääri -haara

- Keskikorttijaoissa keskikortit jaetaan yksi kullekin pelaajalle.
- Pakollinen parin kortinvaihto tehdään.
- Kaikki passaavat -jaon kontra/rekontra-vaihe käydään.
- Sen jälkeen tikinotto alkaa jakajan vasemmalla puolella istuvan aloittaessa.

## Bolshevik-sarja

Bolshevik on tuettu valinnaisena erillisenä sarjana.

### Sarjan säännöt

- Sarjassa on enintään 8 Bolshevik-jakoa.
- Pelaajan ei pidä julistaa Bolshevikiä kahdesti samassa sarjassa.
- Huutokierrokselle osallistuvat vain pelaajat, jotka eivät ole vielä julistaneet sarjassa.

### Bolshevik-huutokauppa

- Kelpoiset pelaajat toimivat kerran myötäpäivään jakajasta alkaen.
- Jokainen valitsee passin tai bolshevikin.
- Jos jäljellä on yksi huutaja, hän on pelinviejä.
- Jos useampi huutaa, huutajat ratkaisevat asian huutojärjestyksessä:
  - bolshevik = pitää julistuksen
  - passi = luopuu
- Jos kaikki passaavat jaossa, joka ei ole pakollinen, jako mitätöidään ja jakaja vaihtuu.
- **Pakkosääntö**: kun jäljellä olevia jakoja on yhtä monta kuin julistamattomia pelaajia, viimeinen kelpoinen pelaaja ei voi passata, jos kukaan ei ole huutanut.

### Bolshevik-jaon kulku

- Pelinviejä ottaa paljastetut keskikortit (4 korttia).
- Pelinviejä antaa yhden kortin kullekin puolustajalle.
- Pelinviejä valitsee sopimuksen: 7 misääri tai 7. tason maa/grandi.
- Puolustajien kontra ja pelinviejän rekontra seuraavat.
- Aloittaja on pelinviejän oikealla puolella istuva vastustaja.

### Bolshevik-pisteytys

- Pelinviejä saa pisteet kolmea puolustajaa vastaan erikseen.
- Puolustajat jakavat vastakkaisen arvon tasan.
- Sarja pitää raakasummat; kun sarja päättyy, summat jaetaan kolmella ennen kuin ne lisätään ottelun summiin.

## Deterministinen sopimusten valvonta

Tämä toteutus valvoo tiukasti deterministisiä viestintä- ja rikkomussääntöjä:

- 4 kortin vaihtopaketin (keskikorttijako ja Kotka) on oltava joko:
  - yhtä maata (4), tai
  - maajakauma 3+1 (tai 1+3) antojärjestyksessä,
    ja kunkin maan jonossa arvojen on laskevassa järjestyksessä.
- Parin maaviesti kirjataan puolustajien ja kaikki passaavat -vaihtojen perusteella.
- Muussa kuin Bolshevik-pelissä: jos aloittajan pari kontrasi ja aloittajalla on kirjattu viestimaa, toisella maalla aloittaminen aiheuttaa deterministisen rangaistuksen.
- Rikkomuksista seuraa kiinteä pisteiden menetys (`-5`) rikkoneelle paikalle.

## Pelistrategia

- Keskikorttijaossa ja Kotkassa suojaa tietoa 4 kortin vaihdoissa pitämällä paketit maittain ryhmiteltyinä ja korkeimmasta matalimpaan järjestettyinä.
- Huutokaupassa suhtaudu Kotka-avauksiin varovasti, koska tason 6 alaraja nostaa riskiä nopeasti, jos kätesi on ohut.
- Lisähuudoissa sovi parin kanssa maasta ja hallintakorteista; älä ylihuuda rajatapauksia kontrattuihin rangaistuksiin.
- Misääreissä seuraa ässiä tarkasti, koska ässärangaistukset kasvavat tikin numeron mukaan ja voivat ratkaista jaon.
- Kaikki passaavat -haarassa käytä pakollista vaihtoa turvallisten poistumisreittien muotoiluun ja pakollisten tikinvoittojen vähentämiseen myöhemmin.
- Puolustajan kontrapäätöksissä keskity siihen, jääkö pelinviejä todennäköisesti vähintään yhden tikin vajaaksi, älä pelkkään korkeiden korttien määrään.
- Bolshevikissä säästä sarjakohtainen julistuksesi äläkä sitoudu liian aikaisin, ellei keskikorttien hyöty ole selvä.
- 24 jaon aikana hallitse vaihtelua välttämällä suuren kertoimen sopimuksia ilman selvää tikkitietä, sillä vaihtuvat parit voimistavat heilahteluja.
