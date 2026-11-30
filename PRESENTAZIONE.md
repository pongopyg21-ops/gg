# Il Maggiordomo — cos'è e cosa fa

Riassunto per chi arriva sul progetto. Per i dettagli tecnici: `README.md`
(uso e funzioni) e `AGENTS.md` (architettura e convenzioni), più i capitoli in
`docs/`.

## In una frase

Un'app web che si installa su un computer di casa e tiene insieme la vita
domestica — cucina, appunti, calendario, informazioni utili e intrattenimento — con
una particolarità: ogni **casa** ha i suoi dati, separati da quelli degli altri.

Non è un'app da scaricare dallo store: si apre dal browser del computer o del
telefono, all'indirizzo della macchina su cui gira.

## Il problema che risolve

Le informazioni di una casa sono sparse: le ricette in un quaderno, la lista della
spesa su un foglietto, la password del Wi-Fi in un messaggio, i codici del cancello
chissà dove. Il Maggiordomo le mette in un posto solo, raggiungibile da tutti i
dispositivi della casa, e le rende **azionabili**: la dispensa sa cosa c'è, la
lista della spesa sa cosa manca, il piano pasti sa cosa si mangia, il calendario sa
cosa scade.

## Le cinque aree

| Area | Cosa ci si fa |
| --- | --- |
| 🍳 **Cucina** | Piano pasti della settimana (da 1 a 5 pasti al giorno), ricettario con dosi e procedimento, dispensa con le giacenze, lista della spesa che si genera da sola incrociando piano e dispensa, profilo con allergie e intolleranze |
| 📋 **Appunti** | Lavori in corso e idee da fare, con dentro il **Calendario** degli impegni (con promemoria) e il **Magazzino** di quello che si tiene in casa (detersivi, ferramenta, scorte, anche con foto) |
| 🏋️ **GYM** | La playlist degli esercizi da seguire in casa, separata da quella della TV |
| 📺 **TV** | Intrattenimento in cinque schede: video della playlist di casa e opere dal Metropolitan Museum, notizie ANSA, quiz, locandine dei film in streaming (TMDB), giochi (Snake e Memory) |
| 📌 **FAQ** | Le informazioni utili da consultare: Wi-Fi, indirizzi, contatti, codici. Le voci riservate stanno in una **cassaforte cifrata** |

La home non è un menu e basta: mostra il riepilogo di oggi (cosa si mangia, cosa
c'è da fare, cosa scade), il mese del calendario e le notizie del giorno. Ogni
riquadro compare solo se ha qualcosa da dire.

## Le tre cose che la distinguono

**1. Ogni casa è separata davvero.** Non è una colonna in più sulle tabelle: ogni
casa ha il **suo file di database** (`case/case-<slug>.db`). Si entra con nome
della casa e password (PBKDF2 con sale), la sessione resta in un biscotto firmato.
Chi condivide una casa non può leggere i dati dell'altra, e il backup scarica
**solo** la casa collegata — mai il registro delle password né i file altrui.

**2. I dati delicati sono trattati come tali.** Password del Wi-Fi e codici sono
cifrati a riposo (`cassaforte.py`, PBKDF2-HMAC-SHA256, sale nuovo a ogni
scrittura). Il backup usa la copia coerente di SQLite, non una lettura del file;
in più il server fa **una copia automatica al giorno** e ne tiene sette, perché il
pulsante lo preme solo chi si ricorda.

**3. Funziona da qualsiasi dispositivo, senza configurazioni.** Nessun indirizzo
assoluto nel client: l'app sta dietro qualunque proxy (Tailscale Funnel, nginx,
Caddy) senza modifiche. Sul telefono il layout diventa una colonna sola, i campi
non fanno zoomare iOS e i bersagli sono grandi abbastanza per il dito. Un service
worker salva la "scocca" per aprire la pagina anche senza rete.

## Come è fatta

- **Backend**: Flask + SQLite, un solo processo. `app.py` tiene rotte e query
  (circa 70 rotte), il resto è diviso per area: `houses.py` (case e accessi),
  `dispensa.py`, `magazzino.py`, `calendario.py`, `tv.py`, `cinema.py`,
  `copie.py`, `cassaforte.py`, `faq.py`, `allergens.py`, `units.py`,
  `ricette_online.py` (import da GialloZafferano), `seed.py` (ricettario di
  partenza).
- **Frontend**: una SPA in JavaScript puro (`static/app.js`), niente framework né
  build step. CSS con variabili e tema chiaro/scuro. Layout a una colonna sotto i
  560 px, pensato per il telefono.
- **Dati**: 18 tabelle. `cucina.db` per la casa storica, `case/` per le altre,
  `houses.db` per nomi e impronte delle password. Nessun database è in git.
- **Server**: `waitress` (multi-thread, senza ricaricatore), perché il
  ricaricatore di Flask lascia processi orfani e su una macchina sempre accesa è
  un guaio. Non fa HTTPS: va dietro un proxy che termini TLS.
- **Sicurezza**: intestazioni `nosniff`, `X-Frame-Options`, `Referrer-Policy`,
  `Permissions-Policy` e CSP con nonce per pagina. Freno esponenziale sui
  tentativi di accesso, contato per indirizzo **e** per nome provato.

## Come si prova

```bash
./avvia.sh          # prepara l'ambiente, crea il DB se manca, avvia server e sorveglianza
./avvia.sh status   # attivo? su quale porta?
./avvia.sh test     # tutta la suite
./avvia.sh log      # ultime righe del log
```

I test sono **oltre 500**, spezzati per area (`test_cinema.py`, `test_spesa.py`,
`test_calendario.py`…). Non sono test di facciata: calcolano il contrasto WCAG dei
colori nei due temi, eseguono le funzioni JS con node, provano il service worker
con un `fetch` finto, verificano che il backup non includa le altre case.

## Cosa non è (e va detto a chi arriva)

- **Non è multi-utente nel senso di un servizio**: è pensata per una famiglia, su
  una macchina di casa. Non c'è registrazione pubblica, non c'è scalabilità
  orizzontale, non c'è un pannello di amministrazione.
- **Non è un'app nativa**: è una web app.
- **Non fa HTTPS da sola**: davanti serve un proxy che termini TLS.
- **Il link del sandbox di sviluppo è effimero**: vive quanto la conversazione. Il
  link stabile è quello di Tailscale (`windows/dominio.bat`), o un server sempre
  acceso.
- **I dati non sono su GitHub**: chi perde la macchina senza un `/api/backup` li
  perde davvero. Vale la pena dirlo subito, non quando serve.

## Stato

Versione V.9, branch `main`, suite verde. Il progetto è maturo: il lavoro è
manutenzione e continuazione, non riscrittura. Prima di toccare un'area conviene
aprire il suo capitolo in `docs/` e le convenzioni in `AGENTS.md`: lì stanno le
trappole già pagate (i feed, i colori, i percorsi dei dati) e il motivo per cui
alcune scelte sembrano strane e non lo sono.
