# Convenzioni — migrazioni, magazzino, progetti

- Le ricette preferite stanno nella tabella `favorites`, non in una colonna di
  `recipes`: sono una scelta dell'utente e la FK con `ON DELETE CASCADE` evita
  preferenze orfane. In `PUT /api/profile` i campi si toccano solo se presenti
  (`favorite_ids`, `full_name`, …), così i salvataggi parziali non azzerano il resto.
- `migrate()` in `app.py` è l'unico posto dove aggiungere colonne: `CREATE TABLE IF
  NOT EXISTS` non tocca le tabelle esistenti, quindi ogni colonna nuova va aggiunta
  sia in `schema.sql` sia in `migrate()` (vedi `fav_prompted` e `expires_at`).
- **Schema e migrazioni si applicano a ogni casa, non solo alla storica.**
  `get_db()` chiama `init_db()` sul database della casa collegata a ogni richiesta
  (meno di 1 ms): una tabella o colonna nuova arriverebbe altrimenti solo al
  `cucina.db` storico, e le case create prima risponderebbero "no such table"
  proprio a chi ha più dati da perdere. Non aggiungere una cache dei file già
  migrati: mentirebbe quando si rimette al suo posto una copia dei dati.
- **Le foto del magazzino** stanno in `storage_photos` (BLOB), una riga per voce
  con `storage_id` come chiave primaria: `ON CONFLICT ... DO UPDATE` fa sì che
  ricaricare sostituisca la foto invece di accumularne una seconda. Il client le
  ridimensiona da sé (`riduciFoto` in `app.js`, canvas → JPEG) prima di mandarle
  come data URL: niente Pillow fra le dipendenze, e il server accetta solo JPEG,
  PNG e WebP. La foto sta nel database, non su disco, così `/api/backup` resta un
  file solo. `photo_url` porta un `?v=<hash>`, altrimenti il browser mostrerebbe
  la foto vecchia dopo una sostituzione (la risposta è in `Cache-Control`).
- **`GET /api/storage/<id>`** restituisce il dettaglio di una voce: senza il ramo
  esplicito su `request.method`, il `get_json(force=True)` più sotto risponde 400
  a ogni lettura, perché una GET non ha corpo.
- **Progetti**: la priorità è 1–5 stelle e l'ordinamento è per priorità
  decrescente, con i conclusi in fondo. Spuntare "concluso" **non** richiede di
  rimandare titolo e date: `PUT /api/projects/<id>` tocca solo i campi presenti,
  altrimenti spuntare una casella cancellerebbe il resto della scheda.
- **Magazzino**: sta dentro Progetti, non in Cucina, perché non entra in nessuna
  ricetta e non si scala dal fabbisogno della spesa. È una tabella a parte
  (`storage`) e non un secondo elenco della dispensa: tenerli insieme
  costringerebbe la generazione della spesa a filtrarli via a ogni giro, e prima
  o poi un detergente finirebbe in una lista di ingredienti. Il test
  `test_magazzino_non_entra_nella_spesa` esiste per questo. `low` (in
  esaurimento) è calcolato dal server e non dal client, così il confronto fra
  giacenza e scorta minima resta in un posto solo.
