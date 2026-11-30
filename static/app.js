/* ---------- helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* Un'icona dell'interfaccia: un `<use>` dello sprite in `index.html`. Sono
   disegni a tratto, non emoji — un'emoji arriva a colori dal sistema e cambia da
   un dispositivo all'altro, mentre qui tutto e' in scala di grigi e il colore
   viene da `currentColor`. */
/* Un titolo che arriva da fuori (un video di YouTube, un articolo) puo'
   contenere emoji: in un'interfaccia di soli grigi stonano, e qui si tolgono.
   Restano i segni di punteggiatura e le lettere accentate. */
function senzaEmoji(testo) {
  return String(testo ?? '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2190}-\u{21FF}\u{2300}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function ico(nome, classe = '') {
  return `<svg class="ico${classe ? ' ' + classe : ''}" aria-hidden="true"><use href="#i-${nome}"/></svg>`;
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error((data && (data.error || data.message)) || `Errore ${res.status}`);
  return data;
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 2400);
}

/* ---------- errori non gestiti ----------
   Un errore a runtime non deve sparire in silenzio. E' il caso che ha reso
   invisibile il difetto di `caricaVoci`: `init()` sollevava un ReferenceError,
   il `catch` di `avviaApp` rimostrava l'accesso e all'utente sembrava che l'app
   si bloccasse. Il gestore non ripara niente, ma **dice** cosa e' successo
   (breve, a schermo), invece di lasciare l'utente davanti a una pagina muta.

   Sta qui in alto perche' l'ascolto degli eventi e' a livello di modulo: gli
   errori dell'avvio (compreso `avviaApp()`, in fondo al file) sono gia' coperti.
   Non mostra mai il nome dell'eccezione ne' la traccia: a schermo confonderebbero
   e basta. */
let erroreInCorso = false;
function erroreNonGestito() {
  // un solo avviso per volta: una raffica di errori non deve coprire l'app
  if (erroreInCorso) return;
  erroreInCorso = true;
  toast('Si è verificato un errore imprevisto. Riprova.');
  setTimeout(() => { erroreInCorso = false; }, 4000);
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('error', (e) => erroreNonGestito(e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => erroreNonGestito(e.reason));
}

/* Riduce una foto scelta dall'utente prima di mandarla al server.
   La riduzione sta qui e non sul server per non aggiungere una libreria di
   elaborazione immagini alle dipendenze: chi installa l'app deve poter
   fotografare una scatola senza scaricare Pillow. Un lato oltre ~1280 px e un
   JPEG di qualita' 0.82 bastano per riconoscere una confezione sullo schermo di
   un telefono, e tengono il database leggero.

   Restituisce un data URL. Le foto gia' piccole, e i PNG con trasparenza, si
   convertono lo stesso in JPEG: e' il formato che il server accetta senza
   dubbi, e un ritaglio di trasparenza su una foto di scatole non serve. */
function riduciFoto(file, maxLato = 1280) {
  return new Promise((resolve, reject) => {
    if (!file.type || !file.type.startsWith('image/')) {
      return reject(new Error('Scegli un file immagine'));
    }
    const lettore = new FileReader();
    lettore.onerror = () => reject(new Error('Non riesco a leggere la foto'));
    lettore.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Il file non sembra un\'immagine'));
      img.onload = () => {
        // niente ingrandimenti: una foto piccola resta piccola
        const scala = Math.min(1, maxLato / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scala));
        const h = Math.max(1, Math.round(img.height * scala));
        const tela = document.createElement('canvas');
        tela.width = w; tela.height = h;
        const ctx = tela.getContext('2d');
        // il JPEG non ha trasparenza: senza fondo bianco le zone trasparenti
        // diventerebbero nere
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(tela.toDataURL('image/jpeg', 0.82));
      };
      img.src = lettore.result;
    };
    lettore.readAsDataURL(file);
  });
}

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmtDay = (d) => d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

// i pasti arrivano da /api/meta: unica fonte di verità col backend
let MEALS = [];
let meta = { units: [], categories: [], meals: [], allergens: [] };
let recipesCache = [];
let profile = null;
// vero solo nel giro che segue la creazione di una casa: li' si mostrano le
// domande iniziali invece della home
let casaAppenaCreata = false;
// etichette italiane delle chiavi allergene, per mostrare i nomi per esteso
let allergenLabels = {};
let weekStart = startOfWeek(new Date());

function startOfWeek(d) {
  const x = new Date(d);
  const day = (x.getDay() + 6) % 7; // lunedì = 0
  x.setDate(x.getDate() - day);
  x.setHours(0, 0, 0, 0);
  return x;
}

/* ---------- pasti al giorno ----------
   Quanti pasti si vogliono gestire e' una scelta dell'utente (1-5), non una
   costante: i nomi dei pasti li decide il backend in MEAL_SETS, qui si mostra
   solo l'etichetta e si rilegge /api/meta dopo ogni cambio. */
function etichettaPasti(n) {
  const nomi = ((meta.meal_sets || {})[String(n)] || []).join(', ');
  return `${n} ${n === 1 ? 'pasto' : 'pasti'}${nomi ? ` · ${nomi}` : ''}`;
}

async function applicaPasti(n) {
  const salvato = await api('/api/profile', { method: 'PUT', body: { meals_per_day: n } });
  meta = await api('/api/meta');
  MEALS = meta.meals;
  profile = salvato;
  await renderPlan();
}

/* ---------- sezioni ----------
   La pagina iniziale smista verso le aree. Le schede della barra appartengono
   a un'area (`data-section`): aprendo un'area si mostrano solo le sue, così
   le aree restano separate invece di mischiarsi in un'unica barra piena di voci. */
const SEZIONI = {
  cucina:   { titolo: 'Cucina',   icona: 'cucina', prima: 'plan' },
  progetti: { titolo: 'Appunti',  icona: 'appunti', prima: 'progetti' },
  faq:      { titolo: 'FAQ',      icona: 'faq', prima: 'faq' },
  tv:       { titolo: 'TV',       icona: 'tv', prima: 'intrattenimento' },
  gym:      { titolo: 'GYM',      icona: 'gym', prima: 'gym' },
};

function apriSezione(nome) {
  const cfg = SEZIONI[nome];
  if (!cfg) return;
  const titolo = $('#app-title');
  titolo.innerHTML = `${ico(cfg.icona, 'ico-titolo')}${esc(cfg.titolo)}`;
  titolo.dataset.sezione = nome;
  document.title = `${cfg.titolo} · Il Maggiordomo`;
  // solo le schede dell'area aperta
  $$('#tabs button').forEach((b) => {
    b.classList.toggle('hidden', b.dataset.section !== nome);
  });
  $('#home').classList.add('hidden');
  $('#app').classList.remove('hidden');
  // la home resta raggiungibile da ogni area
  $('#home-fab').classList.remove('hidden');
  window.scrollTo(0, 0);
  switchTab(cfg.prima);
  // le domande iniziali riguardano la cucina: si aprono qui, non sulla home
  if (nome === 'cucina') avviaProfiloSeServe();
}

function tornaAlleSezioni() {
  hideModal();
  $('#app').classList.add('hidden');
  $('#home-fab').classList.add('hidden');
  $('#home').classList.remove('hidden');
  document.title = 'Il Maggiordomo';
  window.scrollTo(0, 0);
  // il calendario in home si aggiorna tornando qui: un impegno aggiunto nei
  // Appunti deve comparire senza ricaricare la pagina. Le notizie hanno il
  // loro giro (una volta al giorno), quindi si ridisegnano anche loro: se sono
  // cambiate, si vedono subito.
  renderHomeCalendario();
  renderHomeNotizie();
}

$$('.home-card').forEach((card) => card.addEventListener('click', () => apriSezione(card.dataset.section)));
$('#to-home').addEventListener('click', tornaAlleSezioni);
$('#home-fab').addEventListener('click', tornaAlleSezioni);
/* ---------- tabs ---------- */
$$('#tabs button').forEach((btn) => btn.addEventListener('click', () => {
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b === btn));
  $$('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${btn.dataset.tab}`));
  if (btn.dataset.tab === 'plan') renderPlan();
  if (btn.dataset.tab === 'recipes') renderRecipes();
  if (btn.dataset.tab === 'pantry') renderPantry();
  if (btn.dataset.tab === 'shopping') renderShopping();
  if (btn.dataset.tab === 'profile') renderProfile();
  if (btn.dataset.tab === 'progetti') renderProgetti();
  if (btn.dataset.tab === 'calendario') renderCalendario();
  if (btn.dataset.tab === 'magazzino') renderMagazzino();
  if (btn.dataset.tab === 'faq') renderFaq();
  // Il Cinema vive dentro la sezione TV: aprendola si disegnano entrambi, con
  // due richieste separate perche' le fonti sono diverse (playlist/notizie e
  // TMDB) e un guasto di una non deve fermare l'altra.
  if (btn.dataset.tab === 'intrattenimento') { renderTv(); renderCinema(); }
  if (btn.dataset.tab === 'gym') renderGym();
}));

/* ---------- TV ----------
   La sezione TV: i video della playlist incorporati (si guardano dentro l'app,
   senza passare da YouTube) e sotto le notizie del giorno.

   Il server serve sempre quello che ha gia' in cache e aggiorna in sottofondo,
   quindi qui non c'e' nessuna attesa di rete da gestire: si disegna quello che
   arriva, anche quando e' vuoto. Il pulsante «Aggiorna» invece aspetta, perche'
   e' l'utente a chiederlo. */
async function renderTv() {
  try {
    let d = await api('/api/tv');
    // Al primissimo avvio in assoluto la cache puo' essere ancora vuota mentre
    // il server la riempie in sottofondo: si riprova qualche volta invece di
    // mostrare «nessun video» e sembrare rotta. Non si chiama l'aggiornamento
    // bloccante: la sezione non deve mai restare appesa a un sito esterno.
    // Il controllo include anche le opere: una casa nuova le riceve in
    // sottofondo come i video, e senza guardarle il riquadro resterebbe vuoto
    // finche' non si riapre la sezione.
    for (let tentativo = 0; tentativo < 4
         && !d.video.length && !d.notizie.length && !(d.arte || []).length; tentativo++) {
      $('#tv-video').innerHTML = '<p class="tv-vuoto">Sto caricando…</p>';
      await new Promise((r) => setTimeout(r, 2000));
      d = await api('/api/tv');
    }
    disegnaTv(d);
  } catch (_e) {
    $('#tv-video').innerHTML = '';
    $('#tv-notizie').innerHTML = '';
    $('#tv-quiz').innerHTML = '';
    $('#tv-arte').innerHTML = '';
    $('#tv-arte-box').classList.add('hidden');
    $('#tv-suggerimento').classList.add('hidden');
    toast('Non riesco a caricare la sezione TV.');
  }
}

function disegnaTv(d) {
  const video = d.video || [];
  const notizie = d.notizie || [];
  const quiz = d.quiz || [];
  const arte = d.arte || [];

  // la playlist della casa: si mostra quella vera, cosi' si vede cosa si sta
  // guardando. Non si riscrive sopra quello che l'utente sta digitando.
  if (d.playlist && document.activeElement !== $('#tv-playlist')) {
    $('#tv-playlist').value = d.playlist;
  }

  $('#tv-video').innerHTML = video.length ? video.map((v) => `
    <article class="tv-video-card">
      <div class="tv-embed">
        <iframe src="${esc(v.embed)}" title="${esc(v.titolo)}" loading="lazy"
                allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowfullscreen></iframe>
      </div>
      <div class="tv-video-info">
        <span class="tv-video-titolo">${esc(senzaEmoji(v.titolo))}</span>
        <span class="tv-video-sotto">${esc(v.autore || '')}${v.data ? ` · ${esc(v.data)}` : ''}</span>
      </div>
    </article>`).join('')
    : `<p class="tv-vuoto">Nessun video disponibile. Premi «Aggiorna» fra poco.</p>`;

  disegnaArte(arte);

  $('#tv-notizie').innerHTML = notizie.length ? notizie.map((n) => `
    <article class="tv-notizia">
      <a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">
        <span class="tv-notizia-titolo">${esc(senzaEmoji(n.titolo))}</span>
        ${n.sommario ? `<span class="tv-notizia-sommario">${esc(senzaEmoji(n.sommario))}</span>` : ''}
        <span class="tv-notizia-fonte">${esc(n.fonte || '')}${
          n.data ? ` · ${esc(n.data.slice(0, 10))}` : ''} · apri la fonte ↗</span>
      </a>
    </article>`).join('')
    : `<p class="tv-vuoto">Nessuna notizia disponibile. Premi «Aggiorna» fra poco.</p>`;

  // Il quiz: una domanda, le risposte mescolate (il server le mescola, cosi'
  // quella giusta non e' sempre la prima) e il segnale di qual e' giusta. La
  // risposta non si dice subito: si tocca, e la riga si colora. Testi e
  // difficolta' arrivano gia' in italiano dal server.
  disegnaQuiz(quiz);
  disegnaSuggerimento(d.suggerimento || {});

  // quando sono state prese le copie: senza, non si sa se si sta guardando
  // quello di oggi o quello di una settimana fa
  const quando = (d.aggiornato && d.aggiornato.notizie) ? d.aggiornato.notizie : '';
  $('#tv-aggiornato').textContent = quando ? `Aggiornato: ${quando.replace('T', ' ')}` : '';
}

// Le opere d'arte del Met, accanto ai video: una striscia di dipinti della
// collezione pubblica. La foto arriva dal sito del museo (dominio in `img-src`
// della CSP): un'opera senza foto non ci sarebbe, il server la scarta prima.
// Toccare un'opera la ingrandisce senza uscire dall'app (`apriOpera`).

// Le opere attualmente in striscia: servono all'ingrandimento e al pulsante
// «Altre opere». Il clic porta solo l'indice, cosi' i dati (compresa la foto
// grande) si leggono da qui invece che dal DOM.
let opereCorrenti = [];

function disegnaArte(arte) {
  $('#tv-arte').innerHTML = arte.length ? arte.map((o, i) => `
    <figure class="tv-opera">
      <img src="${esc(o.foto)}" alt="${esc(o.titolo)}" loading="lazy"
           data-opera="${i}" title="Tocca per ingrandire">
      <figcaption>
        <span class="tv-opera-titolo">${esc(o.titolo)}</span>
        <span class="tv-opera-sotto">${esc([o.autore, o.data].filter(Boolean).join(', '))}</span>
      </figcaption>
    </figure>`).join('')
    : '';
  $('#tv-arte-box').classList.toggle('hidden', !arte.length);
  // le opere correnti servono all'ingrandimento: il clic porta solo l'indice,
  // cosi' i dati (e la foto grande) li legge da qui invece che dal DOM
  opereCorrenti = arte;
}

// Ingrandisce un'opera in una finestra dentro l'app. La foto grande (`foto_grande`,
// l'originale del museo) si carica **qui**, non all'apertura della sezione:
// pesa qualche MB, e caricarla per dodici schede da 190 px sarebbe sprecato.
function apriOpera(indice) {
  const o = opereCorrenti[indice];
  if (!o) return;
  const img = $('#tv-arte-img');
  img.src = o.foto_grande || o.foto;
  img.alt = o.titolo;
  const dettagli = [o.autore, o.data, o.tecnica].filter(Boolean).join(' · ');
  $('#tv-arte-didascalia').innerHTML =
    `<strong>${esc(o.titolo)}</strong>${dettagli ? `<br>${esc(dettagli)}` : ''}`;
  $('#tv-arte-grande').classList.remove('hidden');
}
function chiudiOpera() {
  const box = $('#tv-arte-grande');
  if (box.classList.contains('hidden')) return;
  box.classList.add('hidden');
  // si stacca la foto grande: senza, resta in memoria l'originale da qualche MB
  $('#tv-arte-img').src = '';
}
$('#tv-arte').addEventListener('click', (e) => {
  const img = e.target.closest('[data-opera]');
  if (img) apriOpera(Number(img.dataset.opera));
});
$('#tv-arte-chiudi').addEventListener('click', chiudiOpera);
$('#tv-arte-grande').addEventListener('click', (e) => {
  if (e.target.id === 'tv-arte-grande') chiudiOpera();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') chiudiOpera();
});

// «Altre opere»: chiede al server un gruppo nuovo, diverso da quello mostrato.
// Aspetta la rete (e' l'utente a chiederlo), e se il Met non risponde tiene le
// opere di prima dicendolo: un giro a vuoto non deve sembrare riuscito.
$('#tv-arte-altre').addEventListener('click', async () => {
  const bottone = $('#tv-arte-altre');
  const testo = bottone.textContent;
  bottone.disabled = true;
  bottone.textContent = 'Cerco…';
  try {
    const d = await api('/api/tv/arte/altre', { method: 'POST' });
    disegnaArte(d.arte || []);
    if (d.nuove) {
      $('#tv-arte').scrollLeft = 0;
      toast('Ecco altre opere dal Metropolitan.');
    } else {
      toast('Il Metropolitan non risponde: restano le opere di prima.');
    }
  } catch (_e) {
    toast('Non riesco a cercare altre opere.');
  } finally {
    bottone.disabled = false;
    bottone.textContent = testo;
  }
});

// Il suggerimento della Bored API, sotto le domande: una cosa da fare quando ci
// si annoia. E' un di piu': se non c'e' (rete assente, copia vuota) il riquadro
// resta nascosto, come i riquadri della home quando non hanno niente da dire.
function disegnaSuggerimento(s) {
  const box = $('#tv-suggerimento');
  if (!s || !s.attivita) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  const dettagli = [
    s.tipo,
    s.partecipanti > 1 ? `${s.partecipanti} persone` : 'da soli',
    s.bambini ? 'adatta ai bambini' : '',
    s.accessibilita,
  ].filter(Boolean);
  box.innerHTML = `
    <span class="tv-sug-occhiello">Se ti annoi</span>
    <span class="tv-sug-attivita">${esc(s.attivita)}</span>
    <span class="tv-sug-dettagli">${esc(dettagli.join(' · '))}</span>`;
  box.classList.remove('hidden');
}

function disegnaQuiz(quiz) {
  $('#tv-quiz').innerHTML = quiz.length ? quiz.map((q, i) => `
    <article class="tv-domanda" data-domanda="${i}">
      <p class="tv-dom-testo">${esc(q.testo)}</p>
      <div class="tv-dom-risposte">
        ${(q.risposte || []).map((r) => `
          <button type="button" class="tv-risposta" data-giusta="${r.giusta ? '1' : '0'}">${esc(r.testo)}</button>`).join('')}
      </div>
      ${q.categoria ? `<span class="tv-dom-cat">${esc(q.categoria)}${q.difficolta ? ` · ${esc(q.difficolta)}` : ''}</span>` : ''}
    </article>`).join('')
    : `<p class="tv-vuoto">Nessuna domanda. Premi «Aggiorna» fra poco.</p>`;
}

// Il quiz si risponde toccando: la risposta scelta si colora di verde se giusta,
// di rosso se sbagliata, e le altre si spengono. Indovinando, la domanda esce e
// ne arriva una nuova: e' quello che impedisce di rivedere sempre le stesse.
// E' una funzione di gioco, non un dato da salvare.
$('#tv-quiz').addEventListener('click', async (e) => {
  const scelta = e.target.closest('.tv-risposta');
  if (!scelta) return;
  const domanda = scelta.closest('.tv-domanda');
  if (domanda.classList.contains('risposta-data')) return;
  const giusta = scelta.dataset.giusta === '1';
  domanda.classList.add('risposta-data');
  domanda.querySelectorAll('.tv-risposta').forEach((b) => {
    if (b === scelta) b.classList.add(giusta ? 'giusta' : 'sbagliata');
    else if (b.dataset.giusta === '1') b.classList.add('giusta');
    // In una tavolozza di soli grigi il colore non basta a distinguere giusto e
    // sbagliato: la risposta presa porta un segno, e la giusta si riempie.
    if (b.classList.contains('giusta')) b.insertAdjacentHTML('afterbegin', ico('check', 'ico-mini'));
    else if (b.classList.contains('sbagliata')) b.insertAdjacentHTML('afterbegin', ico('close', 'ico-mini'));
    b.disabled = true;
  });
  if (!giusta) return;
  // Si lascia vedere il verde un momento, poi la domanda esce e ne subentra una
  // nuova. Il nuovo elenco lo decide il server (che toglie l'indovinata e ne
  // scarica una): cosi' il quiz resta uguale su tutti i dispositivi della casa.
  const indice = Number(domanda.dataset.domanda);
  await new Promise((r) => setTimeout(r, 900));
  try {
    const d = await api('/api/quiz/rispondi', { method: 'POST', body: { indice } });
    disegnaQuiz(d.quiz || []);
    if (d.suggerimento) disegnaSuggerimento(d.suggerimento);
  } catch (_e) {
    // la domanda resta a schermo, con la risposta colorata: non e' un guasto
  }
});

$('#tv-playlist-salva').addEventListener('click', async () => {
  const btn = $('#tv-playlist-salva');
  const valore = $('#tv-playlist').value.trim();
  if (!valore) return toast('Incolla l\'indirizzo o l\'id della playlist.');
  btn.disabled = true;
  btn.textContent = 'Cambio…';
  try {
    const d = await api('/api/tv/playlist', { method: 'PUT', body: { playlist: valore } });
    $('#tv-playlist').value = d.playlist;
    disegnaTv(d);
    toast(d.video && d.video.length
      ? `Playlist cambiata: ${d.video.length} video.`
      : 'Playlist salvata. I video arrivano al prossimo aggiornamento.');
  } catch (e) {
    toast(e.message || 'Playlist non riconosciuta.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Cambia playlist';
  }
});

$('#tv-aggiorna').addEventListener('click', async () => {
  const btn = $('#tv-aggiorna');
  btn.disabled = true;
  btn.textContent = 'Aggiorno…';
  try {
    const d = await api('/api/tv/aggiorna', { method: 'POST' });
    disegnaTv(d);
    const nuovo = d.aggiornati && Object.values(d.aggiornati).some(Boolean);
    if (!nuovo) toast('Niente di nuovo: la fonte non ha risposto.');
  } catch (_e) {
    toast('Aggiornamento non riuscito.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Aggiorna';
  }
});

/* ---------- GYM ----------
   La sezione GYM: i video della playlist di esercizi, incorporati come in TV.
   Playlist separata da quella della TV: si guarda per fare, non per passare il
   tempo, e cambiare i video di casa non deve toccare l'allenamento.

   Stessa regola della TV: il server serve quello che ha in cache e aggiorna in
   sottofondo, quindi qui non c'e' attesa di rete da gestire. */
async function renderGym() {
  try {
    let d = await api('/api/gym');
    // come in TV: al primissimo avvio la cache puo' essere vuota mentre il
    // server la riempie, quindi si riprova invece di mostrare «nessun video»
    for (let tentativo = 0; tentativo < 4 && !d.video.length; tentativo++) {
      $('#gym-video').innerHTML = '<p class="tv-vuoto">Sto caricando…</p>';
      await new Promise((r) => setTimeout(r, 2000));
      d = await api('/api/gym');
    }
    disegnaGym(d);
  } catch (_e) {
    $('#gym-video').innerHTML = '';
    toast('Non riesco a caricare la sezione GYM.');
  }
}

function disegnaGym(d) {
  const video = d.video || [];

  // la playlist della casa: si mostra quella vera, cosi' si vede cosa si sta
  // guardando. Non si riscrive sopra quello che l'utente sta digitando.
  if (d.playlist && document.activeElement !== $('#gym-playlist')) {
    $('#gym-playlist').value = d.playlist;
  }

  $('#gym-video').innerHTML = video.length ? video.map((v) => `
    <article class="tv-video-card">
      <div class="tv-embed">
        <iframe src="${esc(v.embed)}" title="${esc(v.titolo)}" loading="lazy"
                allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowfullscreen></iframe>
      </div>
      <div class="tv-video-info">
        <span class="tv-video-titolo">${esc(senzaEmoji(v.titolo))}</span>
        <span class="tv-video-sotto">${esc(v.autore || '')}${v.data ? ` · ${esc(v.data)}` : ''}</span>
      </div>
    </article>`).join('')
    : `<p class="tv-vuoto">Nessun video disponibile. Premi «Aggiorna» fra poco.</p>`;

  $('#gym-aggiornato').textContent = d.aggiornato
    ? `Aggiornato: ${d.aggiornato.replace('T', ' ')}` : '';
}

$('#gym-playlist-salva').addEventListener('click', async () => {
  const btn = $('#gym-playlist-salva');
  const valore = $('#gym-playlist').value.trim();
  if (!valore) return toast('Incolla l\'indirizzo o l\'id della playlist.');
  btn.disabled = true;
  btn.textContent = 'Cambio…';
  try {
    const d = await api('/api/gym/playlist', { method: 'PUT', body: { playlist: valore } });
    $('#gym-playlist').value = d.playlist;
    disegnaGym(d);
    toast(d.video && d.video.length
      ? `Playlist cambiata: ${d.video.length} video.`
      : 'Playlist salvata. I video arrivano al prossimo aggiornamento.');
  } catch (e) {
    toast(e.message || 'Playlist non riconosciuta.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Cambia playlist';
  }
});

$('#gym-aggiorna').addEventListener('click', async () => {
  const btn = $('#gym-aggiorna');
  btn.disabled = true;
  btn.textContent = 'Aggiorno…';
  try {
    const d = await api('/api/gym/aggiorna', { method: 'POST' });
    disegnaGym(d);
    if (!(d.aggiornati && d.aggiornati.gym)) toast('Niente di nuovo: la fonte non ha risposto.');
  } catch (_e) {
    toast('Aggiornamento non riuscito.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Aggiorna';
  }
});

/* ---------- CINEMA ----------
   Il Cinema, dentro la sezione TV: le locandine dei film del momento, una
   alla volta. Si sfoglia da destra a sinistra con le frecce, la rotellina o il
   dito. E' intrattenimento come i video e le notizie, quindi non ha piu' una
   sezione a parte; `renderCinema` parte aprendo la scheda TV.

   Il server serve la copia in cache e aggiorna in sottofondo, quindi qui non
   c'e' attesa di rete: si disegna quello che arriva. Se manca la chiave TMDB il
   server lo dice (`manca`), e la sezione lo spiega invece di restare vuota. */
let cinemaFilm = [];
let cinemaIndice = 0;
let cinemaPreferiti = [];
let cinemaNascosti = [];
let cinemaVista = 'ora';

async function renderCinema() {
  try {
    let d = await api('/api/cinema');
    // come in TV: al primissimo avvio la copia puo' essere vuota mentre il
    // server la riempie, quindi si riprova invece di mostrare «nessun film»
    for (let tentativo = 0; tentativo < 3 && d.configurato && !d.film.length; tentativo++) {
      $('#cinema-locandina').innerHTML = '<p class="tv-vuoto">Sto caricando…</p>';
      await new Promise((r) => setTimeout(r, 2000));
      d = await api('/api/cinema');
    }
    disegnaCinema(d);
  } catch (_e) {
    $('#cinema-locandina').innerHTML = '';
    toast('Non riesco a caricare la sezione Cinema.');
  }
}

function disegnaCinema(d) {
  cinemaFilm = d.film || [];
  cinemaPreferiti = d.preferiti || [];
  cinemaNascosti = d.nascosti || [];
  disegnaPreferiti();
  disegnaNascosti();
  const avviso = $('#cinema-avviso');

  // La chiave manca **e** non c'e' niente da mostrare: e' una sezione da
  // accendere, e si dice come. Se invece una copia c'e' ancora (la chiave e'
  // stata tolta dopo), si mostra quella: vale la stessa regola della TV —
  // quello che si e' gia' scaricato resta.
  if (d.manca && !cinemaFilm.length) {
    avviso.classList.remove('hidden');
    avviso.innerHTML = `<strong>Cinema non ancora acceso.</strong> ${esc(d.manca)}`;
    $('#cinema-carosello').classList.add('hidden');
    $('#cinema-punti').innerHTML = '';
    $('#cinema-aggiornato').textContent = '';
    aggiornaStella();
    return;
  }
  avviso.classList.add('hidden');
  $('#cinema-carosello').classList.remove('hidden');

  if (!cinemaFilm.length) {
    $('#cinema-locandina').innerHTML =
      '<p class="tv-vuoto">Nessun film disponibile. Premi «Aggiorna» fra poco.</p>';
    $('#cinema-punti').innerHTML = '';
    aggiornaStella();
  } else {
    // se la copia e' cambiata, l'indice puo' essere fuori scala: si riporta dentro
    if (cinemaIndice >= cinemaFilm.length) cinemaIndice = 0;
    disegnaFilm();
  }

  $('#cinema-aggiornato').textContent = d.aggiornato
    ? `Aggiornato: ${d.aggiornato.replace('T', ' ')}` : '';
}

function disegnaFilm() {
  const f = cinemaFilm[cinemaIndice];
  if (!f) return;
  const piattaforme = (f.piattaforme || []).map((p) => `<span class="cinema-piattaforma">${esc(p)}</span>`).join('');
  // il voto e' un timbro sulla locandina: si legge a colpo d'occhio anche solo
  // guardando l'immagine, senza scendere nel testo
  const voto = f.voto
    ? `<span class="cinema-voto" title="${f.voti} voti"><span class="cinema-voto-num">${esc(f.voto)}</span>${ico('star', 'ico-mini')}</span>`
    : '';
  const anno = f.anno ? `<span class="cinema-anno">${esc(f.anno)}</span>` : '';
  $('#cinema-locandina').innerHTML = `
    <figure class="cinema-scheda">
      <div class="cinema-poster-box">
        <img class="cinema-poster" src="${esc(f.locandina)}" alt="Locandina di ${esc(f.titolo)}"
             loading="lazy" draggable="false">
        ${voto}
      </div>
      <figcaption class="cinema-info">
        <h4 class="cinema-titolo">${esc(f.titolo)}</h4>
        <p class="cinema-meta">${anno}</p>
        ${piattaforme ? `<p class="cinema-piattaforme">${piattaforme}</p>` : ''}
        ${f.trama ? `<p class="cinema-trama">${esc(f.trama)}</p>` : ''}
      </figcaption>
    </figure>`;

  // i puntini: uno per film, quello corrente acceso. Sono anche il modo per
  // saltare a un film preciso senza sfogliare tutto.
  $('#cinema-punti').innerHTML = cinemaFilm.map((_, i) =>
    `<button type="button" class="cinema-punto${i === cinemaIndice ? ' attivo' : ''}"
             role="tab" aria-label="Film ${i + 1} di ${cinemaFilm.length}"
             aria-selected="${i === cinemaIndice}" data-i="${i}"></button>`).join('');

  aggiornaStella();
}

/* La stella del film corrente: piena se e' fra i preferiti. Aggiorna anche
   il pulsante «Elimina», che senza un film da mostrare non ha senso. */
function aggiornaStella() {
  const f = cinemaFilm[cinemaIndice];
  const btn = $('#cinema-preferito');
  if (btn) {
    const dentro = !!(f && f.preferito);
    btn.innerHTML = (dentro ? ico('star') : ico('star-o')) + ' Preferito';
    btn.classList.toggle('on', dentro);
    btn.disabled = !f;
  }
  const elimina = $('#cinema-elimina');
  if (elimina) elimina.disabled = !f;
}

/* La riga dei film eliminati: dice quanti sono e offre di rimetterli. Senza,
   un'eliminazione sembrerebbe definitiva. Si nasconde quando non ce n'e'
   nessuno, cosi' non occupa spazio per niente. */
function disegnaNascosti() {
  const box = $('#cinema-nascosti');
  if (!box) return;
  if (!cinemaNascosti.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  const n = cinemaNascosti.length;
  box.innerHTML = `<span>${n} ${n === 1 ? 'film eliminato' : 'film eliminati'}</span>
    <button type="button" class="cinema-nascosti-ripristina" id="cinema-ripristina">
      Ripristina${n === 1 ? '' : ' tutti'}</button>`;
  box.classList.remove('hidden');
}

/* La griglia dei preferiti: una locandina per film, col titolo. La sezione e'
   a se': qui ci sono anche i film usciti dal giro dei film del momento. */
function disegnaPreferiti() {
  const griglia = $('#cinema-griglia');
  const conta = $('#cinema-conta-preferiti');
  if (conta) conta.textContent = cinemaPreferiti.length ? `(${cinemaPreferiti.length})` : '';
  if (!griglia) return;
  if (!cinemaPreferiti.length) {
    griglia.innerHTML = '<p class="tv-vuoto">Nessun film preferito. Segna un film con ' +
      `<strong>${ico('star-o')} Preferito</strong> e lo ritrovi qui.</p>`;
    return;
  }
  griglia.innerHTML = cinemaPreferiti.map((f) => `
    <figure class="cinema-mini">
      <img class="cinema-mini-poster" src="${esc(f.locandina)}" alt="Locandina di ${esc(f.titolo)}"
           loading="lazy" draggable="false">
      <figcaption class="cinema-mini-info">
        <span class="cinema-mini-titolo">${esc(f.titolo)}</span>
        <span class="cinema-mini-meta">${esc(f.anno || '')}${f.voto ? ' · ' + ico('star', 'ico-mini') + ' ' + esc(String(f.voto)) : ''}</span>
        <button type="button" class="cinema-mini-togli" data-id="${esc(String(f.id))}"
                title="Togli dai preferiti">${ico('star')} Togli</button>
      </figcaption>
    </figure>`).join('');
}

/* Cambia vista: i film del momento o i preferiti. */
function cinemaCambiaVista(vista) {
  cinemaVista = vista === 'preferiti' ? 'preferiti' : 'ora';
  const ora = cinemaVista === 'ora';
  $('#cinema-vista-del-momento').classList.toggle('hidden', !ora);
  $('#cinema-pannello-preferiti').classList.toggle('hidden', ora);
  const btnOra = $('#cinema-vista-ora');
  const btnPre = $('#cinema-vista-preferiti');
  if (btnOra) { btnOra.classList.toggle('attivo', ora); btnOra.setAttribute('aria-selected', String(ora)); }
  if (btnPre) { btnPre.classList.toggle('attivo', !ora); btnPre.setAttribute('aria-selected', String(!ora)); }
}

/* Segna o toglie il film corrente dai preferiti, poi ridisegna con la risposta
   del server: cosi' la stella e la griglia restano d'accordo coi dati veri. */
async function cinemaCambiaPreferito() {
  const f = cinemaFilm[cinemaIndice];
  if (!f) return;
  const btn = $('#cinema-preferito');
  btn.disabled = true;
  try {
    const d = await api('/api/cinema/preferiti', {
      method: 'POST',
      body: { id: f.id, preferito: !f.preferito },
    });
    disegnaCinema(d);
    toast(f.preferito ? 'Tolto dai preferiti' : 'Aggiunto ai preferiti');
  } catch (e) {
    toast(e.message || 'Non riesco a salvare il preferito.');
  } finally {
    btn.disabled = false;
  }
}

/* Elimina il film corrente dalla sezione. Non lo cancella davvero: lo annota,
   e `film()` lo salta. Reversibile col ripristino. Il server, appena eliminato,
   **accoda un film nuovo** al posto di quello tolto: cosi' la sezione non si
   accorcia a ogni titolo rifiutato. Il carosello resta sulla stessa posizione,
   che ora mostra il film successivo, e il messaggio dice qual e' quello nuovo. */
async function cinemaElimina() {
  const f = cinemaFilm[cinemaIndice];
  if (!f) return;
  const btn = $('#cinema-elimina');
  btn.disabled = true;
  const prima = new Set(cinemaFilm.map((x) => x.id));
  try {
    const d = await api('/api/cinema/nascondi', { method: 'POST', body: { id: f.id } });
    const nuovo = (d.film || []).find((x) => !prima.has(x.id));
    disegnaCinema(d);
    toast(nuovo
      ? `«${f.titolo}» eliminato · aggiunto «${nuovo.titolo}»`
      : `«${f.titolo}» eliminato`);
  } catch (e) {
    toast(e.message || 'Non riesco a eliminare il film.');
  } finally {
    btn.disabled = false;
  }
}

/* Rimette in sezione i film eliminati: tutti, o uno solo se si passa un id. */
async function cinemaRipristina(id) {
  try {
    const d = await api('/api/cinema/ripristina', {
      method: 'POST',
      body: id == null ? {} : { id },
    });
    disegnaCinema(d);
    toast(id == null ? 'Film ripristinati' : 'Film ripristinato');
  } catch (e) {
    toast(e.message || 'Non riesco a ripristinare i film.');
  }
}

// Lo scorrimento e' ciclico: dopo l'ultimo si torna al primo, cosi' non c'e'
// mai un fondo oltre il quale non si puo' andare.
function cinemaVai(delta) {
  if (cinemaFilm.length < 2) return;
  cinemaIndice = (cinemaIndice + delta + cinemaFilm.length) % cinemaFilm.length;
  disegnaFilm();
}

$('#cinema-dopo').addEventListener('click', () => cinemaVai(1));
$('#cinema-prima').addEventListener('click', () => cinemaVai(-1));
$('#cinema-punti').addEventListener('click', (e) => {
  const punto = e.target.closest('.cinema-punto');
  if (!punto) return;
  cinemaIndice = Number(punto.dataset.i) || 0;
  disegnaFilm();
});

// Tastiera: le frecce sfogliano, come i pulsanti. Il carosello ha `tabindex`,
// quindi si raggiunge col tasto Tab e si sfoglia senza mouse.
$('#cinema-carosello').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { cinemaVai(1); e.preventDefault(); }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { cinemaVai(-1); e.preventDefault(); }
});

// Rotellina orizzontale (trackpad) o verticale sopra il carosello: si sfoglia.
// Si usa una piccola soglia per non saltare due film con un tocco solo.
let cinemaRotella = 0;
$('#cinema-carosello').addEventListener('wheel', (e) => {
  const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  cinemaRotella += delta;
  if (Math.abs(cinemaRotella) < 40) return;
  cinemaVai(cinemaRotella > 0 ? 1 : -1);
  cinemaRotella = 0;
  e.preventDefault();
}, { passive: false });

// Il dito: si trascina da destra a sinistra per andare avanti, al contrario per
// tornare indietro. `touchstart`/`touchend` bastano per un carosello a schermata
// intera, e non rubano lo scorrimento verticale della pagina.
let cinemaTocco = null;
$('#cinema-carosello').addEventListener('touchstart', (e) => {
  cinemaTocco = e.touches[0] ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
}, { passive: true });
$('#cinema-carosello').addEventListener('touchend', (e) => {
  if (!cinemaTocco) return;
  const t = e.changedTouches[0];
  if (!t) return;
  const dx = t.clientX - cinemaTocco.x;
  const dy = t.clientY - cinemaTocco.y;
  // solo se il gesto e' piu' orizzontale che verticale: cosi' non si sfoglia
  // mentre si scorre la pagina
  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) cinemaVai(dx < 0 ? 1 : -1);
  cinemaTocco = null;
}, { passive: true });

// La stella del film corrente e il cambio di vista. La griglia dei preferiti
// e' un contenitore che si ridisegna: il click sul «Togli» si delega.
$('#cinema-preferito').addEventListener('click', cinemaCambiaPreferito);
$('#cinema-elimina').addEventListener('click', cinemaElimina);
$('#cinema-nascosti').addEventListener('click', (e) => {
  if (e.target.closest('#cinema-ripristina')) cinemaRipristina();
});
$('#cinema-vista-ora').addEventListener('click', () => cinemaCambiaVista('ora'));
$('#cinema-vista-preferiti').addEventListener('click', () => cinemaCambiaVista('preferiti'));
$('#cinema-griglia').addEventListener('click', async (e) => {
  const btn = e.target.closest('.cinema-mini-togli');
  if (!btn) return;
  btn.disabled = true;
  try {
    const d = await api('/api/cinema/preferiti', {
      method: 'POST',
      body: { id: Number(btn.dataset.id), preferito: false },
    });
    disegnaCinema(d);
    toast('Tolto dai preferiti');
  } catch (err) {
    toast(err.message || 'Non riesco a salvare il preferito.');
  }
});

$('#cinema-aggiorna').addEventListener('click', async () => {
  const btn = $('#cinema-aggiorna');
  btn.disabled = true;
  btn.textContent = 'Aggiorno…';
  try {
    const d = await api('/api/cinema/aggiorna', { method: 'POST' });
    disegnaCinema(d);
    if (!(d.aggiornati && d.aggiornati.cinema)) toast('Niente di nuovo: la fonte non ha risposto.');
  } catch (e) {
    toast(e.message || 'Aggiornamento non riuscito.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Aggiorna';
  }
});

/* ---------- PIANO ---------- */
let planCache = [];
async function renderPlan() {
  const days = [...Array(7)].map((_, i) => addDays(weekStart, i));
  $('#week-label').textContent = `${fmtDay(days[0])} – ${fmtDay(days[6])}`;
  const plan = await api(`/api/plan?start=${iso(days[0])}&end=${iso(days[6])}`);
  planCache = plan;
  const today = iso(new Date());

  $('#plan-grid').innerHTML = days.map((d) => {
    const key = iso(d);
    const cells = MEALS.map((m) => {
      const entry = plan.find((p) => p.date === key && p.meal === m);
      if (!entry) {
        return `<div class="slot" data-date="${key}" data-meal="${m}">
             <span class="meal">${m}</span><span class="rname">+ aggiungi</span></div>`;
      }
      const bad = entry.conflicts && entry.conflicts.length;
      return `<div class="slot filled ${bad ? 'unsafe' : ''}" data-id="${entry.id}" data-recipe="${entry.recipe_id}" title="${bad ? `Attenzione: ${esc(entry.conflicts.join(', '))}` : 'Clicca per la preparazione'}">
             <span class="meal">${m} · ${entry.servings}p</span>
             <span class="rname">${esc(entry.recipe_name)}${bad ? ' <span class="warn-icon">' + ico('warn') + '</span>' : ''}</span></div>`;
    }).join('');
    return `<div class="day ${key === today ? 'today' : ''}"><h3>${fmtDay(d)}</h3>${cells}</div>`;
  }).join('');
}

$('#plan-grid').addEventListener('click', async (e) => {
  const slot = e.target.closest('.slot');
  if (!slot) return;
  if (slot.classList.contains('filled')) {
    // cliccare il pasto mostra come si prepara; la rimozione sta nella finestra
    const entry = planCache.find((p) => String(p.id) === slot.dataset.id) || {};
    showRecipeDetail(Number(slot.dataset.recipe), {
      conflicts: entry.conflicts,
      onRemove: async () => {
        await api(`/api/plan/${slot.dataset.id}`, { method: 'DELETE' });
        toast('Pasto rimosso');
        renderPlan();
      },
    });
  } else {
    openMealPicker(slot.dataset.date, slot.dataset.meal);
  }
});

async function openMealPicker(date, meal) {
  const list = await api('/api/recipes?full=1');
  recipesCache = list;
  if (!list.length) return toast('Crea prima una ricetta');
  showModal(`Aggiungi ${meal}`, `
    <div class="field"><label>Ricetta</label>
      <select id="pick-recipe">${list.map((r) => `<option value="${r.id}">${esc(r.name)}${r.conflicts.length ? ' — allergeni' : ''}</option>`).join('')}</select>
    </div>
    <div id="pick-warn"></div>
    <div class="field"><label>Porzioni</label><input id="pick-serv" type="number" min="1" value="2"></div>
    <button class="primary" id="pick-ok">Aggiungi al piano</button>
  `);
  const warn = $('#pick-warn');
  const showWarn = () => {
    const r = list.find((x) => x.id === Number($('#pick-recipe').value));
    warn.innerHTML = r && r.conflicts.length
      ? `<div class="banner"><strong>${ico('warn')} Contiene: ${r.conflicts.map(esc).join(', ')}</strong>
           <p>Hai dichiarato queste restrizioni nel profilo. Puoi comunque aggiungerla.</p></div>`
      : '';
  };
  $('#pick-recipe').addEventListener('change', showWarn);
  showWarn();
  $('#pick-ok').addEventListener('click', async () => {
    await api('/api/plan', {
      method: 'POST',
      body: { date, meal, recipe_id: Number($('#pick-recipe').value), servings: Number($('#pick-serv').value) },
    });
    hideModal();
    toast('Aggiunto al piano');
    renderPlan();
  });
}

/* I pasti validi per il giorno: quelli scelti dall'utente, con la stessa
   definizione di riserva del Piano se `MEALS` non e' ancora arrivato. */
function pastiDelGiorno() {
  return MEALS.length ? MEALS : ['Colazione', 'Pranzo', 'Cena'];
}

/* Mette una ricetta nel piano senza tornare nella scheda Piano: si sceglie il
   giorno e il pasto, la ricetta e' gia' quella che si stava guardando (foto
   compresa). E' il verso opposto di `openMealPicker`, che sceglie la ricetta
   per un pasto vuoto. Accetta l'id o la scheda gia' in memoria. */
async function openPlanPicker(ricetta, contesto = {}) {
  const r = typeof ricetta === 'object' ? ricetta
    : recipesCache.find((x) => x.id === Number(ricetta));
  if (!r) return toast('Ricetta non trovata');
  const giorni = [...Array(7)].map((_, i) => addDays(weekStart, i));
  const oggi = iso(new Date());
  const opzioniGiorno = giorni.map((d) => {
    const k = iso(d);
    const etichetta = `${k === oggi ? 'Oggi · ' : ''}${fmtDay(d)}`;
    return `<option value="${k}" ${k === oggi ? 'selected' : ''}>${esc(etichetta)}</option>`;
  }).join('');
  const opzioniPasto = pastiDelGiorno().map((m, i) =>
    `<option value="${esc(m)}" ${i === 0 ? 'selected' : ''}>${esc(m)}</option>`).join('');
  const conflitti = contesto.conflicts || r.conflicts || [];
  showModal(`Aggiungi «${r.name}» al piano`, `
    <div class="field"><label>Giorno</label><select id="pp-day">${opzioniGiorno}</select></div>
    <div class="field"><label>Pasto</label><select id="pp-meal">${opzioniPasto}</select></div>
    <div class="field"><label>Porzioni</label>
      <input id="pp-serv" type="number" min="1" value="${Number(r.servings) || 2}"></div>
    ${conflitti.length
      ? `<div class="banner"><strong>${ico('warn')} Contiene: ${conflitti.map(esc).join(', ')}</strong>
           <p>Hai dichiarato queste restrizioni nel profilo. Puoi comunque aggiungerla.</p></div>`
      : ''}
    <div class="modal-foot">
      <button id="pp-cancel">Annulla</button>
      <button class="primary" id="pp-ok">Aggiungi al piano</button>
    </div>
  `);
  $('#pp-cancel').addEventListener('click', hideModal);
  $('#pp-ok').addEventListener('click', async () => {
    await api('/api/plan', {
      method: 'POST',
      body: { date: $('#pp-day').value, meal: $('#pp-meal').value,
              recipe_id: r.id, servings: Number($('#pp-serv').value) },
    });
    hideModal();
    toast('Aggiunto al piano');
    // il Piano puo' essere aperto dietro (dettaglio dal piano): si ridisegna.
    // Dal ricettario no, e allora una richiesta a vuoto non serve.
    if ($('#tab-plan').classList.contains('active')) renderPlan();
  });
}

$('#week-prev').addEventListener('click', () => { weekStart = addDays(weekStart, -7); renderPlan(); });
$('#week-next').addEventListener('click', () => { weekStart = addDays(weekStart, 7); renderPlan(); });
$('#week-today').addEventListener('click', () => { weekStart = startOfWeek(new Date()); renderPlan(); });

// la lista si aggiorna da sola a ogni modifica del piano: qui si va solo a
// guardarla, senza dover rigenerare nulla
$('#gen-week').addEventListener('click', () => {
  $$('#tabs button').find((b) => b.dataset.tab === 'shopping').click();
});

/* ---------- RICETTE ---------- */
// Le ricette con la foto vengono prima, quelle senza in fondo. L'elenco arriva
// gia' in ordine di nome dall'API, e `sort` in JS e' stabile: dentro i due
// gruppi l'ordine resta alfabetico. Una ricetta senza foto e' un dato incompleto
// da completare, non deve stare in mezzo a quelle pronte.
function conFotoPrima(list) {
  return [...list].sort((a, b) => (a.image ? 0 : 1) - (b.image ? 0 : 1));
}

/* Tempi e costo della ricetta.
   Il totale e' la somma di preparazione e cottura, cosi' non puo' contraddire le
   due parti. Le ricette salvate prima che i due tempi esistessero hanno solo
   `time_minutes`: si mostra quello, senza inventare una divisione che non c'e'. */
function tempiRicetta(r) {
  const prep = r.prep_minutes || 0;
  const cook = r.cook_minutes || 0;
  if (prep || cook) {
    const parti = [];
    if (prep) parti.push(`prep ${prep} min`);
    if (cook) parti.push(`cottura ${cook} min`);
    const totale = prep + cook;
    return { totale, testo: `${parti.join(' + ')} · totale ${totale} min` };
  }
  return r.time_minutes ? { totale: r.time_minutes, testo: `${r.time_minutes} min` } : null;
}

// "3,50" con la virgola: l'app e' in italiano, e il punto in mezzo a un prezzo
// si legge come separatore delle migliaia
function costoRicetta(r) {
  if (r.cost === null || r.cost === undefined || r.cost === '') return '';
  return `€ ${Number(r.cost).toFixed(2).replace('.', ',')} a porzione`;
}

async function renderRecipes() {
  const hideUnsafe = $('#pf-filter') && $('#pf-filter').checked;
  const onlyFav = $('#fav-only') && $('#fav-only').checked;
  recipesCache = await api(hideUnsafe ? '/api/recipes?full=1&safe=1' : '/api/recipes?full=1');
  const q = $('#recipe-search').value.toLowerCase();
  const list = conFotoPrima(
    recipesCache.filter((r) => r.name.toLowerCase().includes(q))
      .filter((r) => !onlyFav || r.favorite));
  $('#recipe-list').innerHTML = list.map((r) => {
    const bad = r.conflicts && r.conflicts.length;
    const tempi = tempiRicetta(r);
    const costo = costoRicetta(r);
    const allerg = r.allergens && r.allergens.length
      ? `<div class="allergens">Allergeni: ${r.allergens.map(esc).join(', ')}</div>` : '';
    const warn = bad ? `<div>${r.conflicts.map((c) => `<span class="badge">${ico('warn', 'ico-mini')} ${esc(c)}</span>`).join('')}</div>` : '';
    const stella = r.favorite ? `<span class="fav-star" title="Ricetta preferita">${ico('star')}</span>` : '';
    const foto = r.image
      ? `<figure class="card-photo" title="${esc(r.image_credit || '')}">
           <img src="/static/recipes/${encodeURIComponent(r.image)}" alt="${esc(r.name)}"
                loading="lazy" decoding="async" width="800" height="533">
         </figure>` : '';
    return `
    <div class="card ${bad ? 'unsafe' : ''}" data-recipe="${r.id}">
      ${foto}
      <h3>${esc(r.name)}${stella}</h3>
      <div class="meta">${r.servings} porzioni${tempi ? ` · ${tempi.testo}` : ''} · ${esc(r.difficulty)}</div>
      ${costo ? `<div class="costo">${costo}</div>` : ''}
      <div class="ings">${r.items.map((i) => `${esc(i.name)} ${i.quantity}${esc(i.unit)}`).join(' · ') || 'Nessun ingrediente'}</div>
      ${allerg}${warn}
      <div class="actions">
        <button class="fav-toggle ${r.favorite ? 'on' : ''}" data-fav="${r.id}" title="${r.favorite ? 'Togli dalle preferite' : 'Segna come preferita'}">${r.favorite ? ico('star') + ' Preferita' : ico('star-o') + ' Preferita'}</button>
        <button data-plan="${r.id}" title="Aggiungi questa ricetta al piano">+ Piano</button>
        <button data-open="${r.id}">Preparazione</button>
        <button data-edit="${r.id}">Modifica</button>
        <button data-del="${r.id}">Elimina</button>
      </div>
    </div>`;
  }).join('') || (onlyFav
    ? `<p>Nessuna ricetta preferita. Segnane una con <strong>${ico('star-o')} Preferita</strong>.</p>`
    : '<p>Nessuna ricetta. Creane una!</p>');
}

$('#recipe-search').addEventListener('input', renderRecipes);
// anche dal pulsante si passa dalla scelta: scriverla o cercarla online
$('#new-recipe').addEventListener('click', () => nuovaRicetta());

$('#recipe-list').addEventListener('click', async (e) => {
  const editId = e.target.dataset.edit;
  const delId = e.target.dataset.del;
  const favId = e.target.dataset.fav;
  const planId = e.target.dataset.plan;
  const openId = e.target.closest('.card')?.dataset.recipe;
  if (favId) {
    // la stella agisce sulla scheda: non deve aprire la preparazione
    const r = recipesCache.find((x) => x.id === Number(favId));
    const next = (profile.favorite_ids || []).filter((i) => i !== Number(favId));
    if (!r || !r.favorite) next.push(Number(favId));
    await saveFavorites(next);
    toast(r && r.favorite ? 'Tolta dalle preferite' : 'Aggiunta alle preferite');
    renderRecipes();
  } else if (planId) {
    // dal ricettario si mette in tavola senza tornare nel Piano: la ricetta e'
    // sotto gli occhi (foto compresa), e la si sceglie per quello che si vede
    openPlanPicker(Number(planId));
  } else if (editId) recipeForm(recipesCache.find((r) => r.id === Number(editId)));
  else if (delId) {
    if (!confirm('Eliminare la ricetta?')) return;
    await api(`/api/recipes/${delId}`, { method: 'DELETE' });
    toast('Ricetta eliminata');
    renderRecipes();
  } else if (openId) showRecipeDetail(Number(openId));
});

$('#fav-only').addEventListener('change', renderRecipes);

/* ---------- preparazione di una ricetta ---------- */

/* Spezza la preparazione in passi numerati sulle fine di frase.
   La maiuscola dopo il punto evita di troncare "180°C. Poi..." ma anche
   abbreviazioni come "es." quando la parola seguente e' minuscola. */
function passiDa(testo) {
  return String(testo || '')
    .split(/\n+/)
    .flatMap((riga) => riga.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ù])/))
    .map((p) => p.trim())
    .filter(Boolean);
}

/* Mostra la preparazione. Con `contesto` si aggiungono azioni sul pasto
   (es. rimuoverlo dal piano) accanto a quella di modifica. */
async function showRecipeDetail(rid, contesto = {}) {
  let r = recipesCache.find((x) => x.id === rid);
  if (!r || r.instructions === undefined || !r.items) r = await api(`/api/recipes/${rid}`);

  const passi = passiDa(r.instructions);
  const tempi = tempiRicetta(r);
  const costo = costoRicetta(r);
  const base = Number(r.servings) > 0 ? Number(r.servings) : 1;

  const foto = r.image
    ? `<figure class="detail-photo" title="${esc(r.image_credit || '')}">
         <img src="/static/recipes/${encodeURIComponent(r.image)}" alt="${esc(r.name)}"
              loading="lazy" decoding="async"></figure>` : '';

  const preparazione = passi.length
    ? `<ol class="steps">${passi.map((p) => `<li>${esc(p)}</li>`).join('')}</ol>`
    : `<p class="muted">Nessuna preparazione indicata. Usa <strong>Modifica</strong> per aggiungerla.</p>`;

  showModal(r.name, `
    ${foto}
    <div class="detail-meta meta">
      <span id="rd-porz-wrap">Per
        <input id="rd-porz" class="porz-input" type="number" min="1" step="1"
               value="${base}" aria-label="Numero di porzioni"> porzioni
      </span>
      ${tempi ? ` · ${tempi.testo}` : ''} · ${esc(r.difficulty)}
    </div>
    ${costo ? `<div class="detail-costo">${costo}</div>` : ''}
    <h3 class="detail-sub">Ingredienti</h3>
    <ul class="detail-ings" id="rd-ings"></ul>
    <h3 class="detail-sub">Preparazione</h3>
    ${preparazione}
    ${contesto.conflicts?.length ? `<p class="detail-unsafe">${ico('warn')} Contiene: ${contesto.conflicts.map(esc).join(', ')}</p>` : ''}
    ${r.source ? `<p class="detail-source muted">Fonte: ${esc(r.source)}</p>` : ''}
    <div class="modal-foot">
      ${contesto.onRemove ? '<button id="rd-remove">Rimuovi dal piano</button>' : ''}
      ${contesto.onRemove ? '' : '<button id="rd-plan">Aggiungi al piano</button>'}
      <button class="primary" id="rd-edit">Modifica</button>
    </div>
  `);

  // gli ingredienti si ridisegnano al cambio porzioni: la ricetta e' scritta per
  // `base`, e chi cucina per un numero diverso di persone non deve fare il conto
  const disegnaIngredienti = (porzioni) => {
    $('#rd-ings').innerHTML = r.items.map((i) =>
      `<li>${esc(i.name)} <span class="qty">${esc(qtaScalata(i.quantity, porzioni / base))}${esc(i.unit)}</span></li>`
    ).join('') || '<li class="muted">Nessun ingrediente</li>';
  };
  disegnaIngredienti(base);
  $('#rd-porz').addEventListener('input', (e) => {
    const n = Number(e.target.value);
    disegnaIngredienti(n > 0 ? n : base);
  });

  $('#rd-edit').addEventListener('click', () => recipeForm(r));
  if ($('#rd-plan')) {
    $('#rd-plan').addEventListener('click', () => openPlanPicker(r, { conflicts: contesto.conflicts }));
  }
  if (contesto.onRemove) {
    $('#rd-remove').addEventListener('click', async () => {
      hideModal();
      await contesto.onRemove();
    });
  }
}

/** Una quantita' riscalata sulle porzioni, con al massimo due decimali.
    Una quantita' non numerica (es. "q.b.") resta com'e': riscalarla non
    vorrebbe dire niente. */
function qtaScalata(quantita, fattore) {
  const n = Number(quantita);
  if (!Number.isFinite(n) || quantita === '' || quantita === null || quantita === undefined) return quantita;
  if (fattore === 1) return quantita;
  return String(Math.round(n * fattore * 100) / 100);
}

/* Foto disponibili in static/recipes/, caricate all'avvio. */
let photoFiles = [];
function photoOptions(selezionata) {
  const opts = ['<option value="">Nessuna foto</option>'];
  for (const f of photoFiles) {
    opts.push(`<option value="${esc(f)}" ${f === selezionata ? 'selected' : ''}>${esc(f)}</option>`);
  }
  // la foto della ricetta puo' non essere piu' sul disco: va comunque mostrata
  if (selezionata && !photoFiles.includes(selezionata)) {
    opts.push(`<option value="${esc(selezionata)}" selected>${esc(selezionata)}</option>`);
  }
  return opts.join('');
}

/** Prima di aprire il modulo di una ricetta nuova, chiede come farla.

    Scrivere una ricetta a mano e farsela cercare online sono due strade diverse,
    e il modulo è identico: senza questa domanda l'app imboccherebbe sempre la
    prima, anche a chi aveva in mente la seconda. La domanda arriva sia dal
    pulsante «+ Nuova ricetta», che è il caso in cui il nome è già noto.
*/
function nuovaRicetta(nomeIniziale, ingredientiIniziali) {
  const nome = (nomeIniziale || '').trim();
  const ingredienti = ingredientiIniziali || [];
  showModal('Nuova ricetta', `
    <p class="hint">${nome ? `«${esc(nome)}»: come vuoi farla?` : 'Come vuoi farla?'}</p>
    ${ingredienti.length ? `<p class="hint">Gli ingredienti che hai detto sono già
      nel modulo: ${ingredienti.map((i) => esc(i.name)).join(', ')}.</p>` : ''}
    <div class="modal-foot">
      <button id="ric-scrivi">${ico('pencil')} La scrivo io</button>
      <button id="ric-cerca" class="primary">${ico('search')} Cercala online</button>
    </div>
  `);
  // scrivendola a mano si ritrovano le dosi appena dette; cercandola online no,
  // perché gli ingredienti arrivano dal sito e sostituirebbero quelli
  $('#ric-scrivi').addEventListener('click', () => recipeForm(null, nome, ingredienti));
  $('#ric-cerca').addEventListener('click', () => cercaRicettaOnline(nome));
}

/** Cerca una ricetta online e, scelta quella giusta, apre il modulo compilato.

    Il modulo resta il passaggio obbligato: la ricetta trovata arriva scritta nei
    campi, ma e' l'utente a salvarla. I dati di un altro sito entrano cosi' in
    archivio solo dopo un'occhiata, e le dosi storte si correggono prima che
    finiscano in dispensa. */
function cercaRicettaOnline(nomeIniziale) {
  showModal('Cercala online', `
    <div class="field"><label>Cosa cerco</label>
      <div class="row">
        <input id="ric-q" value="${esc(nomeIniziale || '')}" placeholder="per esempio carbonara">
        <button id="ric-cerca-avvia" class="primary">Cerca</button>
      </div>
      <p class="hint">Le ricette arrivano da un sito esterno. Dosi e passi li
      riporta il sito: controllali prima di salvare.</p>
    </div>
    <div id="ric-risultati"></div>
  `);
  $('#ric-cerca-avvia').addEventListener('click', () => avviaRicercaRicetta());
  $('#ric-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') avviaRicercaRicetta(); });
  if (nomeIniziale) avviaRicercaRicetta();
}

async function avviaRicercaRicetta() {
  const q = $('#ric-q').value.trim();
  const box = $('#ric-risultati');
  if (!q) return toast('Scrivi cosa cercare');
  box.innerHTML = '<p class="hint">Cerco…</p>';
  try {
    const d = await api(`/api/ricette/cerca?q=${encodeURIComponent(q)}`);
    if (!d.risultati.length) {
      box.innerHTML = `<p class="hint">Nessuna ricetta trovata per «${esc(q)}».</p>`;
      return;
    }
    box.innerHTML = `<div class="ric-trovate">${d.risultati.map((r, i) => `
      <button class="ric-trovata" data-i="${i}">
        <span>${esc(r.titolo)}</span><span class="ric-fonte">${esc(d.sito)}</span>
      </button>`).join('')}</div>`;
    $$('.ric-trovata', box).forEach((b) => b.addEventListener('click', () =>
      importaRicetta(d.risultati[Number(b.dataset.i)].url)));
  } catch (err) {
    box.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
  }
}

async function importaRicetta(url) {
  const box = $('#ric-risultati');
  box.innerHTML = '<p class="hint">Leggo la ricetta…</p>';
  try {
    const r = await api(`/api/ricette/importa?url=${encodeURIComponent(url)}`);
    recipeForm(null, r.name);
    // i campi del modulo appena aperto si riempiono con quello che il sito dice
    $('#r-serv').value = r.servings || 2;
    $('#r-time').value = r.time_minutes ?? '';
    $('#r-instr').value = r.instructions || '';
    $('#r-source').textContent = r.source || '';
    $('#r-source-field').hidden = !r.source;
    const rows = $('#ing-rows');
    rows.innerHTML = '';
    (r.items.length ? r.items : [{}]).forEach((it) => {
      const div = document.createElement('div');
      div.className = 'ing-row';
      div.innerHTML = `<input placeholder="Ingrediente" value="${esc(it.name || '')}" list="ingredient-list">
        <input type="number" step="0.1" placeholder="Qtà" value="${it.quantity ?? ''}">
        <input placeholder="Unità" value="${esc(it.unit || 'pz')}" list="unit-list">`;
      rows.appendChild(div);
    });
    toast('Ricetta importata: controllala e salva');
  } catch (err) {
    toast(err.message);
    box.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
  }
}

function recipeForm(recipe, nomeIniziale, ingredientiIniziali) {
  const r = recipe || { name: nomeIniziale || '', servings: 2, time_minutes: '', prep_minutes: '', cook_minutes: '', cost: '', difficulty: 'facile', instructions: '', items: ingredientiIniziali || [] };
  showModal(recipe ? 'Modifica ricetta' : 'Nuova ricetta', `
    <div class="field"><label>Nome</label><input id="r-name" value="${esc(r.name)}"></div>
    <div class="row" style="margin-bottom:12px">
      <input id="r-serv" type="number" min="1" value="${r.servings}" title="Porzioni">
      <select id="r-diff">${['facile', 'media', 'difficile'].map((d) => `<option ${d === r.difficulty ? 'selected' : ''}>${d}</option>`).join('')}</select>
    </div>
    <div class="field">
      <label>Tempi e costo</label>
      <div class="row">
        <input id="r-prep" type="number" min="0" value="${r.prep_minutes ?? ''}" placeholder="Preparazione (min)" title="Tempo di preparazione in minuti">
        <input id="r-cook" type="number" min="0" value="${r.cook_minutes ?? ''}" placeholder="Cottura (min)" title="Tempo di cottura in minuti">
        <input id="r-cost" type="number" min="0" step="0.01" value="${r.cost ?? ''}" placeholder="€ a porzione" title="Costo indicativo per porzione">
      </div>
      <div class="muted" id="r-tempo-tot" hidden></div>
      <div class="muted" id="r-time-legacy" ${recipe && !recipe.prep_minutes && !recipe.cook_minutes && r.time_minutes ? '' : 'hidden'}>
        Tempo totale salvato in precedenza: ${r.time_minutes ?? ''} min
        <input id="r-time" type="hidden" value="${r.time_minutes ?? ''}">
      </div>
    </div>
    <div class="field"><label>Ingredienti</label><div id="ing-rows"></div>
      <button id="ing-add">+ ingrediente</button></div>
    <div class="field"><label>Preparazione</label><textarea id="r-instr">${esc(r.instructions)}</textarea></div>
    <div class="field">
      <label>Foto (facoltativa)</label>
      <div class="photo-field">
        <img id="r-photo-preview" alt="" ${r.image ? `src="/static/recipes/${encodeURIComponent(r.image)}"` : 'hidden'}>
        <div class="photo-controls">
          <select id="r-photo">${photoOptions(r.image)}</select>
          <input id="r-photo-credit" placeholder="Credito (autore, licenza, fonte)"
                 value="${esc(r.image_credit || '')}">
          <button id="r-photo-clear" ${r.image ? '' : 'hidden'}>Togli la foto</button>
        </div>
      </div>
    </div>
    <div class="field" id="r-source-field" ${r.source ? '' : 'hidden'}>
      <label>Fonte</label>
      <div class="muted" id="r-source">${esc(r.source || '')}</div>
    </div>
    <div class="modal-foot"><button class="primary" id="r-save">Salva</button></div>
  `);

  const rowsBox = $('#ing-rows');
  const addRow = (it = { name: '', quantity: '', unit: 'pz' }) => {
    const div = document.createElement('div');
    div.className = 'ing-row';
    // gli ingredienti scritti a mano possono non avere unità ("4 uova"): il campo
    // vuoto verrebbe scritto "null" e l'utente vedrebbe un valore inventato
    div.innerHTML = `<input placeholder="Ingrediente" value="${esc(it.name || '')}" list="ingredient-list">
      <input type="number" step="0.1" placeholder="Qtà" value="${it.quantity ?? ''}">
      <input placeholder="Unità" value="${esc(it.unit || 'pz')}" list="unit-list">`;
    rowsBox.appendChild(div);
  };
  (r.items.length ? r.items : [{}]).forEach(addRow);
  $('#ing-add').addEventListener('click', () => addRow());

  // anteprima della foto: si aggiorna scegliendo dal menu o togliendola
  const preview = $('#r-photo-preview');
  const creditBox = $('#r-photo-credit');
  const clearBtn = $('#r-photo-clear');
  const aggiornaFoto = () => {
    const scelta = $('#r-photo').value;
    if (scelta) {
      preview.src = `/static/recipes/${encodeURIComponent(scelta)}`;
      preview.hidden = false;
      clearBtn.hidden = false;
    } else {
      preview.removeAttribute('src');
      preview.hidden = true;
      clearBtn.hidden = true;
    }
  };
  $('#r-photo').addEventListener('change', aggiornaFoto);
  clearBtn.addEventListener('click', () => {
    $('#r-photo').value = '';
    creditBox.value = '';
    aggiornaFoto();
  });

  // totale dal vivo: si vede subito se i due tempi sommano a quello che si
  // pensava, senza doverlo calcolare a mente mentre si compila
  const totaleBox = $('#r-tempo-tot');
  const aggiornaTotale = () => {
    const prep = Number($('#r-prep').value) || 0;
    const cook = Number($('#r-cook').value) || 0;
    if (prep || cook) {
      totaleBox.textContent = `Totale: ${prep + cook} min`;
      totaleBox.hidden = false;
    } else {
      totaleBox.hidden = true;
    }
  };
  $('#r-prep').addEventListener('input', aggiornaTotale);
  $('#r-cook').addEventListener('input', aggiornaTotale);
  aggiornaTotale();

  $('#r-save').addEventListener('click', async () => {
    const items = $$('.ing-row', rowsBox).map((row) => {
      const [n, q, u] = $$('input', row);
      return { name: n.value.trim(), quantity: Number(q.value) || 0, unit: u.value.trim() || 'pz' };
    }).filter((i) => i.name);
    const prep = $('#r-prep').value ? Number($('#r-prep').value) : null;
    const cook = $('#r-cook').value ? Number($('#r-cook').value) : null;
    // il totale vecchio resta finche' non si indicano i due tempi: azzerarlo
    // significherebbe perdere un dato che l'utente non ha mai toccato
    const legacy = (prep || cook) ? null : ($('#r-time').value ? Number($('#r-time').value) : null);
    const body = {
      name: $('#r-name').value.trim(),
      servings: Number($('#r-serv').value) || 2,
      time_minutes: legacy,
      prep_minutes: prep,
      cook_minutes: cook,
      cost: $('#r-cost').value === '' ? null : Number($('#r-cost').value),
      difficulty: $('#r-diff').value,
      instructions: $('#r-instr').value,
      image: $('#r-photo').value,
      image_credit: $('#r-photo-credit').value.trim(),
      source: $('#r-source').textContent.trim(),
      items,
    };
    if (!body.name) return toast('Il nome è obbligatorio');
    try {
      await api(recipe ? `/api/recipes/${recipe.id}` : '/api/recipes',
        { method: recipe ? 'PUT' : 'POST', body });
      hideModal();
      toast('Ricetta salvata');
      renderRecipes();
      loadIngredientsDatalist();
    } catch (err) { toast(err.message); }
  });
}

/* ---------- DISPENSA ---------- */

/* Icone degli alimenti.
   Un'icona dice a colpo d'occhio di cosa si tratta: in una lista lunga si
   riconosce "farina" dal simbolo prima ancora di leggerlo. Non c'e' un'icona
   per ogni alimento possibile, quindi si cerca per parola e si ripiega sulla
   categoria: meglio l'icona della categoria che nessuna icona.
   Le icone sono i disegni dello sprite (`#i-*`), non emoji: l'emoji arriva a
   colori dal sistema e in una tavolozza di soli grigi stonerebbe.
   Le voci sono in minuscolo e l'ordine conta: "olio di semi" deve trovare
   "olio" prima di "semi". */
const ICONE_CATEGORIA = {
  'Frutta e Verdura': 'verdura',
  'Carne e Pesce': 'carne',
  'Latticini': 'latticini',
  'Dispensa': 'barattolo',
  'Pane e Cereali': 'cereali',
  'Bevande': 'bevande',
  'Dolci': 'dolci',
  'Surgelati': 'surgelati',
  'Altro': 'scatola',
};

const ICONE_PAROLA = [
  ['farina', 'cereali'], ['pasta', 'cereali'], ['spaghett', 'cereali'], ['lasagn', 'cereali'],
  ['penne', 'cereali'], ['rigaton', 'cereali'], ['fusill', 'cereali'], ['tagliatell', 'cereali'],
  ['riso', 'cereali'], ['risotto', 'cereali'], ['pane', 'cereali'], ['pancarr', 'cereali'],
  ['grissin', 'cereali'], ['cracker', 'cereali'], ['polenta', 'cereali'], ['mais', 'cereali'],
  ['pomodor', 'verdura'], ['passata', 'verdura'], ['pelati', 'verdura'], ['concentrat', 'barattolo'],
  ['aglio', 'verdura'], ['cipoll', 'verdura'], ['scalogn', 'verdura'], ['patat', 'verdura'],
  ['carota', 'verdura'], ['zucchin', 'verdura'], ['cetriol', 'verdura'], ['melanzan', 'verdura'],
  ['peperon', 'verdura'], ['insalat', 'verdura'], ['spinac', 'verdura'], ['verz', 'verdura'],
  ['cavol', 'verdura'], ['broccol', 'verdura'], ['fungh', 'verdura'], ['limon', 'frutta'],
  ['arancia', 'frutta'], ['mela', 'frutta'], ['pera', 'frutta'], ['banan', 'frutta'],
  ['fragol', 'frutta'], ['uva', 'frutta'], ['pesca', 'frutta'], ['anguria', 'frutta'],
  ['basilic', 'verdura'], ['prezzemol', 'verdura'], ['rosmarin', 'verdura'], ['salvia', 'verdura'],
  ['timo', 'verdura'], ['origano', 'verdura'], ['menta', 'verdura'], ['alloro', 'verdura'],
  ['olio', 'barattolo'], ['oliv', 'barattolo'], ['aceto', 'barattolo'],
  ['sale', 'spezie'], ['pepe', 'spezie'], ['spezi', 'spezie'], ['curcuma', 'spezie'],
  ['zenzero', 'spezie'], ['noce moscata', 'spezie'], ['zafferan', 'spezie'],
  ['zuccher', 'barattolo'], ['miele', 'barattolo'], ['marmellat', 'barattolo'], ['confettur', 'barattolo'],
  ['cioccolat', 'dolci'], ['cacao', 'dolci'], ['biscott', 'dolci'], ['dolc', 'dolci'],
  ['torta', 'dolci'], ['lievit', 'cereali'],
  ['uov', 'latticini'], ['latte', 'latticini'], ['burro', 'latticini'], ['panna', 'latticini'],
  ['yogurt', 'latticini'], ['formagg', 'latticini'], ['parmigian', 'latticini'], ['pecorin', 'latticini'],
  ['mozzarell', 'latticini'], ['ricott', 'latticini'], ['gorgonzol', 'latticini'], ['grana', 'latticini'],
  ['manzo', 'carne'], ['macinat', 'carne'], ['carne', 'carne'], ['pollo', 'carne'],
  ['tacchino', 'carne'], ['salsicc', 'carne'], ['guancial', 'carne'], ['pancett', 'carne'],
  ['prosciutt', 'carne'], ['salame', 'carne'], ['speck', 'carne'], ['bresaol', 'carne'],
  ['pesce', 'pesce'], ['tonno', 'pesce'], ['salmone', 'pesce'], ['merluzz', 'pesce'],
  ['gamber', 'pesce'], ['vongol', 'pesce'], ['cozze', 'pesce'], ['calamar', 'pesce'],
  ['brodo', 'barattolo'], ['legum', 'barattolo'], ['fagiol', 'barattolo'], ['ceci', 'barattolo'],
  ['lenticch', 'barattolo'], ['pisell', 'verdura'], ['frutta secca', 'barattolo'], ['mandorl', 'barattolo'],
  ['noci', 'barattolo'], ['nocciol', 'barattolo'], ['arachid', 'barattolo'], ['pinol', 'barattolo'],
  ['acqua', 'bevande'], ['vino', 'bevande'], ['birra', 'bevande'], ['succo', 'bevande'],
  ['caffe', 'bevande'], ['caffè', 'bevande'], ['tisana', 'bevande'],
  ['gelato', 'surgelati'], ['surgelat', 'surgelati'],
  ['sapone', 'pulizia'], ['deter', 'pulizia'], ['candeggina', 'pulizia'],
  ['shampoo', 'pulizia'], ['spugna', 'pulizia'], ['carta igienic', 'pulizia'],
  ['scotch', 'ferramenta'], ['pile', 'ferramenta'], ['lampadin', 'ferramenta'], ['candela', 'ferramenta'],
  ['irrigator', 'ferramenta'], ['attrez', 'ferramenta'], ['vite', 'ferramenta'], ['chiod', 'ferramenta'],
];

/* Parole che valgono solo da sole, mai dentro un'altra.
   "te" sta dentro "de-te-rsivo" e "de-te-rgente": cercandolo come parte di una
   parola, il detersivo prendeva l'icona della tazza di te'. Da sole invece
   servono: "te" e "te nero" sono bevande. Qui la ricerca e' sulla parola intera,
   tutto il resto sulla parte di parola ("pomodor" trova "pomodori"). */
const ICONE_PAROLA_INTERA = ['te', 'tè', 'the'].map(
  (p) => [new RegExp(`(^|[^a-zàèéìòù])${p}([^a-zàèéìòù]|$)`, 'i'), 'bevande'],
);

/** La chiave dell'icona di un alimento: per parola del nome, altrimenti per
    categoria. La chiave si stampa come `#i-<chiave>` (vedi `iconaAlimento`). */
function chiaveIconaAlimento(nome, categoria) {
  const n = (nome || '').toLowerCase();
  // prima le parole che valgono da sole, poi quelle che valgono anche in parte
  for (const [espressione, icona] of ICONE_PAROLA_INTERA) {
    if (espressione.test(n)) return icona;
  }
  for (const [parola, icona] of ICONE_PAROLA) {
    if (n.includes(parola)) return icona;
  }
  return ICONE_CATEGORIA[categoria] || 'scatola';
}

/** L'icona di un alimento, gia' come SVG dello sprite. */
function iconaAlimento(nome, categoria) {
  return ico(chiaveIconaAlimento(nome, categoria), 'ico-alimento');
}

let pantryCache = [];
async function renderPantry() {
  pantryCache = await api('/api/pantry');
  renderPantryTable();
  renderSuggerimenti();
}

/* Quanto manca alla scadenza, in parole e con un colore.
   Vuoto vuol dire "non lo so", non "non scade": non si mostra niente invece di
   inventare una data. Il rosso e' per quello che e' scaduto, l'ambra per quello
   che scade entro pochi giorni — le due cose che richiedono una decisione. */
function statoScadenza(expiresAt) {
  if (!expiresAt) return { testo: '—', classe: 'scad-niente' };
  const oggi = new Date();
  oggi.setHours(0, 0, 0, 0);
  const quando = new Date(expiresAt + 'T00:00:00');
  const giorni = Math.round((quando - oggi) / 86400000);
  if (giorni < 0) return { testo: giorni === -1 ? 'scaduto ieri' : `scaduto da ${-giorni} gg`, classe: 'scad-oltre' };
  if (giorni === 0) return { testo: 'scade oggi', classe: 'scad-vicino' };
  if (giorni <= 3) return { testo: `fra ${giorni} ${giorni === 1 ? 'giorno' : 'giorni'}`, classe: 'scad-vicino' };
  return { testo: expiresAt.slice(5).split('-').reverse().join('/'), classe: 'scad-lontano' };
}

// il filtro e' locale: non deve rifare la richiesta dei suggerimenti, che non
// dipendono da cosa si sta cercando
function renderPantryTable() {
  const q = $('#pantry-search').value.toLowerCase();
  const list = pantryCache.filter((i) => i.name.toLowerCase().includes(q));
  $('#pantry-table tbody').innerHTML = list.map((i) => {
    const scad = statoScadenza(i.expires_at);
    return `
    <tr>
      <td data-label="Ingrediente">
        <span class="riga-alimento">
          <span class="icona-alimento" aria-hidden="true">${iconaAlimento(i.name, i.category)}</span>
          <span class="nome-alimento">${esc(i.name)}</span>
        </span>
      </td>
      <td data-label="Categoria">${esc(i.category)}</td>
      <td data-label="Quantità"><input type="number" step="0.1" value="${i.quantity}" data-qty="${i.id}" class="qty-cell"> ${esc(i.unit)}</td>
      <td data-label="Scade" class="scad-cell">
        <input type="date" value="${esc(i.expires_at || '')}" data-scad="${i.id}"
               class="date-cell ${scad.classe}" title="${esc(scad.testo)}"
               aria-label="Scadenza di ${esc(i.name)}">
        <span class="scad-testo ${scad.classe}">${esc(scad.testo)}</span>
      </td>
      <td><button data-del="${i.id}" title="Togli dalla dispensa" aria-label="Togli ${esc(i.name)} dalla dispensa">${ico('trash')}</button></td>
    </tr>`;
  }).join('') || '<tr><td colspan="5">Dispensa vuota</td></tr>';
}

/* Suggerimenti sotto l'elenco: cosa si puo' cucinare con quello che c'e'.
   Il calcolo sta sul server (modulo dispensa.py) perche' il filtro allergie e'
   una regola, non una preferenza: un suggerimento sbagliato non deve dipendere
   da cosa il browser decide di mostrare. */
async function renderSuggerimenti() {
  const box = $('#pantry-suggerimenti');
  if (!box) return;
  let dati;
  try {
    dati = await api('/api/pantry/suggerimenti');
  } catch (e) {
    box.innerHTML = '';
    return;
  }
  if (!dati.suggerimenti.length) {
    // Il riquadro non c'e' e basta: sembra che la funzione non esista. Con la
    // dispensa vuota si dice cosa fare, perche' e' li' che si parte.
    box.innerHTML = dati.dispensa === 0
      ? `<h3 class="sug-title">Con quello che hai in dispensa</h3>
         <p class="sug-vuoto">Aggiungi qualche ingrediente qui sopra: i
         suggerimenti su cosa cucinare compaiono da soli.</p>`
      : '';
    return;
  }
  const schede = dati.suggerimenti.map((s) => {
    const stato = s.pronta
      ? `<span class="sug-pronta">${ico('check', 'ico-mini')} hai tutto</span>`
      : `<span class="sug-manca">${s.mancanti === 1
          ? `manca 1 ingrediente su ${s.totale}`
          : `mancano ${s.mancanti} ingredienti su ${s.totale}`}</span>`;
    // la lista e' troncata a MAX_NOMI dal server: senza il resto sembrerebbe
    // completa, e l'utente crederebbe di dover comprare solo quelli
    const altri = s.mancanti - s.mancano.length;
    const mancano = s.pronta ? ''
      : `<div class="sug-mancano">Senza: ${s.mancano.map(esc).join(', ')}` +
        `${altri > 0 ? ` e altri ${altri}` : ''}</div>`;
    // chi consuma scorte in scadenza: e' il motivo per cui sta in cima
    const scade = (s.scadono && s.scadono.length)
      ? `<div class="sug-scade">${ico('clock', 'ico-mini')} Da consumare: ${s.scadono.map(esc).join(', ')}</div>`
      : '';
    return `
      <div class="sug-card" data-recipe="${s.id}">
        <h4>${esc(s.name)}</h4>
        <div class="sug-meta">${stato}${s.time_minutes ? ` · ${s.time_minutes} min` : ''}</div>
        ${scade}
        ${mancano}
      </div>`;
  }).join('');
  box.innerHTML = `
    <h3 class="sug-title">Con quello che hai in dispensa</h3>
    <div class="sug-grid">${schede}</div>`;
}

$('#pantry-suggerimenti').addEventListener('click', (e) => {
  const card = e.target.closest('.sug-card');
  if (card) showRecipeDetail(Number(card.dataset.recipe));
});

$('#pantry-search').addEventListener('input', renderPantryTable);

$('#pantry-table').addEventListener('change', async (e) => {
  const id = e.target.dataset.qty;
  if (id) {
    await api(`/api/pantry/${id}`, { method: 'PATCH', body: { quantity: Number(e.target.value) } });
    toast('Aggiornato');
    // cambiando una quantita' cambia cosa risulta coperto: i suggerimenti seguono
    renderSuggerimenti();
    return;
  }
  const sid = e.target.dataset.scad;
  if (sid) {
    // vuoto vuol dire "togli la scadenza": il campo c'e' sempre, e mandarlo
    // vuoto la cancella invece di lasciare la data vecchia
    await api(`/api/pantry/${sid}`, { method: 'PATCH', body: { expires_at: e.target.value } });
    renderPantry();
  }
});
$('#pantry-table').addEventListener('click', async (e) => {
  const id = e.target.dataset.del;
  if (id) { await api(`/api/pantry/${id}`, { method: 'DELETE' }); renderPantry(); }
});

$('#pantry-add').addEventListener('click', async () => {
  const name = $('#pantry-name').value.trim();
  if (!name) return toast('Inserisci un ingrediente');
  await api('/api/pantry', {
    method: 'POST',
    body: {
      name,
      quantity: Number($('#pantry-qty').value) || 0,
      unit: $('#pantry-unit').value.trim() || 'pz',
      expires_at: $('#pantry-scade').value || null,
    },
  });
  $('#pantry-name').value = '';
  $('#pantry-scade').value = '';
  toast('Aggiunto alla dispensa');
  renderPantry();
  loadIngredientsDatalist();
});

/* ---------- SPESA ---------- */
/**
 * Giacenza in dispensa per una voce di lista, o '' se non c'è.
 * La quantità in lista è già al netto della dispensa: qui si dichiara solo
 * quanto c'è in casa, senza suggerire di saltare l'acquisto.
 */
function pantryNote(pantry) {
  if (!pantry) return '';
  const qty = `${pantry.quantity} ${esc(pantry.unit)}`;
  return `<span class="pantry-note" title="Sottratta dalla quantità da comprare">` +
         `in dispensa: ${qty}</span>`;
}

/* giorno della spesa: null = tutti, altrimenti 'aaaa-mm-gg' */
let shopDay = null;
let shopItems = [];

async function renderShopping() {
  // si carica sempre la lista completa: i giorni noti servono a costruire i
  // pulsanti, e filtrando lato server gli altri giorni sparirebbero dal filtro
  shopItems = await api('/api/shopping');
  renderShopDays();
  const items = shopItems.filter((i) => visibleInDay(i));
  const groups = {};
  items.forEach((i) => (groups[i.category] = groups[i.category] || []).push(i));
  $('#shop-list').innerHTML = Object.entries(groups).map(([cat, list]) => `
    <div class="shop-group">
      <h3>${esc(cat)}</h3>
      ${list.map((i) => `
        <div class="shop-item ${i.checked ? 'done' : ''}">
          <input type="checkbox" data-check="${i.id}" ${i.checked ? 'checked' : ''}>
          <span class="name">${esc(i.name)}${pantryNote(i.pantry)}${dayNote(i)}</span>
          <span class="qty">${esc(itemQty(i))}</span>
          <button data-del="${i.id}" title="Togli dalla lista" aria-label="Togli ${esc(i.name)}">${ico('trash')}</button>
        </div>`).join('')}
    </div>`).join('') || `<p>${shopDay
      ? 'Niente da comprare per questo giorno.'
      : 'Lista vuota. Generala dal piano settimanale o aggiungi voci manualmente.'}</p>`;
  renderPerishHint(items);
}

/* una voce è del giorno se ha una quota in quel giorno; le voci aggiunte a mano,
   che non hanno giorni, restano sempre in elenco */
function visibleInDay(i) {
  if (!shopDay) return true;
  if (!i.days || !i.days.length) return true;
  return i.days.some((d) => d.date === shopDay);
}

function dayQtyOf(i) {
  return (i.days || []).find((d) => d.date === shopDay);
}

/* nel filtro per giorno mostra la quota di quel giorno, se nota */
function itemQty(i) {
  const d = shopDay ? dayQtyOf(i) : null;
  if (d) return `${d.quantity} ${d.unit}`;
  return `${i.quantity} ${i.unit}`;
}

/* in quale giorno serve la voce: con più giorni mostra il primo e quanti sono */
function dayNote(i) {
  if (shopDay || !i.days || !i.days.length) return '';
  const primo = dayShort(i.days[0].date);
  const testo = i.days.length === 1
    ? `serve ${primo}`
    : `serve ${primo} +${i.days.length - 1}`;
  const titolo = i.days.map((d) => `${dayShort(d.date)}: ${d.quantity} ${d.unit}`).join('\n');
  return `<span class="day-note" title="${esc(titolo)}">${esc(testo)}</span>`;
}

function dayShort(iso) {
  const [a, m, g] = iso.split('-').map(Number);
  return new Date(a, m - 1, g).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric' });
}

/* giorni che compaiono nella lista, per offrire solo quelli utili */
function renderShopDays() {
  const giorni = new Set();
  shopItems.forEach((i) => (i.days || []).forEach((d) => giorni.add(d.date)));
  const elenco = [...giorni].sort();
  if (!elenco.length) { $('#shop-days').innerHTML = ''; return; }
  const bottoni = [`<button data-day="" class="${shopDay ? '' : 'active'}">Tutti</button>`]
    .concat(elenco.map((g) =>
      `<button data-day="${g}" class="${shopDay === g ? 'active' : ''}">${esc(dayShort(g))}</button>`));
  $('#shop-days').innerHTML = bottoni.join('');
}

/* avviso sui freschi: comprare in anticipo li fa deperire */
function renderPerishHint(items) {
  const freschi = items.filter((i) => i.perishable && !i.checked);
  const hint = $('#shop-hint');
  if (!freschi.length) { hint.hidden = true; return; }
  hint.hidden = false;
  hint.textContent = shopDay
    ? `${ico('surgelati', 'ico-mini')} ${freschi.length} voci deperibili in questo giorno: comprale il giorno stesso se puoi.`
    : `${ico('surgelati', 'ico-mini')} ${freschi.length} voci deperibili (frutta e verdura, carne e pesce, latticini): ` +
      `comprale più vicino al giorno in cui servono, non tutte a inizio settimana.`;
}

$('#shop-days').addEventListener('click', (e) => {
  const g = e.target.dataset.day;
  if (g === undefined) return;
  shopDay = g || null;
  renderShopping();
});

$('#shop-list').addEventListener('click', async (e) => {
  const cid = e.target.dataset.check;
  const did = e.target.dataset.del;
  if (cid) { await api(`/api/shopping/${cid}`, { method: 'PATCH', body: { checked: e.target.checked } }); renderShopping(); }
  if (did) { await api(`/api/shopping/${did}`, { method: 'DELETE' }); renderShopping(); }
});

$('#shop-clear').addEventListener('click', async () => {
  await api('/api/shopping/clear-checked', { method: 'POST' });
  toast('Spuntati rimossi');
  renderShopping();
});

$('#shop-add').addEventListener('click', async () => {
  const name = $('#shop-name').value.trim();
  if (!name) return toast('Inserisci un prodotto');
  await api('/api/shopping', {
    method: 'POST',
    body: {
      name, quantity: Number($('#shop-qty').value) || 1,
      unit: $('#shop-unit').value.trim() || 'pz', category: $('#shop-cat').value,
    },
  });
  $('#shop-name').value = '';
  toast('Aggiunto alla spesa');
  renderShopping();
  loadIngredientsDatalist();
});

/* ---------- CONDIVISIONE DELLA SPESA ----------
   La lista si compra al supermercato, spesso in due: qui si manda a chi va a
   fare la spesa. Si puo' condividere **oggi**, un giorno preciso o un intervallo
   di giorni, e in due forme: la scheda (immagine o pagina, col logo) da mandare
   in chat, o il testo semplice da incollare.

   La scheda si compone **nel client**, non sul server: il carattere e la
   palette sono quelli dell'app, e il server resterebbe a comporre HTML per una
   cosa che il browser sa gia' disegnare. Il server fornisce i dati
   (`/api/shopping/condividi`), che sono le stesse voci della lista. */

/* l'intervallo scelto: {modo, giorno, dal, al}. Parte da «oggi». */
let shopShare = { modo: 'oggi', giorno: null, dal: null, al: null };

async function apriCondivisione() {
  // i giorni noti nella lista: sono le scelte piu' probabili, non tutte le date
  const giorni = [...new Set(shopItems.flatMap((i) => (i.days || []).map((d) => d.date)))].sort();
  showModal('Condividi la spesa', `
    <p class="hint">Manda la lista a chi va a fare la spesa, o salvala come immagine.</p>
    <div class="share-modi" id="share-modi" role="tablist">
      <button data-modo="oggi" class="active">Oggi</button>
      <button data-modo="giorno">Un giorno</button>
      <button data-modo="intervallo">Intervallo</button>
    </div>
    <div id="share-giorno" class="share-campo" hidden>
      <label for="share-giorno-sel">Giorno</label>
      <select id="share-giorno-sel">
        ${giorni.length ? giorni.map((g) => `<option value="${g}">${esc(dayLong(g))}</option>`).join('')
                        : '<option value="">(nessun giorno in lista)</option>'}
      </select>
    </div>
    <div id="share-intervallo" class="share-campo" hidden>
      <label>Dal <input type="date" id="share-dal"> al <input type="date" id="share-al"></label>
    </div>
    <div class="share-campo">
      <label for="share-nota">Nota (facoltativa)</label>
      <input id="share-nota" maxlength="200" placeholder="es. prendi anche il pane se c'e'">
    </div>
    <div class="modal-foot">
      <button id="share-copia">Copia testo</button>
      <button id="share-scarica">Scarica immagine</button>
      <button class="primary" id="share-invia">Condividi</button>
    </div>
  `);

  const leggi = () => {
    shopShare = {
      modo: $('#share-modi .active').dataset.modo,
      giorno: $('#share-giorno-sel') ? $('#share-giorno-sel').value : '',
      dal: $('#share-dal').value,
      al: $('#share-al').value,
    };
  };
  const aggiornaCampi = () => {
    const modo = $('#share-modi .active').dataset.modo;
    $('#share-giorno').hidden = modo !== 'giorno';
    $('#share-intervallo').hidden = modo !== 'intervallo';
  };
  aggiornaCampi();

  $('#share-modi').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-modo]');
    if (!b) return;
    $$('#share-modi button').forEach((x) => x.classList.toggle('active', x === b));
    aggiornaCampi();
  });

  const url = () => {
    leggi();
    const q = new URLSearchParams();
    if (shopShare.modo === 'giorno' && shopShare.giorno) q.set('giorno', shopShare.giorno);
    if (shopShare.modo === 'intervallo' && shopShare.dal) {
      q.set('dal', shopShare.dal);
      if (shopShare.al) q.set('al', shopShare.al);
    }
    const nota = $('#share-nota').value.trim();
    if (nota) q.set('nota', nota);
    const s = q.toString();
    return '/api/shopping/condividi' + (s ? `?${s}` : '');
  };

  const carica = async () => {
    try {
      return await api(url());
    } catch (err) {
      toast(err.message);
      return null;
    }
  };

  $('#share-copia').addEventListener('click', async () => {
    const d = await carica();
    if (!d) return;
    try {
      await navigator.clipboard.writeText(d.testo);
      toast('Lista copiata');
    } catch {
      // senza clipboard (o senza HTTPS) si mostra il testo: si puo' selezionare
      showModal('Lista della spesa', `<textarea class="share-testo" readonly>${esc(d.testo)}</textarea>`);
    }
  });

  $('#share-scarica').addEventListener('click', async () => {
    const d = await carica();
    if (d) await scaricaScheda(d);
  });

  $('#share-invia').addEventListener('click', async () => {
    const d = await carica();
    if (d) await inviaScheda(d);
  });
}

/** La data per esteso: «martedì 6 ottobre». */
function dayLong(iso) {
  const [a, m, g] = iso.split('-').map(Number);
  return new Date(a, m - 1, g).toLocaleDateString('it-IT',
    { weekday: 'long', day: 'numeric', month: 'long' });
}

/** L'HTML della scheda: una pagina autonoma, col logo dell'app e la palette.

    E' la stessa scheda per lo scaricamento e per la condivisione: una sola
    costruzione, quindi non possono divergere. Il carattere e i colori sono
    quelli dell'app (Helvetica e la palette «mare»). */
function schedaSpesaHtml(d) {
  const gruppi = d.gruppi.map((g) => `
    <section class="gruppo">
      <h3>${esc(g.categoria)}</h3>
      <ul>${g.voci.map((v) => {
        const q = v.quota || { quantity: v.quantity, unit: v.unit };
        return `<li><span class="box"></span>
          <span class="nome">${esc(v.name)}</span>
          <span class="qta">${esc(q.quantity)} ${esc(q.unit)}</span></li>`;
      }).join('')}</ul>
    </section>`).join('');

  const nota = d.nota ? `<p class="nota">${ico('pencil', 'ico-mini')} ${esc(d.nota)}</p>` : '';
  const deperibili = d.deperibili
    ? `<p class="avviso">${ico('surgelati', 'ico-mini')} ${d.deperibili} voci deperibili: comprale il giorno stesso se puoi.</p>`
    : '';
  return `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(d.titolo)}</title>
<style>
  :root { --ink:#0e2a38; --muted:#4d6c7d; --line:#dce9ef; --accent:#0b6e8f;
          --paper:#f2f8fa; --surface:#fff; }
  * { box-sizing:border-box; }
  body { margin:0; padding:24px 16px 40px; background:linear-gradient(180deg,#cdeafb 0%,var(--paper) 240px);
         color:var(--ink); font:15px/1.5 'Helvetica Neue',Helvetica,Arial,'Liberation Sans',sans-serif; }
  .scheda { max-width:560px; margin:0 auto; background:var(--surface); border:1px solid var(--line);
            border-radius:16px; box-shadow:0 18px 40px -28px rgba(14,42,56,.4); overflow:hidden; }
  .testata { display:flex; align-items:center; gap:12px; padding:18px 20px;
             background:linear-gradient(135deg,var(--accent) 0%,#0b6e8f 55%,#17796b 100%); color:#fff; }
  .testata img { width:44px; height:44px; border-radius:11px; background:#fff; padding:3px; }
  .testata .chi { font-size:11px; letter-spacing:.16em; text-transform:uppercase; opacity:.9; }
  .testata h1 { margin:2px 0 0; font-size:21px; line-height:1.2; }
  .testata .sotto { margin:3px 0 0; font-size:12.5px; opacity:.92; }
  .corpo { padding:18px 20px 6px; }
  .nota { background:#fdf6e6; border:1px solid #f0dfb6; border-radius:10px; padding:10px 12px;
          margin:0 0 14px; font-size:14px; }
  .avviso { background:var(--paper); border-radius:10px; padding:9px 12px; margin:0 0 14px;
            font-size:13px; color:var(--muted); }
  .gruppo { margin:0 0 16px; }
  .gruppo h3 { margin:0 0 8px; font-size:11.5px; letter-spacing:.13em; text-transform:uppercase;
               color:var(--accent); border-bottom:1px solid var(--line); padding-bottom:5px; }
  .gruppo ul { list-style:none; margin:0; padding:0; }
  .gruppo li { display:flex; align-items:baseline; gap:10px; padding:6px 0; border-bottom:1px dashed var(--line); }
  .gruppo li:last-child { border-bottom:none; }
  .box { flex:0 0 auto; width:15px; height:15px; border:1.6px solid var(--accent); border-radius:4px; }
  .nome { flex:1 1 auto; }
  .qta { flex:0 0 auto; color:var(--muted); font-variant-numeric:tabular-nums; font-size:13.5px; }
  .piede { padding:14px 20px 20px; border-top:1px solid var(--line); margin-top:6px;
           display:flex; justify-content:space-between; align-items:center; color:var(--muted); font-size:12px; }
  .piede .marchio { display:flex; align-items:center; gap:7px; }
  .piede img { width:18px; height:18px; }
  .vuota { padding:30px 20px; text-align:center; color:var(--muted); }
</style>
</head>
<body>
  <div class="scheda">
    <header class="testata">
      <img src="/static/icons/icona.svg" alt="">
      <div>
        <div class="chi">Il Maggiordomo</div>
        <h1>${esc(d.titolo)}</h1>
        <p class="sotto">${esc(d.sottotitolo)}</p>
      </div>
    </header>
    <div class="corpo">
      ${nota}
      ${deperibili}
      ${d.gruppi.length ? gruppi : '<p class="vuota">Niente da comprare in questo periodo.</p>'}
    </div>
    <footer class="piede">
      <span class="marchio"><img src="/static/icons/icona.svg" alt="">Preparata da Il Maggiordomo</span>
      <span>${esc(d.totale_voci)} voci</span>
    </footer>
  </div>
</body>
</html>`;
}

/** Disegna la scheda su un canvas, per poterla scaricare o condividere come
    immagine. Si disegna a mano invece di fotografare l'HTML: un canvas si puo'
    esportare con `toBlob`, e il risultato e' identico su tutti i browser. */
function schedaSpesaCanvas(d) {
  const scala = 2;                 // nitido sugli schermi dei telefoni
  const L = 620 * scala, PAD = 34 * scala, LATO = 15 * scala;
  const gruppi = d.gruppi;
  const righe = gruppi.reduce((n, g) => n + g.voci.length + 1, 0);  // +1 = titolo gruppo
  const alt = PAD * 2 + 150 * scala + righe * 34 * scala +
              (d.nota ? 40 * scala : 0) + (d.deperibili ? 40 * scala : 0);

  const cv = document.createElement('canvas');
  cv.width = L; cv.height = alt;
  const c = cv.getContext('2d');
  const F = (peso, px) => `${peso} ${px * scala}px 'Helvetica Neue',Helvetica,Arial,sans-serif`;

  // fondo e scheda
  c.fillStyle = '#f2f8fa'; c.fillRect(0, 0, L, alt);
  c.fillStyle = '#ffffff';
  const r = 22 * scala, m = 16 * scala, w = L - m * 2, h = alt - m * 2;
  c.beginPath();
  c.moveTo(m + r, m); c.arcTo(m + w, m, m + w, m + h, r);
  c.arcTo(m + w, m + h, m, m + h, r); c.arcTo(m, m + h, m, m, r);
  c.arcTo(m, m, m + w, m, r); c.closePath(); c.fill();

  // testata con l'accento
  c.save();
  c.beginPath();
  c.moveTo(m + r, m); c.arcTo(m + w, m, m + w, m + h, r);
  c.lineTo(m + w, m + 120 * scala); c.lineTo(m, m + 120 * scala);
  c.arcTo(m, m, m + w, m, r); c.closePath(); c.clip();
  const grad = c.createLinearGradient(m, m, m + w, m + 120 * scala);
  grad.addColorStop(0, '#0b6e8f'); grad.addColorStop(1, '#17796b');
  c.fillStyle = grad; c.fillRect(m, m, w, 120 * scala);
  c.restore();

  // logo: bandiera col cielo sereno, disegnata come nel file SVG
  const lg = 46 * scala, lx = m + PAD, ly = m + 26 * scala;
  c.fillStyle = '#fff'; c.beginPath();
  c.roundRect ? c.roundRect(lx, ly, lg, lg, 11 * scala) : c.rect(lx, ly, lg, lg); c.fill();
  c.fillStyle = '#4fb3e8'; c.beginPath();
  c.roundRect ? c.roundRect(lx, ly, lg, lg, 11 * scala) : c.rect(lx, ly, lg, lg); c.fill();
  c.fillStyle = '#fff';
  c.fillRect(lx + 9 * scala, ly + 20 * scala, 28 * scala, 8 * scala);
  c.fillRect(lx + 19 * scala, ly + 9 * scala, 8 * scala, 28 * scala);

  // titolo e sottotitolo
  const tx = lx + lg + 14 * scala;
  c.fillStyle = 'rgba(255,255,255,.9)'; c.font = F('600', 11);
  c.fillText('IL MAGGIORDOMO', tx, ly + 14 * scala);
  c.fillStyle = '#fff'; c.font = F('bold', 21);
  c.fillText(d.titolo, tx, ly + 38 * scala);
  c.fillStyle = 'rgba(255,255,255,.92)'; c.font = F('400', 12.5);
  c.fillText(d.sottotitolo, tx, ly + 57 * scala);

  let y = m + 150 * scala;
  if (d.nota) {
    c.fillStyle = '#4d6c7d'; c.font = F('400', 13.5);
    c.fillText(d.nota, m + PAD, y); y += 30 * scala;
  }
  if (d.deperibili) {
    c.fillStyle = '#4d6c7d'; c.font = F('400', 12.5);
    c.fillText(`${d.deperibili} voci deperibili: comprale il giorno stesso.`, m + PAD, y);
    y += 30 * scala;
  }

  for (const g of gruppi) {
    c.fillStyle = '#0b6e8f'; c.font = F('600', 11.5);
    c.fillText(g.categoria.toUpperCase(), m + PAD, y);
    c.strokeStyle = '#dce9ef'; c.lineWidth = 1 * scala;
    c.beginPath(); c.moveTo(m + PAD, y + 8 * scala); c.lineTo(m + w - PAD, y + 8 * scala); c.stroke();
    y += 34 * scala;
    for (const v of g.voci) {
      const q = v.quota || { quantity: v.quantity, unit: v.unit };
      c.strokeStyle = '#0b6e8f'; c.lineWidth = 1.6 * scala;
      c.strokeRect(m + PAD, y - 11 * scala, LATO, LATO);
      c.fillStyle = '#0e2a38'; c.font = F('400', 14);
      c.fillText(v.name, m + PAD + LATO + 12 * scala, y);
      c.fillStyle = '#4d6c7d'; c.font = F('400', 13);
      c.textAlign = 'right';
      c.fillText(`${q.quantity} ${q.unit}`, m + w - PAD, y);
      c.textAlign = 'left';
      y += 34 * scala;
    }
  }

  c.fillStyle = '#4d6c7d'; c.font = F('400', 11.5);
  c.fillText('Preparata da Il Maggiordomo', m + PAD, alt - m - 22 * scala);
  c.textAlign = 'right';
  c.fillText(`${d.totale_voci} voci`, m + w - PAD, alt - m - 22 * scala);
  c.textAlign = 'left';
  return cv;
}

function schedaSpesaBlob(d) {
  return new Promise((resolve) => schedaSpesaCanvas(d).toBlob(resolve, 'image/png'));
}

/** Scarica la scheda come immagine PNG. */
async function scaricaScheda(d) {
  const blob = await schedaSpesaBlob(d);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'spesa-' + (d.data || 'oggi') + '.png';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast('Scheda salvata');
}

/** Condivide la scheda: come immagine se il sistema lo permette, altrimenti
    apre una pagina con la scheda (da stampare o salvare come PDF). */
async function inviaScheda(d) {
  const testo = d.testo;
  const blob = await schedaSpesaBlob(d);
  const file = new File([blob], 'spesa.png', { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: d.titolo, text: testo });
      return;
    } catch (err) {
      // l'utente ha annullato: non e' un errore da segnalare
      if (err && err.name === 'AbortError') return;
    }
  }
  if (navigator.share) {
    try { await navigator.share({ title: d.titolo, text: testo }); return; }
    catch (err) { if (err && err.name === 'AbortError') return; }
  }
  // ultimo ripiego: la scheda si apre in una finestra, da stampare o salvare
  const w = window.open('', '_blank');
  if (w) { w.document.write(schedaSpesaHtml(d)); w.document.close(); }
  else toast('Scheda pronta: consentine la stampa per salvarla');
}

$('#shop-share').addEventListener('click', apriCondivisione);

/* Le schede della TV: Intrattenimento, Notizie, Quiz, Film, Giochi. Si mostra un
   pannello solo. I dati li riempie gia' `renderTv`/`renderCinema`
   aprendo l'area (una richiesta per fonte, come prima): cambiare scheda qui
   mostra e nasconde, non riscarica. Il gioco si aggancia da solo (`snake.js`)
   quando il suo pannello compare: qui non lo si nomina, perche' `app.js` e'
   scandito da un test che pretende ogni funzione chiamata definita in questo
   file, e le funzioni del gioco vivono altrove. */
function mostraTvPanel(nome) {
  $$('#tab-intrattenimento .tv-nav-btn').forEach((b) => {
    const attivo = b.dataset.tvp === nome;
    b.classList.toggle('active', attivo);
    b.setAttribute('aria-selected', attivo ? 'true' : 'false');
  });
  $$('#tab-intrattenimento [data-tvp-panel]').forEach((p) =>
    p.classList.toggle('active', p.dataset.tvpPanel === nome));
}
$$('#tab-intrattenimento .tv-nav-btn').forEach((b) =>
  b.addEventListener('click', () => mostraTvPanel(b.dataset.tvp)));

/* La scelta del gioco, dentro la scheda Giochi: Snake o Memory. Si mostra un
   gioco per volta. Il codice dei due giochi vive in `snake.js` e `memory.js`, e
   `app.js` non li nomina: si agganciano da soli alla loro scheda. Qui si tocca
   solo la visibilita' dei pannelli. */
const GIOCHI = { snake: 'snake', memory: 'memory' };
function mostraGioco(nome) {
  if (!GIOCHI[nome]) return;
  $$('#tab-intrattenimento .giochi-btn').forEach((b) => {
    const attivo = b.dataset.gioco === nome;
    b.classList.toggle('attivo', attivo);
    b.setAttribute('aria-selected', attivo ? 'true' : 'false');
  });
  $$('#tab-intrattenimento [data-gioco-panel]').forEach((p) =>
    p.classList.toggle('active', p.dataset.giocoPanel === nome));
}
$$('#tab-intrattenimento .giochi-btn').forEach((b) =>
  b.addEventListener('click', () => mostraGioco(b.dataset.gioco)));

/* ---------- PROGETTI ----------
   Lavori in corso e idee, fuori dalla cucina. La priorita' e' una scelta
   dell'utente da 1 a 5 stelle e ordina la lista: e' il senso della sezione,
   quindi i conclusi si nascondono invece di mescolarsi agli aperti. */
let progetti = [];

function stelle(n) {
  // la stella piena e' un carattere, non un'immagine: resta nitida a ogni zoom
  return ico('star', 'ico-mini').repeat(n) + ico('star-o', 'ico-mini').repeat(5 - n);
}

function fmtData(iso) {
  if (!iso) return '';
  const [a, m, g] = iso.split('-');
  return `${g}/${m}/${a}`;
}

function periodoProgetto(p) {
  if (p.start_date && p.end_date) return `${fmtData(p.start_date)} → ${fmtData(p.end_date)}`;
  if (p.start_date) return `dal ${fmtData(p.start_date)}`;
  if (p.end_date) return `entro il ${fmtData(p.end_date)}`;
  return '';
}

async function renderProgetti() {
  const tutti = await api('/api/projects');
  const mostraConclusi = $('#pr-show-done').checked;
  progetti = tutti.filter((p) => mostraConclusi || !p.done);

  if (!progetti.length) {
    $('#pr-list').innerHTML = `<div class="empty-state">
        <span class="empty-ico" aria-hidden="true">${ico('appunti', 'ico-grande')}</span>
        <h2>${tutti.length ? 'Nessun appunto aperto' : 'Nessun appunto'}</h2>
        <p>${tutti.length
          ? 'Tutti gli appunti sono conclusi. Spunta "Mostra conclusi" per rivederli.'
          : 'Aggiungi il primo appunto con data di inizio, fine e priorità.'}</p>
      </div>`;
    return;
  }

  $('#pr-list').innerHTML = progetti.map((p) => `
    <article class="project-card ${p.done ? 'done' : ''}" data-id="${p.id}">
      <div class="project-head">
        <button class="project-check ${p.done ? 'on' : ''}" data-act="done"
          title="${p.done ? 'Riapri' : 'Segna come concluso'}">${p.done ? ico('check') : ''}</button>
        <div class="project-main">
          <h3 class="project-title">${esc(p.title)}</h3>
          <div class="project-meta">
            <span class="project-stars" title="Priorità ${p.priority} di 5">${stelle(p.priority)}</span>
            ${periodoProgetto(p) ? `<span class="project-dates">${ico('cal', 'ico-mini')} ${periodoProgetto(p)}</span>` : ''}
          </div>
        </div>
        <div class="project-actions">
          <button data-act="edit" title="Modifica">${ico('pencil')}</button>
          <button data-act="del" title="Elimina">${ico('trash')}</button>
        </div>
      </div>
      ${p.description ? `<p class="project-desc">${esc(p.description)}</p>` : ''}
    </article>`).join('');
}

$('#pr-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = Number(btn.closest('.project-card').dataset.id);
  const p = progetti.find((x) => x.id === id);
  if (!p) return;

  if (btn.dataset.act === 'done') {
    await api(`/api/projects/${id}`, { method: 'PUT', body: { done: !p.done } });
    toast(p.done ? 'Appunto riaperto' : 'Appunto concluso');
    renderProgetti();
  } else if (btn.dataset.act === 'edit') {
    apriProgettoForm(p);
  } else if (btn.dataset.act === 'del') {
    if (!confirm(`Eliminare "${p.title}"?`)) return;
    await api(`/api/projects/${id}`, { method: 'DELETE' });
    toast('Appunto eliminato');
    renderProgetti();
  }
});

function apriProgettoForm(p) {
  showModal(p ? 'Modifica appunto' : 'Nuovo appunto', `
    <div class="field"><label>Titolo</label>
      <input id="prf-title" value="${esc(p ? p.title : '')}" placeholder="Es. Sistemare il garage"></div>
    <div class="field"><label>Descrizione</label>
      <textarea id="prf-desc" rows="3" placeholder="Cosa c'è da fare, a grandi linee">${esc(p ? p.description : '')}</textarea></div>
    <div class="row" style="margin-bottom:12px; align-items:flex-end">
      <div class="field" style="flex:1; margin:0"><label>Inizio</label>
        <input id="prf-start" type="date" value="${p ? p.start_date : ''}"></div>
      <div class="field" style="flex:1; margin:0"><label>Fine</label>
        <input id="prf-end" type="date" value="${p ? p.end_date : ''}"></div>
    </div>
    <div class="field"><label>Priorità</label>
      <select id="prf-prio" class="plain">${[5, 4, 3, 2, 1].map((n) =>
        `<option value="${n}"${(p ? p.priority : 3) === n ? ' selected' : ''}>${stelle(n)} (${n})</option>`).join('')}</select></div>
    <div class="modal-foot">
      <button id="prf-save" class="primary">${p ? 'Salva' : 'Aggiungi'}</button>
      <button id="prf-cancel">Annulla</button>
    </div>`);

  $('#prf-cancel').addEventListener('click', hideModal);
  $('#prf-save').addEventListener('click', async () => {
    const corpo = {
      title: $('#prf-title').value.trim(),
      description: $('#prf-desc').value.trim(),
      start_date: $('#prf-start').value,
      end_date: $('#prf-end').value,
      priority: Number($('#prf-prio').value),
    };
    if (!corpo.title) return toast('Inserisci un titolo');
    try {
      if (p) await api(`/api/projects/${p.id}`, { method: 'PUT', body: corpo });
      else await api('/api/projects', { method: 'POST', body: corpo });
      hideModal();
      toast(p ? 'Appunto salvato' : 'Appunto aggiunto');
      renderProgetti();
    } catch (err) { toast(err.message); }
  });
}

$('#pr-new').addEventListener('click', () => apriProgettoForm(null));
$('#pr-show-done').addEventListener('change', renderProgetti);

/* ---------- CALENDARIO ----------
   Gli impegni: appuntamenti, scadenze, ricorrenze. Sta nei Appunti, in una
   scheda a parte: un progetto ha un periodo, un impegno ha un giorno preciso.
   In cima gli avvisi (promemoria scattati e cose in ritardo), sotto la griglia
   del mese e l'elenco del giorno scelto. La griglia arriva dal server: e' li'
   che si calcolano le settimane intere e i giorni di distanza, dove si provano
   senza browser. */
let calDati = { mese: null, appointments: [], prossimi: [] };
let calMeta = { categories: [], category_labels: {}, category_colors: {}, months: [] };
let calGiorno = null;       // il giorno scelto nella griglia (ISO)
let calVista = null;        // il mese mostrato (YYYY-MM)
// La griglia in home ha vita propria: mostra il mese che si sfoglia li', senza
// toccare `calVista` della scheda Calendario (altrimenti sfogliare in home
// sposterebbe anche il calendario dei Appunti).
let homeCalVista = null;

async function renderCalendario() {
  if (!calMeta.categories.length) calMeta = await api('/api/calendario/meta');
  const q = calVista ? `?mese=${calVista}` : '';
  calDati = await api('/api/appointments' + q);
  if (!calVista) calVista = `${calDati.mese.anno}-${pad(calDati.mese.mese)}`;
  // il giorno scelto resta se e' nel mese mostrato, altrimenti si torna a oggi
  const nelMese = calDati.mese.celle.some((c) => c.nel_mese && c.iso === calGiorno);
  if (!nelMese) calGiorno = calDati.mese.celle.find((c) => c.nel_mese && c.iso === iso(new Date()))?.iso
    || calDati.mese.primo;
  renderCalAvvisi();
  renderCalGriglia();
  renderCalGiorno();
}

function renderCalAvvisi() {
  const voci = calDati.prossimi || [];
  if (!voci.length) { $('#cal-avvisi').innerHTML = ''; return; }
  const inRitardo = voci.filter((v) => v.stato.in_ritardo);
  $('#cal-avvisi').innerHTML = `
    <div class="cal-alert">
      <span class="cal-alert-icona" aria-hidden="true">${ico('bell')}</span>
      <div class="cal-alert-testo">
        <strong>${voci.length === 1 ? 'Un impegno' : `${voci.length} impegni`} da ricordare</strong>
        <span>${inRitardo.length
          ? `${inRitardo.length} in ritardo, il resto è imminente.`
          : 'Il promemoria è scattato.'}</span>
      </div>
    </div>
    <ul class="cal-avvisi-list">${voci.map((v) => `
      <li class="cal-avviso${v.stato.in_ritardo ? ' late' : ''}">
        <span class="cal-dot" style="background:var(${calMeta.category_colors[v.category]})"></span>
        <span class="cal-avviso-quando">${esc(v.quando_detto)}</span>
        <span class="cal-avviso-titolo">${esc(v.title)}</span>
        ${v.time ? `<span class="cal-avviso-ora">${esc(v.time)}</span>` : ''}
        <button class="ghost cal-avviso-ok" data-ok="${v.id}" title="Segna come fatto">${ico('check')}</button>
      </li>`).join('')}</ul>`;
}

function renderCalGriglia() {
  const m = calDati.mese;
  $('#cal-mese').textContent = `${calMeta.months[m.mese - 1]} ${m.anno}`;
  // un impegno per giorno, per il puntino: la griglia dice *che* giorni sono
  // occupati, l'elenco sotto dice *cosa*
  const perGiorno = {};
  (calDati.appointments || []).forEach((a) => {
    (perGiorno[a.when_date] = perGiorno[a.when_date] || []).push(a);
  });
  const oggi = iso(new Date());
  const sett = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'];
  $('#cal-grid').innerHTML = `
    <div class="cal-sett">${sett.map((s) => `<span>${s}</span>`).join('')}</div>
    <div class="cal-celle">${m.celle.map((c) => {
      const voci = perGiorno[c.iso] || [];
      const cls = [
        'cal-cella',
        c.nel_mese ? '' : 'fuori',
        c.weekend ? 'weekend' : '',
        c.iso === oggi ? 'oggi' : '',
        c.iso === calGiorno ? 'scelto' : '',
        voci.length ? 'occupato' : '',
      ].filter(Boolean).join(' ');
      return `<button class="${cls}" data-giorno="${c.iso}">
          <span class="cal-num">${c.giorno}</span>
          <span class="cal-punti">${voci.slice(0, 3).map((v) =>
            `<span class="cal-dot" style="background:var(${calMeta.category_colors[v.category]})"></span>`).join('')}</span>
        </button>`;
    }).join('')}</div>`;
}

function renderCalGiorno() {
  const voci = (calDati.appointments || []).filter((a) => a.when_date === calGiorno);
  const g = calDati.mese.celle.find((c) => c.iso === calGiorno);
  const etichetta = g ? fmtDay(new Date(calGiorno + 'T00:00:00')) : calGiorno;
  $('#cal-giorno').innerHTML = `
    <div class="cal-giorno-head">
      <h3>${esc(etichetta)}</h3>
      <button id="cal-giorno-new" class="ghost">+ Aggiungi qui</button>
    </div>
    ${voci.length ? `<ul class="cal-lista">${voci.map(rigaImpegno).join('')}</ul>`
      : '<p class="cal-vuoto">Nessun impegno in questo giorno.</p>'}`;
  $('#cal-giorno-new').addEventListener('click', () => apriImpegnoForm(null, calGiorno));
}

function rigaImpegno(a) {
  const col = calMeta.category_colors[a.category] || '--muted';
  return `
    <li class="cal-riga${a.done ? ' done' : ''}" data-id="${a.id}">
      <button class="cal-check${a.done ? ' on' : ''}" data-act="done"
        title="${a.done ? 'Riapri' : 'Segna come fatto'}">${a.done ? ico('check') : ''}</button>
      <span class="cal-bar" style="background:var(${col})"></span>
      <div class="cal-riga-main">
        <span class="cal-riga-titolo">${esc(a.title)}</span>
        <span class="cal-riga-meta">
          <span class="cal-tag" style="border-color:var(${col})">${esc(a.category_label)}</span>
          ${a.time ? `<span class="cal-ora">${ico('clock', 'ico-mini')} ${esc(a.time)}</span>` : '<span class="cal-ora">tutto il giorno</span>'}
          ${a.reminder_days ? `<span class="cal-prom">${ico('bell', 'ico-mini')} ${esc(etichettaPromemoria(a.reminder_days))}</span>` : ''}
        </span>
        ${a.notes ? `<p class="cal-note">${esc(a.notes)}</p>` : ''}
      </div>
      <div class="cal-azioni">
        <button data-act="edit" title="Modifica">${ico('pencil')}</button>
        <button data-act="del" title="Elimina">${ico('trash')}</button>
      </div>
    </li>`;
}

function etichettaPromemoria(giorni) {
  const r = (calMeta.reminders || []).find((x) => x.giorni === giorni);
  return r ? r.label : `${giorni} giorni prima`;
}

$('#cal-grid').addEventListener('click', (e) => {
  const cella = e.target.closest('.cal-cella');
  if (!cella) return;
  calGiorno = cella.dataset.giorno;
  renderCalGriglia();
  renderCalGiorno();
});

$('#cal-giorno').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = Number(btn.closest('.cal-riga').dataset.id);
  const a = calDati.appointments.find((x) => x.id === id);
  if (!a) return;
  if (btn.dataset.act === 'done') {
    await api(`/api/appointments/${id}`, { method: 'PUT', body: { done: !a.done } });
    toast(a.done ? 'Impegno riaperto' : 'Impegno segnato come fatto');
    renderCalendario();
  } else if (btn.dataset.act === 'edit') {
    apriImpegnoForm(a);
  } else if (btn.dataset.act === 'del') {
    if (!confirm(`Eliminare "${a.title}"?`)) return;
    await api(`/api/appointments/${id}`, { method: 'DELETE' });
    toast('Impegno eliminato');
    renderCalendario();
  }
});

$('#cal-avvisi').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-ok]');
  if (!btn) return;
  await api(`/api/appointments/${Number(btn.dataset.ok)}`, { method: 'PUT', body: { done: true } });
  toast('Impegno segnato come fatto');
  renderCalendario();
});

$('#cal-prev').addEventListener('click', () => cambiaMese(-1));
$('#cal-next').addEventListener('click', () => cambiaMese(1));
$('#cal-oggi').addEventListener('click', () => { calVista = null; calGiorno = null; renderCalendario(); });

function cambiaMese(passo) {
  const [a, m] = calVista.split('-').map(Number);
  const d = new Date(a, m - 1 + passo, 1);
  calVista = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  calGiorno = null;
  renderCalendario();
}

function apriImpegnoForm(a, giorno) {
  const cat = a ? a.category : (calMeta.default_category || 'altro');
  const rem = a ? a.reminder_days : 0;
  showModal(a ? 'Modifica impegno' : 'Nuovo impegno', `
    <div class="field"><label>Titolo</label>
      <input id="calf-title" value="${esc(a ? a.title : '')}" placeholder="Es. Dentista, rinnovo patente"></div>
    <div class="row" style="margin-bottom:12px; align-items:flex-end">
      <div class="field" style="flex:1; margin:0"><label>Giorno</label>
        <input id="calf-date" type="date" value="${a ? a.when_date : (giorno || calGiorno || '')}"></div>
      <div class="field" style="flex:1; margin:0"><label>Ora (facoltativa)</label>
        <input id="calf-time" type="time" value="${a ? a.time : ''}"></div>
    </div>
    <div class="row" style="margin-bottom:12px; align-items:flex-end">
      <div class="field" style="flex:1; margin:0"><label>Categoria</label>
        <select id="calf-cat" class="plain">${calMeta.categories.map((c) =>
          `<option value="${esc(c)}"${c === cat ? ' selected' : ''}>${esc(calMeta.category_labels[c])}</option>`).join('')}</select></div>
      <div class="field" style="flex:1; margin:0"><label>Promemoria</label>
        <select id="calf-rem" class="plain">${calMeta.reminders.map((r) =>
          `<option value="${r.giorni}"${r.giorni === rem ? ' selected' : ''}>${esc(r.label)}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>Note</label>
      <textarea id="calf-notes" rows="2" placeholder="Indirizzo, cosa portare, numero...">${esc(a ? a.notes : '')}</textarea></div>
    <div class="modal-foot">
      <button id="calf-save" class="primary">${a ? 'Salva' : 'Aggiungi'}</button>
      <button id="calf-cancel">Annulla</button>
    </div>`);

  $('#calf-cancel').addEventListener('click', hideModal);
  $('#calf-save').addEventListener('click', async () => {
    const corpo = {
      title: $('#calf-title').value.trim(),
      when_date: $('#calf-date').value,
      time: $('#calf-time').value,
      category: $('#calf-cat').value,
      notes: $('#calf-notes').value.trim(),
      reminder_days: Number($('#calf-rem').value),
    };
    if (!corpo.title) return toast('Inserisci un titolo');
    if (!corpo.when_date) return toast('Scegli un giorno');
    try {
      if (a) await api(`/api/appointments/${a.id}`, { method: 'PUT', body: corpo });
      else await api('/api/appointments', { method: 'POST', body: corpo });
      hideModal();
      toast(a ? 'Impegno salvato' : 'Impegno aggiunto');
      // se si e' aggiunto in un altro mese, si va a vederlo
      const nuovoMese = corpo.when_date.slice(0, 7);
      if (nuovoMese !== calVista) calVista = nuovoMese;
      calGiorno = corpo.when_date;
      renderCalendario();
    } catch (err) { toast(err.message); }
  });
}

$('#cal-new').addEventListener('click', () => apriImpegnoForm(null));

/* ---------- PROMEMORIA DEL SISTEMA ----------
   Il calendario calcola gia' i promemoria scattati, ma si vedevano solo aprendo
   l'app. Con le notifiche del sistema un promemoria diventa tale: avvisa anche
   se l'app e' chiusa o in secondo piano, che e' il momento in cui serve.

   Tre scelte, tutte con un motivo:

   - **Il permesso si chiede da un tocco**, mai da soli: un browser che vede una
     richiesta senza un gesto la blocca, e il permesso negato non si riprende
     piu'. Il pulsante compare solo se il browser sa fare le notifiche.
   - **Un avviso per impegno, una volta sola al giorno.** La memoria di cosa e'
     stato avvisato oggi sta in `localStorage`, del dispositivo: senza, il
     controllo periodico ripeterebbe lo stesso avviso ogni volta. Si azzera da
     solo cambiando giorno.
   - **Il controllo e' leggero e periodico.** Ogni mezz'ora si richiede
     `?giorno=oggi` al calendario e si avvisa solo cio' che avvisa adesso. Non
     un filo continuo: la casa non ha bisogno di un servizio sempre acceso. */
let notificheTimer = null;

function notificheAttive() {
  return typeof Notification !== 'undefined' && Notification.permission === 'granted';
}

function mostraPulsanteNotifiche() {
  const btn = $('#cal-notifiche');
  if (!btn) return;
  // niente notifiche nel browser, oppure gia' attive: il pulsante non serve
  btn.hidden = !(typeof Notification !== 'undefined') || notificheAttive();
}

// Le chiavi gia' avvisate **oggi**. Il giorno fa parte della chiave, quindi il
// cambio di data azzera la memoria senza doverla cancellare a mano.
function avvisiGia_(titolo, quando) {
  let stato;
  try { stato = JSON.parse(localStorage.getItem('promemoriaAvvisati') || '{}'); }
  catch (_e) { stato = {}; }
  const oggi = iso(new Date());
  if (stato.giorno !== oggi) stato = { giorno: oggi, chiavi: [] };
  return stato;
}

function segnaAvvisato(stato, chiave) {
  if (!stato.chiavi.includes(chiave)) stato.chiavi.push(chiave);
  try { localStorage.setItem('promemoriaAvvisati', JSON.stringify(stato)); } catch (_e) {}
}

async function controllaPromemoria() {
  if (!notificheAttive()) return;
  let d;
  try { d = await api('/api/appointments?giorno=' + iso(new Date())); }
  catch (_e) { return; }
  const avvisi = d.prossimi || [];
  if (!avvisi.length) return;
  const stato = avvisiGia_();
  avvisi.forEach((a) => {
    const chiave = `${a.id}|${a.when_date}`;
    if (stato.chiavi.includes(chiave)) return;
    const corpo = [a.quando_detto, a.time].filter(Boolean).join(' · ');
    try {
      new Notification(a.title, { body: corpo || 'Promemoria', tag: chiave });
      segnaAvvisato(stato, chiave);
    } catch (_e) { /* un browser senza notifiche non deve rompere il resto */ }
  });
}

$('#cal-notifiche').addEventListener('click', async () => {
  if (typeof Notification === 'undefined') return;
  let permesso = Notification.permission;
  try { permesso = await Notification.requestPermission(); } catch (_e) {}
  mostraPulsanteNotifiche();
  if (permesso === 'granted') {
    toast('Promemoria attivi: ti avviso anche ad app chiusa.');
    await controllaPromemoria();
  } else {
    toast('Permesso negato: i promemoria restano nella scheda Calendario.');
  }
});

/* Avvia il controllo periodico, se il permesso c'e' gia'. Si chiama dopo
   l'accesso: il permesso si chiede da un tocco, non da qui. */
function avviaPromemoria() {
  mostraPulsanteNotifiche();
  if (!notificheAttive()) return;
  controllaPromemoria();
  if (!notificheTimer) notificheTimer = setInterval(controllaPromemoria, 30 * 60 * 1000);
  // tornando sull'app si ricontrolla subito: il controllo periodico da solo
  // farebbe aspettare fino a mezz'ora proprio quando si riapre la pagina
  if (!avviaPromemoria.collegato) {
    avviaPromemoria.collegato = true;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) controllaPromemoria();
    });
  }
}

/* ---------- MAGAZZINO ----------
   Quello che si tiene in casa e non si mangia: sapone, ferramenta, batterie.
   Vive nei Appunti perche' non centra con la cucina: non entra in nessuna
   ricetta e non si scala dal fabbisogno della spesa come fa la dispensa. */
let magazzinoDati = [];
let magazzinoMeta = { categories: [], places: [], default_category: 'Altro', default_place: 'Ripostiglio' };
let magazzinoFiltro = '';

async function renderMagazzino() {
  if (!magazzinoMeta.categories.length) {
    magazzinoMeta = await api('/api/magazzino/meta');
    $('#st-filter').innerHTML = '<option value="">Tutte le categorie</option>' +
      magazzinoMeta.categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  }

  const tutti = await api('/api/storage');
  const q = $('#st-search').value.trim().toLowerCase();
  const soloScarsi = $('#st-low-only').checked;
  magazzinoDati = tutti.filter((v) =>
    (!soloScarsi || v.low) &&
    (!magazzinoFiltro || v.category === magazzinoFiltro) &&
    (!q || v.name.toLowerCase().includes(q) || v.place.toLowerCase().includes(q)));

  const scarsi = tutti.filter((v) => v.low).length;
  $('#st-count').textContent = tutti.length
    ? `${tutti.length} ${tutti.length === 1 ? 'voce' : 'voci'}${scarsi ? ` · ${scarsi} in esaurimento` : ''}`
    : '';

  if (!magazzinoDati.length) {
    $('#st-list').innerHTML = `<div class="empty-state">
        <span class="empty-ico" aria-hidden="true">${ico('magazzino', 'ico-grande')}</span>
        <h2>${tutti.length ? 'Nessun risultato' : 'Magazzino vuoto'}</h2>
        <p>${tutti.length
          ? 'Nessuna voce corrisponde al filtro.'
          : 'Aggiungi quello che tieni in casa e non si mangia: sapone, bricolage, batterie.'}</p>
      </div>`;
    return;
  }

  $('#st-list').innerHTML = magazzinoDati.map((v) => `
    <article class="storage-card ${v.low ? 'low' : ''}" data-id="${v.id}">
      <div class="storage-head">
        ${v.has_photo ? `<img class="storage-thumb" src="${esc(v.photo_url)}" alt=""
             loading="lazy" data-act="edit" title="Vedi la foto">` : ''}
        <div class="storage-main">
          <h3 class="storage-name">${esc(v.name)}</h3>
          <div class="storage-meta">
            <span class="storage-tag">${esc(v.category)}</span>
            <span class="storage-place">${ico('pin', 'ico-mini')} ${esc(v.place)}</span>
          </div>
        </div>
        <div class="storage-qty">
          <input type="number" step="0.1" value="${v.quantity}" data-qty="${v.id}" class="qty-cell">
          <span class="storage-unit">${esc(v.unit)}</span>
        </div>
        <div class="project-actions">
          <button data-act="edit" title="Modifica">${ico('pencil')}</button>
          <button data-act="del" title="Elimina">${ico('trash')}</button>
        </div>
      </div>
      ${v.low ? `<p class="storage-alert">${ico('warn', 'ico-mini')} Sta finendo</p>` : ''}
      ${v.notes ? `<p class="storage-notes">${esc(v.notes)}</p>` : ''}
    </article>`).join('');
}

$('#st-search').addEventListener('input', renderMagazzino);
$('#st-filter').addEventListener('change', (e) => { magazzinoFiltro = e.target.value; renderMagazzino(); });
$('#st-low-only').addEventListener('change', renderMagazzino);

// la giacenza si corregge dalla cella stessa: e' il dato che cambia piu'
// spesso, e aprire il form per una virgola e' un ostacolo inutile
$('#st-list').addEventListener('change', async (e) => {
  const id = e.target.dataset.qty;
  if (!id) return;
  await api(`/api/storage/${id}`, { method: 'PATCH', body: { quantity: Number(e.target.value) } });
  toast('Quantità aggiornata');
  renderMagazzino();
});

$('#st-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = Number(btn.closest('.storage-card').dataset.id);
  const v = magazzinoDati.find((x) => x.id === id);
  if (!v) return;

  if (btn.dataset.act === 'edit') {
    apriStorageForm(v);
  } else if (btn.dataset.act === 'del') {
    if (!confirm(`Eliminare "${v.name}" dal magazzino?`)) return;
    await api(`/api/storage/${id}`, { method: 'DELETE' });
    toast('Voce eliminata');
    renderMagazzino();
  }
});

function apriStorageForm(v) {
  const cat = v ? v.category : magazzinoMeta.default_category;
  const luogo = v ? v.place : magazzinoMeta.default_place;
  showModal(v ? 'Modifica voce' : 'Nuova voce', `
    <div class="field"><label>Nome</label>
      <input id="stf-name" value="${esc(v ? v.name : '')}" placeholder="Es. Sapone per i piatti"></div>
    <div class="row" style="margin-bottom:12px">
      <div class="field" style="flex:1; margin:0"><label>Categoria</label>
        <select id="stf-cat" class="plain">${magazzinoMeta.categories.map((c) =>
          `<option${cat === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
      <div class="field" style="flex:1; margin:0"><label>Dove</label>
        <select id="stf-place" class="plain">${magazzinoMeta.places.map((p) =>
          `<option${luogo === p ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
    </div>
    <div class="row" style="margin-bottom:12px">
      <div class="field" style="flex:1; margin:0"><label>Quantità</label>
        <input id="stf-qty" type="number" step="0.1" value="${v ? v.quantity : 1}"></div>
      <div class="field" style="flex:1; margin:0"><label>Unità</label>
        <input id="stf-unit" list="unit-list" value="${v ? v.unit : 'pz'}"></div>
      <div class="field" style="flex:1; margin:0"><label>Scorta minima</label>
        <input id="stf-min" type="number" step="0.1" value="${v ? v.min_quantity : 0}"></div>
    </div>
    <div class="field"><label>Note</label>
      <input id="stf-notes" value="${esc(v ? v.notes : '')}" placeholder="Es. scaffale in alto, marca X"></div>
    <div class="field"><label>Foto</label>
      <div class="photo-field">
        <img id="stf-photo-img" ${v && v.has_photo ? `src="${esc(v.photo_url)}"` : 'hidden'} alt="">
        <div class="photo-controls">
          <input id="stf-photo-file" type="file" accept="image/*">
          <button type="button" id="stf-photo-del">Togli la foto</button>
          <span class="hint">Serve a riconoscere la scatola. La foto si rimpicciolisce da sola.</span>
        </div>
      </div>
    </div>
    <div class="modal-foot">
      <button id="stf-save" class="primary">${v ? 'Salva' : 'Aggiungi'}</button>
      <button id="stf-cancel">Annulla</button>
    </div>`);

  // la foto si tiene a parte finche' non si salva: prima della creazione la
  // voce non ha un id, e la foto si aggancia all'id. `fotoScelta` e' il data URL
  // gia' ridotto, `fotoDaTogliere` dice di cancellare quella che c'era.
  let fotoScelta = '';
  let fotoDaTogliere = false;
  const anteprima = $('#stf-photo-img');
  const mostraFoto = (src) => {
    if (src) { anteprima.src = src; anteprima.hidden = false; }
    else { anteprima.removeAttribute('src'); anteprima.hidden = true; }
  };

  $('#stf-photo-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      fotoScelta = await riduciFoto(file);
      fotoDaTogliere = false;
      mostraFoto(fotoScelta);
    } catch (err) { toast(err.message); }
  });

  $('#stf-photo-del').addEventListener('click', () => {
    fotoScelta = '';
    fotoDaTogliere = Boolean(v && v.has_photo);
    $('#stf-photo-file').value = '';
    mostraFoto('');
  });

  $('#stf-cancel').addEventListener('click', hideModal);
  $('#stf-save').addEventListener('click', async () => {
    const corpo = {
      name: $('#stf-name').value.trim(),
      category: $('#stf-cat').value,
      place: $('#stf-place').value,
      quantity: Number($('#stf-qty').value) || 0,
      unit: $('#stf-unit').value.trim() || 'pz',
      min_quantity: Number($('#stf-min').value) || 0,
      notes: $('#stf-notes').value.trim(),
    };
    if (!corpo.name) return toast('Inserisci un nome');
    try {
      let id;
      if (v) {
        await api(`/api/storage/${v.id}`, { method: 'PUT', body: corpo });
        id = v.id;
      } else {
        const creata = await api('/api/storage', { method: 'POST', body: corpo });
        id = creata.id;
      }
      // la foto si manda dopo la voce: prima non ci sarebbe un id a cui
      // agganciarla. Se il salvataggio della voce riesce e la foto no, la voce
      // resta comunque: meglio aver perso la foto che l'inserimento.
      if (fotoScelta) await api(`/api/storage/${id}/photo`, { method: 'POST', body: { image: fotoScelta } });
      else if (fotoDaTogliere) await api(`/api/storage/${id}/photo`, { method: 'DELETE' });
      hideModal();
      toast(v ? 'Voce salvata' : 'Voce aggiunta');
      renderMagazzino();
    } catch (err) { toast(err.message); }
  });
}

$('#st-new').addEventListener('click', () => apriStorageForm(null));

/* ---------- FAQ (si aprono col sensore) ----------
   Informazioni utili da consultare — Wi-Fi, indirizzi, contatti, codici — che
   possono contenere dati riservati (password, PIN). Le voci vivono **cifrate**
   nel database e non arrivano al browser finche' il modulo non e' aperto. Non
   c'e' nessuna password da ricordare: si apre con il **controllo biometrico**,
   e si richiude da solo.

   Il testo dei valori **non** arriva al browser a modulo chiuso: e' il server a
   negarlo. Non c'e' niente da nascondere nel client — e non si deve provare a
   farlo, perche' un valore mandato al browser e' gia' stato letto. */
let faqDati = { voci: [], totale: 0 };
let faqMeta = { categories: [], default_category: 'generale' };
let cassStato = { aperta: false, biometria: false, chiusura_minuti: 15 };
let cassScadenza = null;        // timer della chiusura automatica
const faqSvelate = new Set();

/* Il valore di una voce: un numero di telefono o un accesso si copiano, un
   indirizzo si legge. `tel:` e `mailto:` sono il modo per renderli toccabili
   sul telefono, dove questa sezione si usa di piu'. */
function faqValore(v) {
  const t = (v.answer || '').trim();
  if (!t) return '<span class="faq-empty">— nessun valore —</span>';
  // solo se il valore *e'* un contatto, non se lo contiene: un testo lungo si
  // mostra come testo, un numero da chiamare diventa un link
  const unaRiga = !t.includes('\n');
  if (unaRiga && /^[+\d][\d\s.\-/()]{4,}$/.test(t)) {
    const pulito = t.replace(/[^\d+]/g, '');
    return `<a class="faq-link" href="tel:${esc(pulito)}">${esc(t)}</a>`;
  }
  if (unaRiga && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t)) {
    return `<a class="faq-link" href="mailto:${esc(t)}">${esc(t)}</a>`;
  }
  return esc(t).replace(/\n/g, '<br>');
}

function faqRiga(v) {
  const nascosta = !faqSvelate.has(v.id);
  return `
    <div class="faq-item${nascosta ? ' hidden-value' : ''}" data-faq="${v.id}">
      <div class="faq-item-head">
        <span class="faq-q">${v.pinned ? `<span class="faq-pin" title="In evidenza">${ico('star', 'ico-mini')}</span>` : ''}${esc(v.question)}</span>
        <span class="faq-cat">${esc(v.category_label || '')}</span>
      </div>
      <div class="faq-a">${nascosta
        ? `<span class="faq-secret">••••••••</span>
           <button class="faq-reveal ghost" data-reveal="${v.id}">Mostra</button>`
        : faqValore(v)}</div>
      ${v.notes ? `<p class="hint">${esc(v.notes)}</p>` : ''}
      <div class="faq-tools">
        ${!nascosta && v.answer ? `<button class="ghost" data-copy="${v.id}">Copia</button>` : ''}
        <button class="ghost" data-faq-pin="${v.id}">${v.pinned ? 'Togli da evidenza' : 'In evidenza'}</button>
        <button class="ghost" data-faq-edit="${v.id}">Modifica</button>
        <button class="ghost" data-faq-del="${v.id}">Elimina</button>
      </div>
    </div>`;
}
/* ---------- biometria (il sensore che apre le FAQ) ----------
   L'impronta digitale non e' un segreto: e' un permesso. Il sensore dice solo
   "sei tu". La chiave del dispositivo e' quella che autorizza il server, e il
   client la custodisce: alla prima apertura si deposita da sola, poi la stessa
   chiave deve aprire il timbro. Se il sensore non c'e', il modulo resta chiuso:
   non c'e' una password di riserva, perche' l'utente l'ha tolta apposta.

   Dove vive la chiave, detto onestamente: qui in `localStorage`, perche' l'app
   e' una pagina web e non ha accesso al Portachiavi del sistema. `localStorage`
   non e' una cassaforte di sistema, quindi sul web la biometria e' **piu'
   comoda**, non piu' sicura di una password ricordata. Su un'app nativa la
   chiave starebbe nel Portachiavi protetto da Face ID / impronta. */
const BIO_STORE = 'cassBiometria';

function bioDisponibile() {
  return !!(window.isSecureContext && window.PublicKeyCredential
    && navigator.credentials && navigator.credentials.create);
}

function bioChiave() {
  try { return localStorage.getItem(BIO_STORE) || ''; } catch (_e) { return ''; }
}

/* Il sensore. Non e' il segreto (quello e' la chiave): e' la prova che davanti
   al dispositivo c'e' una persona. Una credenziale di piattaforma fa comparire
   Face ID / impronta; se l'utente la rifiuta, la promessa si rifiuta e non si
   prosegue. */
async function bioVerifica() {
  const sfida = crypto.getRandomValues(new Uint8Array(32));
  await navigator.credentials.create({ publicKey: {
    challenge: sfida,
    rp: { name: 'Il Maggiordomo' },
    user: { id: sfida, name: 'faq', displayName: 'FAQ' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' },
    timeout: 60000,
  } });
}

function bioNuovaChiave() {
  const byte = crypto.getRandomValues(new Uint8Array(32));
  return [...byte].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* Apre le FAQ: sensore, poi la chiave al server. La chiave si crea alla prima
   apertura su questo dispositivo e da allora resta qui. */
async function apriFaqConSensore() {
  if (!bioDisponibile()) { toast('Questo dispositivo non ha un sensore'); return; }
  try {
    await bioVerifica();
    let chiave = bioChiave();
    if (!chiave) { chiave = bioNuovaChiave(); localStorage.setItem(BIO_STORE, chiave); }
    await api('/api/faq/apri-biometria', { method: 'POST', body: { chiave } });
    renderFaq();
  } catch (err) {
    toast(err.message || 'Non riconosciuto');
  }
}

/* Aggiorna lo stato e disegna il riquadro giusto: l'invito ad aprire col
   sensore, oppure l'elenco delle voci. */
async function renderFaq() {
  try {
    cassStato = await api('/api/faq/stato');
  } catch (err) { toast(err.message); return; }
  if (cassScadenza) { clearTimeout(cassScadenza); cassScadenza = null; }
  if (cassStato.aperta && cassStato.secondi_rimasti > 0) {
    cassScadenza = setTimeout(() => renderFaq(),
      Math.min(cassStato.secondi_rimasti * 1000 + 500, 3600000));
  }
  const stato = $('#cass-stato');
  const blocco = $('#cass-blocco');
  const contenuto = $('#cass-contenuto');
  contenuto.hidden = true;
  if (!cassStato.aperta) {
    stato.innerHTML = '';
    const puo = bioDisponibile();
    blocco.innerHTML = `
      <div class="cass-chiusa">
        <p class="cass-titolo">${ico('lock')} Informazioni protette</p>
        <p class="hint">Qui ci sono anche dati riservati — password, codici, PIN.
          Si aprono con <strong>Face ID o l'impronta</strong>, e si richiudono da
          soli dopo ${cassStato.chiusura_minuti} minut${cassStato.chiusura_minuti === 1 ? 'o' : 'i'}.</p>
        <div class="row">
          <button id="cass-bio-apri" class="primary" type="button"${puo ? '' : ' disabled'}>${ico('lock')} Sblocca con Face ID / impronta</button>
        </div>
        ${puo ? '' : '<p class="faq-note">Questo dispositivo non ha un sensore. Apri l\'app da un dispositivo con Face ID o impronta per consultare le informazioni.</p>'}
        <p class="hint"><a href="#" id="cass-frase-link">Promemoria e chiusura</a></p>
      </div>`;
    if (puo) $('#cass-bio-apri').addEventListener('click', apriFaqConSensore);
    $('#cass-frase-link').addEventListener('click', (e) => { e.preventDefault(); apriFraseCassaforte(); });
    return;
  }
  stato.innerHTML = `
    <div class="cass-aperta">
      <span>${ico('unlock')} FAQ aperte</span>
      <button id="cass-chiudi" class="ghost" type="button">${ico('lock')} Chiudi</button>
      <a href="#" id="cass-frase-link">Promemoria e chiusura</a>
    </div>`;
  $('#cass-chiudi').addEventListener('click', chiudiCassaforte);
  $('#cass-frase-link').addEventListener('click', (e) => { e.preventDefault(); apriFraseCassaforte(); });
  blocco.innerHTML = '';
  contenuto.hidden = false;
  await renderFaqElenco();
}

/* L'elenco delle voci, con i filtri. Si carica solo a modulo aperto: a modulo
   chiuso il server non manda nemmeno i titoli. */
async function renderFaqElenco() {
  [faqMeta, faqDati] = await Promise.all([api('/api/faq/meta'), api('/api/faq')]);
  const sel = $('#faq-filter');
  if (!sel.options.length) {
    sel.innerHTML = '<option value="">Tutte le categorie</option>'
      + faqMeta.categories.map((c) => `<option value="${c.key}">${esc(c.label)}</option>`).join('');
  }
  disegnaFaq();
}

async function chiudiCassaforte() {
  try { await api('/api/faq/chiudi', { method: 'POST' }); } catch (_e) { /* niente */ }
  faqSvelate.clear();
  renderFaq();
}

function apriFraseCassaforte() {
  showModal('Promemoria e chiusura', `
    <div class="field"><label for="cs-frase">Promemoria</label>
      <input id="cs-frase" value="${esc(cassStato.promemoria || '')}"
             placeholder="Una frase che ti fa ricordare cosa c'e' qui"></div>
    <div class="field"><label for="cs-min">Si richiude da solo dopo (minuti)</label>
      <input id="cs-min" type="number" min="1" value="${cassStato.chiusura_minuti || 15}"></div>
    <div class="modal-foot">
      <button id="cs-save" class="primary">Salva</button>
      <button id="cs-cancel">Annulla</button>
    </div>`);
  $('#cs-cancel').addEventListener('click', hideModal);
  $('#cs-save').addEventListener('click', async () => {
    try {
      await api('/api/faq/frase', { method: 'PUT', body: {
        chiave: bioChiave(),
        promemoria: $('#cs-frase').value.trim(),
        chiusura_minuti: Number($('#cs-min').value) || 15,
      } });
      hideModal();
      renderFaq();
    } catch (err) { toast(err.message); }
  });
}
function disegnaFaq() {
  const q = ($('#faq-search').value || '').trim().toLowerCase();
  const cat = $('#faq-filter').value || '';
  const visibili = faqDati.voci.filter((v) => {
    if (cat && v.category !== cat) return false;
    if (!q) return true;
    // anche il nome della categoria entra nella ricerca: chi cerca "idraulico"
    // non sa in quale categoria sta, e non deve indovinarlo
    return `${v.question} ${v.answer} ${v.notes || ''} ${v.category_label || ''}`.toLowerCase().includes(q);
  });

  $('#faq-count').textContent = visibili.length === faqDati.totale
    ? `${faqDati.totale} ${faqDati.totale === 1 ? 'voce' : 'voci'}`
    : `${visibili.length} di ${faqDati.totale}`;

  if (!faqDati.totale) {
    $('#faq-list').innerHTML = `
      <div class="empty-state">
        <span class="empty-ico" aria-hidden="true">${ico('faq', 'ico-grande')}</span>
        <h2>Ancora nessuna voce</h2>
        <p>Aggiungi le informazioni che non ricordi mai: la password del Wi-Fi,
          gli indirizzi che cerchi spesso, i numeri utili, i codici d'accesso.
          Restano cifrate: le vedi solo a cassaforte aperta.</p>
      </div>`;
    return;
  }
  if (!visibili.length) {
    $('#faq-list').innerHTML = '<p class="faq-none">Nessuna voce corrisponde alla ricerca.</p>';
    return;
  }

  // raggruppate per categoria, nell'ordine deciso da /api/faq: le voci arrivano
  // gia' ordinate, quindi basta spezzare l'elenco quando cambia la categoria
  let html = '';
  let corrente = null;
  for (const v of visibili) {
    if (v.category !== corrente) {
      corrente = v.category;
      const n = visibili.filter((x) => x.category === corrente).length;
      html += `<h3 class="section-title">${esc(v.category_label || '')}
        <span class="faq-n">${n}</span></h3>`;
    }
    html += faqRiga(v);
  }
  $('#faq-list').innerHTML = html;
}

$('#faq-search').addEventListener('input', disegnaFaq);
$('#faq-filter').addEventListener('change', disegnaFaq);

$('#faq-list').addEventListener('click', async (e) => {
  const svela = e.target.closest('[data-reveal]');
  if (svela) {
    faqSvelate.add(Number(svela.dataset.reveal));
    return disegnaFaq();
  }
  const copia = e.target.closest('[data-copy]');
  if (copia) {
    const v = faqDati.voci.find((x) => x.id === Number(copia.dataset.copy));
    try {
      await navigator.clipboard.writeText(v.answer || '');
      toast('Copiato');
    } catch {
      // la Clipboard API richiede HTTPS o localhost: se il browser la nega, il
      // valore resta comunque leggibile sullo schermo
      toast('Copia non riuscita: seleziona il testo a mano');
    }
    return;
  }
  const pin = e.target.closest('[data-faq-pin]');
  if (pin) {
    const v = faqDati.voci.find((x) => x.id === Number(pin.dataset.faqPin));
    await api(`/api/faq/${v.id}`, { method: 'PUT', body: { pinned: !v.pinned } });
    toast(v.pinned ? 'Tolta dall\'evidenza' : 'Messa in evidenza');
    return renderFaqElenco();
  }
  const mod = e.target.closest('[data-faq-edit]');
  if (mod) {
    return apriFaqForm(faqDati.voci.find((x) => x.id === Number(mod.dataset.faqEdit)));
  }
  const del = e.target.closest('[data-faq-del]');
  if (del) {
    const v = faqDati.voci.find((x) => x.id === Number(del.dataset.faqDel));
    if (!confirm(`Eliminare "${v.question}"?`)) return;
    await api(`/api/faq/${v.id}`, { method: 'DELETE' });
    toast('Voce eliminata');
    return renderFaqElenco();
  }
});

function apriFaqForm(v) {
  const cat = (v && v.category) || faqMeta.default_category;
  showModal(v ? 'Modifica voce' : 'Nuova voce', `
    <div class="field"><label>Informazione</label>
      <input id="fq-q" value="${esc(v ? v.question : '')}" placeholder="Es. Wi-Fi di casa, Idraulico, Cancello"></div>
    <div class="field"><label>Categoria</label>
      <select id="fq-cat">${faqMeta.categories.map((c) =>
        `<option value="${c.key}"${cat === c.key ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select></div>
    <div class="field"><label>Valore</label>
      <textarea id="fq-a" placeholder="Es. Rete: CasaRossi&#10;Password: ...">${esc(v ? v.answer : '')}</textarea></div>
    <div class="field"><label>Nota (facoltativa)</label>
      <input id="fq-notes" value="${esc(v ? v.notes || '' : '')}" placeholder="Dove serve, quando scade..."></div>
    <label class="toggle"><input type="checkbox" id="fq-pin"${v && v.pinned ? ' checked' : ''}>
      In evidenza in cima alla categoria</label>
    <p class="faq-note">Il valore viene <strong>cifrato</strong> nel database e
      si vede solo con le FAQ aperte.</p>
    <div class="modal-foot">
      <button id="fq-save" class="primary">${v ? 'Salva' : 'Aggiungi'}</button>
      <button id="fq-cancel">Annulla</button>
    </div>`);

  $('#fq-cancel').addEventListener('click', hideModal);
  $('#fq-q').focus();
  $('#fq-save').addEventListener('click', async () => {
    const corpo = {
      question: $('#fq-q').value.trim(),
      answer: $('#fq-a').value,
      category: $('#fq-cat').value,
      notes: $('#fq-notes').value.trim(),
      pinned: $('#fq-pin').checked,
    };
    if (!corpo.question) return toast('Inserisci il titolo');
    try {
      if (v) await api(`/api/faq/${v.id}`, { method: 'PUT', body: corpo });
      else await api('/api/faq', { method: 'POST', body: corpo });
      hideModal();
      toast(v ? 'Voce salvata' : 'Voce aggiunta');
      // una voce nuova non deve nascere gia' svelata per via di un id riusato
      if (!v) faqSvelate.clear();
      renderFaqElenco();
    } catch (err) { toast(err.message); }
  });
}

$('#faq-new').addEventListener('click', () => apriFaqForm(null));

/* ---------- PASSWORD DELLA CASA ----------
   Cambiarla e' un'operazione rara e delicata: si chiede la vecchia, e la nuova
   va ripetuta perche' un refuso in un campo password non si vede e
   lascerebbe fuori di casa. La conferma la fa il client (la ripetizione) e la
   verifica seria la fa il server (`/api/houses/password`), che e' l'unico a
   conoscere l'impronta salvata. */
function passwordCoerenti(nuova, ripetuta) {
  return nuova.length > 0 && nuova === ripetuta;
}

async function cambiaPasswordCasa() {
  const attuale = $('#pw-attuale').value;
  const nuova = $('#pw-nuova').value;
  const ripetuta = $('#pw-ripeti').value;
  const esito = $('#pw-esito');
  esito.textContent = '';
  if (!attuale) { esito.textContent = 'Scrivi la password attuale.'; return; }
  if (!passwordCoerenti(nuova, ripetuta)) {
    esito.textContent = 'Le due password nuove non coincidono.';
    return;
  }
  const bottone = $('#pw-salva');
  bottone.disabled = true;
  try {
    await api('/api/houses/password', { method: 'PUT', body: { attuale, nuova } });
    esito.textContent = 'Password cambiata.';
    $('#pw-attuale').value = $('#pw-nuova').value = $('#pw-ripeti').value = '';
    toast('Password cambiata');
  } catch (e) {
    esito.textContent = e.message || 'Non è stato possibile cambiare la password.';
  } finally {
    bottone.disabled = false;
  }
}

$('#pw-salva').addEventListener('click', cambiaPasswordCasa);

/* ---------- tema chiaro / scuro ----------
   Il tema e' una preferenza del dispositivo, quindi vive in `localStorage` come
   le altre scelte locali (timbro, suono), non nel database della casa. La scelta
   si applica anche a pagina gia' disegnata (`applicaTema`) perche' qui si cambia
   dal vivo, mentre l'avvio la applica nello `<head>` per non far vedere un lampo
   bianco a chi ha scelto il tema scuro. */
function temaScelto() {
  try { return localStorage.getItem('tema') === 'scuro' ? 'scuro' : 'chiaro'; }
  catch (_e) { return 'chiaro'; }
}

/** Applica il tema al documento e aggiorna i due pulsanti in FAQ. */
function applicaTema(tema) {
  const scuro = tema === 'scuro';
  // il tema chiaro e' il predefinito: si toglie l'attributo invece di scriverlo,
  // cosi' non serve nessuna regola `html[data-tema="chiaro"]` da tenere allineata
  if (scuro) document.documentElement.dataset.tema = 'scuro';
  else delete document.documentElement.dataset.tema;
  const chiaroBtn = $('#tema-chiaro');
  const scuroBtn = $('#tema-scuro');
  if (chiaroBtn) chiaroBtn.classList.toggle('active', !scuro);
  if (scuroBtn) scuroBtn.classList.toggle('active', scuro);
}

function scegliTema(tema) {
  try { localStorage.setItem('tema', tema); } catch (_e) { /* niente memoria */ }
  applicaTema(tema);
}

$('#tema-chiaro').addEventListener('click', () => scegliTema('chiaro'));
$('#tema-scuro').addEventListener('click', () => scegliTema('scuro'));
// all'avvio i pulsanti si allineano al tema gia' applicato dallo `<head>`
applicaTema(temaScelto());

/* ---------- PROFILO ---------- */
function labelOf(key) { return allergenLabels[key] || key; }

async function renderProfile() {
  profile = await api('/api/profile');
  const declared = profile.restriction_list || [];
  const declaredKeys = new Set(declared.map((t) => t.toLowerCase()));
  const known = meta.allergens;

  $('#pf-name').value = profile.full_name || '';
  // quanti pasti al giorno: le opzioni arrivano dal backend, con i nomi dei pasti
  const pasti = $('#pf-meals');
  pasti.innerHTML = [1, 2, 3, 4, 5]
    .map((n) => `<option value="${n}">${esc(etichettaPasti(n))}</option>`).join('');
  pasti.value = String(profile.meals_per_day || 2);
  // argomenti delle notizie: si salvano subito, come le altre scelte del profilo
  const scelti = new Set((profile.news_topics || '').split(',').map((t) => t.trim()).filter(Boolean));
  $('#pf-news-topics').innerHTML = (meta.news_topics || [])
    .map((t) => `<button class="chip ${scelti.has(t.key) ? 'on' : ''}" data-news="${t.key}">${esc(t.label)}</button>`).join('');
  $('#pf-allergens').innerHTML = known.map((a) => {
    const on = declaredKeys.has(a.key.toLowerCase()) || declaredKeys.has(a.label.toLowerCase());
    return `<button class="chip ${on ? 'on' : ''}" data-allergen="${a.key}">${esc(a.label)}</button>`;
  }).join('');

  const custom = declared.filter((t) => !known.some((a) =>
    a.key.toLowerCase() === t.toLowerCase() || a.label.toLowerCase() === t.toLowerCase()));
  $('#pf-custom').innerHTML = custom
    .map((t) => `<button class="chip on" data-term="${esc(t)}">${esc(t)} ${ico('close', 'ico-mini')}</button>`).join('');

  // le preferite si salvano subito, come gli altri controlli del profilo
  const favBox = $('#pf-favorites');
  if (!recipesCache.length) recipesCache = await api('/api/recipes?full=1');
  favoritesPicker(favBox, recipesCache, profile.favorite_ids || [], (ids) => saveFavorites(ids));

  await mostraCopie();
  await mostraBiometriaCasa();
}

/* Il legame col sensore di questo dispositivo: si mostra lo stato e si collega o
   scollega. Serve al telefono che entra col nome e la password perche', dalla
   volta dopo, basti il sensore. */
async function mostraBiometriaCasa() {
  const box = $('#pf-bio-stato');
  if (!box) return;
  const chiave = bioChiave();
  if (!bioDisponibile()) {
    box.textContent = 'Questo dispositivo non ha un sensore: si entra col nome e la password.';
    $('#pf-bio-collega').disabled = true;
    $('#pf-bio-togli').disabled = true;
    return;
  }
  $('#pf-bio-collega').disabled = false;
  let collegato = false;
  if (chiave) {
    try { collegato = (await api(`/api/biometria/casa?chiave=${encodeURIComponent(chiave)}`)).collegato; }
    catch { /* lo stato e' un'informazione in piu' */ }
  }
  box.textContent = collegato
    ? 'Il sensore di questo dispositivo è collegato a questa casa.'
    : 'Il sensore di questo dispositivo non è ancora collegato.';
  $('#pf-bio-togli').disabled = !collegato;
}

$('#pf-bio-collega').addEventListener('click', async () => {
  if (!bioDisponibile()) { toast('Questo dispositivo non ha un sensore'); return; }
  try {
    await bioVerifica();
    let chiave = bioChiave();
    if (!chiave) { chiave = bioNuovaChiave(); localStorage.setItem(BIO_STORE, chiave); }
    await api('/api/biometria/casa', { method: 'POST', body: { chiave } });
    toast('Sensore collegato: la prossima volta entri senza password');
    await mostraBiometriaCasa();
  } catch (err) {
    toast(err.message || 'Non riconosciuto');
  }
});

$('#pf-bio-togli').addEventListener('click', async () => {
  const chiave = bioChiave();
  if (!chiave) return;
  try {
    await api('/api/biometria/casa', { method: 'DELETE', body: { chiave } });
    localStorage.removeItem(BIO_STORE);
    toast('Sensore scollegato da questa casa');
    await mostraBiometriaCasa();
  } catch (err) { toast(err.message); }
});

$('#pf-allergens').addEventListener('click', async (e) => {
  const key = e.target.dataset.allergen;
  if (!key) return;
  const label = labelOf(key);
  const cur = profile.restriction_list || [];
  const has = cur.some((t) => t.toLowerCase() === key.toLowerCase() || t.toLowerCase() === label.toLowerCase());
  const next = has
    ? cur.filter((t) => t.toLowerCase() !== key.toLowerCase() && t.toLowerCase() !== label.toLowerCase())
    : [...cur, label];
  profile = await api('/api/profile', { method: 'PUT', body: { restrictions: next } });
  await renderProfile();
});

$('#pf-term-add').addEventListener('click', async () => {
  const term = $('#pf-term').value.trim();
  if (!term) return;
  const next = [...(profile.restriction_list || []), term];
  profile = await api('/api/profile', { method: 'PUT', body: { restrictions: next } });
  $('#pf-term').value = '';
  await renderProfile();
});

// i pasti si applicano subito: cambiare il numero cambia le caselle del piano,
// quindi conviene vederlo all'istante invece di aspettare "Salva profilo"
$('#pf-meals').addEventListener('change', async () => {
  try {
    await applicaPasti(Number($('#pf-meals').value));
    toast(`Piano aggiornato: ${etichettaPasti(Number($('#pf-meals').value))}`);
  } catch (err) {
    toast(err.message);
    await renderProfile();
  }
});

// gli argomenti delle notizie: un tocco li aggiunge o li toglie, e si salvano
// subito. Nessuno selezionato vuol dire "tutti".
$('#pf-news-topics').addEventListener('click', async (e) => {
  const k = e.target.dataset.news;
  if (!k) return;
  const cur = new Set((profile.news_topics || '').split(',').map((t) => t.trim()).filter(Boolean));
  if (cur.has(k)) cur.delete(k); else cur.add(k);
  profile = await api('/api/profile', { method: 'PUT', body: { news_topics: [...cur] } });
  await renderProfile();
  toast('Argomenti delle notizie aggiornati');
});

$('#pf-custom').addEventListener('click', async (e) => {
  const term = e.target.dataset.term;
  if (!term) return;
  const next = (profile.restriction_list || []).filter((t) => t !== term);
  profile = await api('/api/profile', { method: 'PUT', body: { restrictions: next } });
  await renderProfile();
});

$('#pf-save').addEventListener('click', async () => {
  profile = await api('/api/profile', {
    method: 'PUT',
    body: { full_name: $('#pf-name').value.trim(), onboarded: true },
  });
  toast('Profilo salvato');
  renderRecipes();
});

$('#pf-filter').addEventListener('change', () => {
  renderRecipes();
});

/* Il salvataggio dei dati si scarica con un semplice link, non con `fetch`:
   il browser deve gestire il file come un download, con la sua finestrella e il
   suo nome. Passando da `fetch` bisognerebbe ricostruire un blob e un link
   finto, e si perderebbero il nome suggerito dal server e la barra di
   avanzamento. Il file e' piccolo, quindi non serve nulla di piu' elaborato. */
$('#pf-backup').addEventListener('click', () => {
  window.location.href = '/api/backup';
  toast('Preparo la copia dei dati...');
});

/* Le copie automatiche si dicono nel Profilo, dove si parla dei dati: senza
   questa riga l'utente vedrebbe solo il pulsante per scaricarle e crederebbe
   di non averne nessuna. Se la richiesta fallisce non si dice niente: e' una
   informazione in piu', non una cosa per cui valga la pena mostrare un errore. */
async function mostraCopie() {
  const box = $('#pf-copie');
  if (!box) return;
  try {
    const d = await api('/api/copie');
    if (!d.quante) {
      box.textContent = 'La prima copia automatica arriva tra poco: il server la '
        + 'prende da solo ogni giorno senza che tu debba chiederla.';
      return;
    }
    const quando = d.ultima ? `L'ultima è del ${esc(d.ultima)}.` : '';
    box.innerHTML = `Il server ne tiene una al giorno, in automatico: `
      + `adesso ce ne sono <strong>${d.quante}</strong> (tiene le ultime ${d.conservate}). ${quando}`;
  } catch { /* niente: e' un'informazione in piu', non un errore da mostrare */ }
}

/* ---------- ricette preferite ---------- */

/* Selettore di ricette preferite, riusato dall'onboarding e dal Profilo.
   `onChange` riceve l'elenco aggiornato di id: ogni contesto decide quando
   salvare. Le classi (non gli id) tengono il selettore riutilizzabile piu' volte
   nella stessa pagina, e il disegno e' separato dalla ricerca per non far
   perdere il focus al campo mentre si digita. */
function favoritesPicker(box, recipes, selected, onChange) {
  const chosen = new Set(selected);
  box.innerHTML = `
    <input class="fav-search" type="search" placeholder="Cerca fra le ricette...">
    <p class="hint fav-count"></p>
    <div class="chips fav-chips"></div>`;
  const search = box.querySelector('.fav-search');
  const chips = box.querySelector('.fav-chips');
  const count = box.querySelector('.fav-count');

  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const list = recipes.filter((r) => r.name.toLowerCase().includes(q));
    chips.innerHTML = list.map((r) => `
      <button class="chip ${chosen.has(r.id) ? 'on' : ''}" data-fav="${r.id}">
        ${chosen.has(r.id) ? ico('star') : ico('star-o')} ${esc(r.name)}${r.conflicts && r.conflicts.length ? ' ' + ico('warn') : ''}
      </button>`).join('') || '<p class="muted">Nessuna ricetta trovata.</p>';
    count.textContent = chosen.size
      ? `${chosen.size} ${chosen.size === 1 ? 'ricetta scelta' : 'ricette scelte'}`
      : 'Nessuna ricetta scelta';
  };

  search.addEventListener('input', draw);
  chips.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-fav]');
    if (!btn) return;
    const id = Number(btn.dataset.fav);
    if (chosen.has(id)) chosen.delete(id); else chosen.add(id);
    draw();
    onChange([...chosen]);
  });
  draw();
}

/* Salva le preferite senza ridisegnare il profilo, cosi' il selettore non
   perde la ricerca appena digitata. */
async function saveFavorites(ids) {
  profile = await api('/api/profile', { method: 'PUT', body: { favorite_ids: ids } });
  recipesCache = [];
  return profile;
}

/* Passo 2 dell'onboarding (scelta delle preferite), richiamabile anche da solo:
   serve sia alla fine dell'onboarding completo sia a chi si era profilato prima
   che questa scelta esistesse. `onBack` assente significa che non c'e' un passo
   precedente a cui tornare. `preferite` e' passato dal chiamante perche' la
   scelta sopravviva a un andirivieni fra i due passi, che non salva nulla. */
async function openFavoritesStep(onBack, preferite) {
  preferite = preferite || new Set(profile.favorite_ids || []);
  showModal('Quali ricette ti piacciono?', `
    <p class="lead">${onBack ? 'Passo 4 di 4 · ' : ''}l'app parte con un
    <strong>ricettario italiano già pronto</strong><span id="ob-count"></span>: non devi
    inserire le ricette tu. Qui scegli quelle che ami: le ritrovi con il filtro
    <strong>Solo preferite</strong> nella scheda Ricette. Puoi cambiare la scelta quando
    vuoi dalla scheda <strong>Profilo</strong>.</p>
    <p class="lead">Per aggiungere una ricetta tua, dalla scheda Ricette premi
    <strong>+ Nuova ricetta</strong> e compila il modulo.</p>
    <div id="ob-favorites"></div>
    <div class="modal-foot">
      ${onBack ? '<button id="ob-back">Indietro</button>' : '<button id="ob-later">Più tardi</button>'}
      <button class="primary" id="ob-save">Salva e inizia</button>
    </div>
  `);
  const box = $('#ob-favorites');
  box.innerHTML = '<p class="muted">Carico le ricette...</p>';
  let list = [];
  try {
    list = await api('/api/recipes?full=1');
  } catch (err) {
    box.innerHTML = '<p class="muted">Non riesco a caricare le ricette.</p>';
  }
  if (!list.length) {
    box.innerHTML = '<p class="muted">Non ci sono ancora ricette: potrai sceglierle dopo averne create.</p>';
  } else {
    // il numero si legge dalle ricette che ci sono davvero: scritto a mano
    // diventerebbe sbagliato al primo ritocco del ricettario
    const count = $('#ob-count');
    if (count) count.textContent = ` (${list.length} ricette)`;
    favoritesPicker(box, list, [...preferite], (ids) => {
      preferite.clear();
      ids.forEach((i) => preferite.add(i));
    });
  }
  if (onBack) $('#ob-back').addEventListener('click', onBack);
  else $('#ob-later').addEventListener('click', async () => {
    // non riproporre a ogni avvio: la scelta resta disponibile nel Profilo
    profile = await api('/api/profile', { method: 'PUT', body: { fav_prompted: true } });
    hideModal();
    toast('Puoi scegliere le preferite quando vuoi dalla scheda Profilo');
  });
  $('#ob-save').addEventListener('click', async () => {
    profile = await api('/api/profile', {
      method: 'PUT',
      body: { favorite_ids: [...preferite], onboarded: true, fav_prompted: true },
    });
    hideModal();
    const n = preferite.size;
    toast(n ? `Profilo salvato con ${n} ${n === 1 ? 'ricetta preferita' : 'ricette preferite'}`
            : 'Profilo salvato');
    renderPlan();
  });
}

/* Onboarding in quattro passi: prima quanti pasti al giorno, poi allergie e
   intolleranze, poi gli argomenti delle notizie, infine le ricette preferite. Ogni passo salva il suo pezzo appena si va
   avanti, quindi chi chiude a meta' ritrova quanto dichiarato invece di
   ricominciare. */
async function openOnboarding() {
  const known = meta.allergens;
  // Bozza condivisa fra i passi. "Salta" porta al passo successivo senza salvare,
  // e da li' "Indietro" riporta al passo prima: senza questa copia nome, allergie,
  // pasti e preferite andrebbero persi a ogni andirivieni.
  const bozza = {
    nome: profile.full_name || '',
    pasti: profile.meals_per_day || 2,
    notizie: new Set((profile.news_topics || '').split(',').map((t) => t.trim()).filter(Boolean)),
    selected: known.filter((a) => (profile.restriction_list || []).some((t) =>
      t.toLowerCase() === a.key.toLowerCase() || t.toLowerCase() === a.label.toLowerCase())).map((a) => a.key),
    custom: (profile.restriction_list || []).filter((t) => !known.some((a) =>
      a.key.toLowerCase() === t.toLowerCase() || a.label.toLowerCase() === t.toLowerCase())),
  };
  const preferite = new Set(profile.favorite_ids || []);

  // Passo 1: quanti pasti al giorno.
  const passoPasti = () => {
    const opzioni = [1, 2, 3, 4, 5];
    showModal('Quanti pasti al giorno?', `
      <p class="lead">Passo 1 di 4 · scegli quanti pasti vuoi pianificare ogni giorno.
      Il piano mostra una casella per ciascuno: puoi cambiare quando vuoi dalla scheda
      <strong>Profilo</strong>.</p>
      <div id="ob-meals" class="meal-choice">
        ${opzioni.map((n) => `
          <button class="meal-opt ${bozza.pasti === n ? 'on' : ''}" data-meals="${n}">
            <span class="meal-num">${n}</span>
            <span class="meal-names">${(((meta.meal_sets || {})[String(n)]) || []).join('<br>')}</span>
          </button>`).join('')}
      </div>
      <div class="modal-foot">
        <button id="ob-meals-next" class="primary">Avanti</button>
      </div>
    `);
    $('#ob-meals').addEventListener('click', (e) => {
      const b = e.target.closest('.meal-opt');
      if (!b) return;
      bozza.pasti = Number(b.dataset.meals);
      $$('#ob-meals .meal-opt').forEach((x) => x.classList.toggle('on', x === b));
    });
    $('#ob-meals-next').addEventListener('click', async () => {
      try {
        await applicaPasti(bozza.pasti);
      } catch (err) {
        toast(err.message);
      }
      passoAllergie();
    });
  };

  const passoAllergie = () => {
    showModal('Benvenuto su Il Maggiordomo', `
      <p class="lead">Passo 2 di 4 · dichiara allergie e intolleranze: le ricette che le
      contengono verranno segnalate. Puoi modificare tutto in seguito dalla scheda
      <strong>Profilo</strong>.</p>
      <div class="field"><label>Nome (facoltativo)</label><input id="ob-name" placeholder="Come ti chiami?" value="${esc(bozza.nome)}"></div>
      <div class="field"><label>Seleziona ciò che ti riguarda</label>
        <div id="ob-allergens" class="chips"></div>
        <div class="row">
          <input id="ob-term" placeholder="Altro termine (es. nichel, fruttosio)">
          <button id="ob-term-add">Aggiungi</button>
        </div>
        <div id="ob-custom" class="chips"></div>
      </div>
      <div class="banner"><strong>${ico('warn')} Controlli indicativi</strong>
        <p>Le allerte derivano dal nome degli ingredienti e non sostituiscono la lettura
        dell'etichetta né il parere del medico.</p></div>
      <div class="modal-foot">
        <button id="ob-back">Indietro</button>
        <span class="spacer"></span>
        <button id="ob-skip">Salta</button>
        <button class="primary" id="ob-next">Avanti</button>
      </div>
    `);

    const chipsBox = $('#ob-allergens');
    const drawChips = () => {
      chipsBox.innerHTML = known.map((a) =>
        `<button class="chip ${bozza.selected.includes(a.key) ? 'on' : ''}" data-key="${a.key}">${esc(a.label)}</button>`).join('');
    };
    const drawCustom = () => {
      $('#ob-custom').innerHTML = bozza.custom.map((t) => `<button class="chip on" data-rm="${esc(t)}">${esc(t)} ${ico('close', 'ico-mini')}</button>`).join('');
    };
    drawChips();
    drawCustom();
    chipsBox.addEventListener('click', (e) => {
      const k = e.target.dataset.key;
      if (!k) return;
      bozza.selected = bozza.selected.includes(k)
        ? bozza.selected.filter((x) => x !== k) : [...bozza.selected, k];
      drawChips();
    });
    $('#ob-term-add').addEventListener('click', () => {
      const t = $('#ob-term').value.trim();
      if (!t || bozza.custom.includes(t)) return;
      bozza.custom.push(t);
      $('#ob-term').value = '';
      drawCustom();
    });
    $('#ob-custom').addEventListener('click', (e) => {
      const t = e.target.dataset.rm;
      if (t) { bozza.custom = bozza.custom.filter((x) => x !== t); drawCustom(); }
    });

    const salvaRestrizioni = async () => {
      bozza.nome = $('#ob-name').value.trim();
      const terms = [...bozza.selected.map((k) => labelOf(k)), ...bozza.custom];
      profile = await api('/api/profile', {
        method: 'PUT',
        body: { full_name: bozza.nome, restrictions: terms },
      });
    };

    // 'Indietro' non salva: la bozza conserva le scelte fatte, cosi' tornando
    // avanti non si riparte da zero
    $('#ob-back').addEventListener('click', passoPasti);
    $('#ob-skip').addEventListener('click', () => {
      bozza.nome = $('#ob-name').value.trim();
      passoNotizie();
    });
    $('#ob-next').addEventListener('click', async () => {
      await salvaRestrizioni();
      passoNotizie();
    });
  };

  // Passo 3: gli argomenti delle notizie. Nessuno selezionato vuol dire "tutti":
  // non si vuole una sezione notizie vuota per chi non ha ancora scelto.
  const passoNotizie = () => {
    showModal('Cosa ti interessa leggere?', `
      <p class="lead">Passo 3 di 4 · scegli gli argomenti delle notizie. Le notizie in
      home e nella scheda TV mostreranno solo questi. Nessuno selezionato vuol dire
      <strong>tutti</strong>.</p>
      <div id="ob-news" class="chips">
        ${(meta.news_topics || []).map((t) => `
          <button class="chip ${bozza.notizie.has(t.key) ? 'on' : ''}" data-news="${t.key}">${esc(t.label)}</button>`).join('')}
      </div>
      <div class="modal-foot">
        <button id="ob-back">Indietro</button>
        <span class="spacer"></span>
        <button id="ob-skip">Salta</button>
        <button class="primary" id="ob-news-next">Avanti</button>
      </div>
    `);
    $('#ob-news').addEventListener('click', (e) => {
      const k = e.target.dataset.news;
      if (!k) return;
      if (bozza.notizie.has(k)) bozza.notizie.delete(k); else bozza.notizie.add(k);
      e.target.classList.toggle('on', bozza.notizie.has(k));
    });
    $('#ob-back').addEventListener('click', passoAllergie);
    const avanti = async () => {
      try {
        profile = await api('/api/profile', { method: 'PUT', body: { news_topics: [...bozza.notizie] } });
      } catch (err) { toast(err.message); }
      openFavoritesStep(passoNotizie, preferite);
    };
    $('#ob-skip').addEventListener('click', () => openFavoritesStep(passoNotizie, preferite));
    $('#ob-news-next').addEventListener('click', avanti);
  };

  passoPasti();
}

/* Il menù di benvenuto: subito dopo aver creato una casa, un riepilogo di cosa
   sa fare l'app. E' **saltabile** — chi vuole iniziare a usarla non deve leggere
   tutto — e si mostra una volta sola, subito dopo la creazione, quando l'utente
   non sa ancora cosa cercare e le sezioni da sole non lo dicono. */
function mostraBenvenuto() {
  const punti = [
    { ico: 'cucina', titolo: 'Cucina', testo: 'Piano dei pasti, ricette già pronte e una lista della spesa che si calcola da sola.' },
    { ico: 'appunti', titolo: 'Appunti', testo: 'Lavori in corso, calendario degli impegni e magazzino di quello che si tiene in casa.' },
    { ico: 'faq', titolo: 'FAQ', testo: 'Wi-Fi, contatti, codici: le informazioni utili sempre a portata di mano.' },
    { ico: 'tv', titolo: 'TV e GYM', testo: 'Playlist video e allenamento, con le notizie filtrate sui tuoi interessi.' },
  ];
  showModal('Benvenuto nel tuo Maggiordomo', `
    <p class="lead">La casa è pronta. Ecco cosa puoi fare — lo ritrovi tutto
    dalla <strong>home</strong>.</p>
    <ul class="welcome-list">
      ${punti.map((p) => `<li><span class="welcome-ico" aria-hidden="true">${ico(p.ico)}</span>
        <span><strong>${p.titolo}</strong> — ${p.testo}</span></li>`).join('')}
    </ul>
    <div class="modal-foot">
      <button id="wb-skip">Salta</button>
      <button class="primary" id="wb-inizia">Inizia a usarla</button>
    </div>
  `);
  $('#wb-skip').addEventListener('click', hideModal);
  $('#wb-inizia').addEventListener('click', hideModal);
}

/* ---------- modale ---------- */
function showModal(title, html) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = html;
  $('#modal').classList.remove('hidden');
}
function hideModal() { $('#modal').classList.add('hidden'); }
$('#modal-close').addEventListener('click', hideModal);
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') hideModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideModal(); });

/* ---------- schede ---------- */
function switchTab(nome) {
  const btn = $(`#tabs button[data-tab="${nome}"]`);
  if (btn) btn.click();
}

/* ---------- datalist ---------- */
async function loadIngredientsDatalist() {
  const items = await api('/api/ingredients');
  $('#ingredient-list').innerHTML = items.map((i) => `<option value="${esc(i.name)}">`).join('');
}

/* ---------- accesso ----------
   Con case separate la password non e' un optional: senza, chiunque abbia il
   link scriverebbe il nome di un'altra casa e ne leggerebbe i dati. La sessione
   la tiene il server in un biscotto firmato, quindi qui non si salva nulla:
   si chiede a /api/session chi e' collegato. */
async function avviaAccesso() {
  mostraAccesso();
  await caricaCaseEsistenti();
  $('#accesso-form').addEventListener('submit', entra);
  $('#nuova-form').addEventListener('submit', creaCasa);
  // Il sensore indirizza alla casa del dispositivo: c'e' se il dispositivo ha
  // un sensore **e** custodisce gia' una chiave (cioe' ha creato una casa).
  // Senza chiave non c'e' niente da riconoscere, e si entra con nome e password.
  const puoBio = bioDisponibile() && !!bioChiave();
  if (puoBio) $('#acc-bio').classList.remove('hidden');
  $('#acc-bio').addEventListener('click', () => entraConSensore());
  $('#acc-crea').addEventListener('click', () => {
    $('#accesso-form').classList.add('hidden');
    $('#acc-crea').classList.add('hidden');
    $('#nuova-form').classList.remove('hidden');
    // dirlo prima di creare: il dispositivo senza sensore entrera' col nome e
    // la password, e saperlo evita di aspettarsi un accesso che non arrivera'
    mostraNota('#new-bio-nota', bioDisponibile()
      ? 'La casa sarà collegata al sensore di questo dispositivo.'
      : 'Questo dispositivo non ha un sensore: entrerai con nome e password.');
    $('#new-nome').focus();
  });
  $('#new-annulla').addEventListener('click', () => {
    $('#nuova-form').classList.add('hidden');
    $('#accesso-form').classList.remove('hidden');
    $('#acc-crea').classList.remove('hidden');
    nascondiErrore('#new-errore');
  });
  $('#acc-nome').focus();
  // All'avvio si prova **direttamente** il sensore, senza aspettare un click:
  // e' l'utente a chiederlo. Se non riesce (nessuna casa per questo dispositivo,
  // o il browser vuole un gesto) non si mostra nessun errore: resta il pulsante.
  if (puoBio) entraConSensore({ auto: true });
}

function mostraNota(sel, messaggio) {
  const el = $(sel);
  if (!el) return;
  el.textContent = messaggio;
  el.hidden = !messaggio;
}

/* L'accesso col sensore: indirizza alla casa legata a questo dispositivo. Non
   sostituisce la password — la chiave del dispositivo **e'** il permesso che il
   sensore custodisce. Se il dispositivo non conosce case, si ripiega sull'accesso
   normale. */
async function entraConSensore(opts = {}) {
  if (!bioDisponibile()) {
    if (!opts.auto) toast('Questo dispositivo non ha un sensore');
    return;
  }
  const chiave = bioChiave();
  if (!chiave) {
    if (!opts.auto) toast('Nessuna casa riconosciuta su questo dispositivo');
    return;
  }
  nascondiErrore('#acc-errore');
  try {
    await bioVerifica();
    await api('/api/login-biometria', { method: 'POST', body: { chiave } });
    sessionStorage.removeItem('maggiordomo-errore');
    await avviaApp();
  } catch (e) {
    // in automatico il guasto non si annuncia: il sensore potrebbe non essere
    // ancora pronto, e un errore all'avvio confonderebbe. Resta il pulsante.
    if (!opts.auto) mostraErrore('#acc-errore', e.message || 'Non riconosciuto');
  }
}

function mostraAccesso() {
  // la testata e le schede vivono dentro #app, che parte nascosto: basta
  // togliere la home, il resto resta com'e'
  // il titolo si scrive solo qui: sulla schermata di accesso la scheda del
  // browser mostrerebbe l'indirizzo invece del nome dell'app
  document.title = 'Il Maggiordomo';
  $('#accesso').classList.remove('hidden');
  $('#home').classList.add('hidden');
}

function nascondiErrore(sel) {
  const el = $(sel);
  el.hidden = true;
  el.textContent = '';
}

function mostraErrore(sel, messaggio) {
  const el = $(sel);
  el.textContent = messaggio;
  el.hidden = false;
}

/* Avviso d'avvio quando la casa e' **gia'** collegata. Diverso dall'errore
   dell'accesso: li' le credenziali possono essere sbagliate e si resta sulla
   schermata di accesso, qui l'utente e' dentro e il guasto e' un altro — quindi
   niente ritorno all'accesso, che gli farebbe credere di aver sbagliato la
   password. Il pulsante "Ricarica" e' l'unica azione sensata. */
function mostraErroreApp(messaggio) {
  const testo = $('#errore-app-testo');
  if (!testo) return;   // pagina senza l'avviso: non e' un errore in se'
  testo.textContent = messaggio;
  $('#errore-app').classList.remove('hidden');
}

function nascondiErroreApp() {
  const el = $('#errore-app');
  if (el) el.classList.add('hidden');
}
$('#errore-app-ricarica')?.addEventListener('click', () => location.reload());
$('#errore-app-chiudi')?.addEventListener('click', nascondiErroreApp);

async function caricaCaseEsistenti() {
  try {
    const caseEsistenti = await api('/api/houses');
    $('#case-esistenti').innerHTML = caseEsistenti
      .map((c) => `<option value="${esc(c.nome)}">`).join('');
  } catch (e) {
    // l'elenco e' solo un suggerimento: senza, si scrive il nome a mano
  }
}

async function entra(evento) {
  evento.preventDefault();
  nascondiErrore('#acc-errore');
  const bottone = $('#acc-entra');
  bottone.disabled = true;
  try {
    // gli spazi ai bordi li toglie anche il server: si tolgono qui perche' il
    // campo e' nascosto, e uno spazio incollato per sbaglio non si vede
    await api('/api/login', {
      method: 'POST',
      body: {
        nome: $('#acc-nome').value.trim(),
        password: $('#acc-password').value.trim(),
      },
    });
    sessionStorage.removeItem('maggiordomo-errore'); // la sessione e' nuova
    await avviaApp();
  } catch (e) {
    mostraErrore('#acc-errore', e.message || 'Nome o password non corretti');
    $('#acc-password').value = '';
    $('#acc-password').focus();
  } finally {
    bottone.disabled = false;
  }
}

// Rende visibile la password: il campo la nasconde, e su un telefono con la
// correzione automatica non si nota se una lettera e' cambiata o se e' rimasto
// uno spazio. Toglierlo dal campo e' l'unico modo di vedere cosa si e' scritto.
$('#acc-mostra').addEventListener('change', (e) => {
  $('#acc-password').type = e.target.checked ? 'text' : 'password';
});

async function creaCasa(evento) {
  evento.preventDefault();
  nascondiErrore('#new-errore');
  const bottone = $('#new-crea');
  bottone.disabled = true;
  try {
    // Chiedi il sensore **prima** di creare: la chiave del dispositivo va al
    // server, che la lega alla casa, cosi' la volta dopo il solo sensore
    // indirizza qui. Se il dispositivo non ha un sensore si crea lo stesso e si
    // entrera' col nome e la password.
    let chiave = '';
    if (bioDisponibile()) {
      try {
        await bioVerifica();
        chiave = bioChiave();
        if (!chiave) { chiave = bioNuovaChiave(); localStorage.setItem(BIO_STORE, chiave); }
      } catch (_e) {
        // sensore rifiutato: si crea comunque, senza legame biometrico
        chiave = '';
      }
    }
    await api('/api/houses', {
      method: 'POST',
      body: {
        nome: $('#new-nome').value,
        password: $('#new-password').value,
        playlist: $('#new-playlist').value.trim(),
        chiave,
      },
    });
    // La casa e' nuova: il menù di benvenuto la accoglie. `init()` lo apre da
    // solo (vedi il flag), perche' e' li' che la home e' pronta.
    casaAppenaCreata = true;
    await avviaApp();
  } catch (e) {
    mostraErrore('#new-errore', e.message || 'Non è stato possibile creare la casa');
  } finally {
    bottone.disabled = false;
  }
}

async function esci() {
  await api('/api/logout', { method: 'POST', body: {} });
  location.reload();
}

/** Load della pagina: si entra solo se c'e' una casa collegata.

    I due guasti sono diversi e vanno detti in modo diverso. Se la **sessione**
    non risponde non si sa chi e' collegato, quindi si mostra l'accesso. Se la
    sessione c'e' ma `init()` fallisce, l'utente e' **dentro**: rimandarlo
    all'accesso gli farebbe credere di aver sbagliato la password, mentre il
    guasto e' un altro. E' il caso del `ReferenceError` di `caricaVoci`, che
    faceva sembrare l'app "bloccata e chiusa" proprio dopo un accesso riuscito.
    Qui si tiene la home e si mostra un avviso con "Ricarica". */
async function avviaApp() {
  let sessione;
  try {
    sessione = await api('/api/session');
  } catch (e) {
    // non si sa nemmeno chi e' collegato: meglio l'accesso che una pagina vuota
    mostraAccesso();
    mostraErrore('#acc-errore', e.message || 'Il server non risponde');
    return;
  }
  if (!sessione.authenticated) {
    await avviaAccesso();
    return;
  }
  try {
    await init();
  } catch (e) {
    mostraErroreApp("Si è verificato un errore nell'avvio dell'app. "
      + 'Ricarica la pagina; se il problema resta, segnalalo.');
  }
}

/* ---------- init ---------- */
async function init() {
  $('#accesso').classList.add('hidden');
  $('#home').classList.remove('hidden');
  $('#esci').addEventListener('click', esci);
  meta = await api('/api/meta');
  MEALS = meta.meals;
  allergenLabels = Object.fromEntries(meta.allergens.map((a) => [a.key, a.label]));
  $('#unit-list').innerHTML = meta.units.map((u) => `<option value="${u}">`).join('');
  $('#shop-cat').innerHTML = meta.categories.map((c) => `<option>${esc(c)}</option>`).join('');
  await loadIngredientsDatalist();
  photoFiles = await api('/api/recipe-images');
  profile = await api('/api/profile');
  await renderPlan();
  // La prima schermata resta la home: le domande iniziali (pasti, allergie,
  // preferite) riguardano la cucina, quindi si aprono entrando in Cucina e non
  // addosso a chi sta andando negli Appunti.
  if (casaAppenaCreata) {
    // casa appena creata: invece delle domande del profilo (gia' chieste durante
    // la creazione) si accoglie con il menù che dice cosa sa fare l'app
    casaAppenaCreata = false;
    mostraBenvenuto();
  } else {
    mostraInvitoProfilo();
  }
  // il riepilogo si riempie da solo: se una delle fonti non risponde, le altre
  // si mostrano lo stesso (vedi renderHomeOggi)
  renderHomeOggi();
  renderHomeCalendario();
  renderHomeNotizie();
  // i promemoria del sistema: se il permesso c'e' gia' si parte, altrimenti il
  // pulsante nel calendario lo chiede da un tocco (mai da soli: un browser
  // blocca la richiesta senza gesto, e il permesso negato non si riprende)
  avviaPromemoria();
}

/* Riepilogo della giornata in home: i pasti di oggi, le pulizie di oggi, gli
   impegni che avvisano adesso e cosa sta per scadere in dispensa. Non e' una
   nuova sezione, e' la home che dice qualcosa invece di essere solo un menu.
   Gli impegni di domani entrano qui come una riga «Domani: …»: la sezione
   «Domani» a parte e' stata tolta dalla home su richiesta dell'utente.

   Le fonti si chiedono in parallelo e ognuna fallisce per conto suo: un errore
   sul calendario non deve far sparire i pasti. Se non c'e' niente da dire il
   riquadro resta nascosto. */
async function renderHomeOggi() {
  const box = $('#home-oggi');
  if (!box) return;
  const oggi = iso(new Date());
  const domani = iso(new Date(Date.now() + 86400000));
  const esiti = await Promise.all([
    api(`/api/plan?start=${oggi}&end=${oggi}`).catch(() => []),
    api(`/api/appointments?giorno=${oggi}`).catch(() => null),
    api('/api/pantry').catch(() => []),
    // gli impegni di domani si chiedono a parte: `prossimi` copre i promemoria
    // scattati e gli arretrati, non le cose di domani che non avvisano ancora
    api(`/api/appointments?giorno=${domani}`).catch(() => null),
  ]);
  const [pasti, appuntamenti, dispensa, domaniApp] = esiti;

  const pastiHtml = pasti.length
    ? `<div class="oggi-riga"><span class="oggi-ico" aria-hidden="true">${ico('cucina')}</span>
         <span class="oggi-txt">Oggi si mangia: <strong>${
           pasti.map((p) => `${esc(p.recipe_name)} <span class="oggi-meal">(${esc(p.meal)})</span>`).join(', ')
         }</strong></span></div>`
    : '';

  // Gli impegni di oggi: i promemoria scattati e le cose in ritardo. Li manda
  // `prossimi`, che copre i promemoria fino al giorno stesso e gli arretrati.
  // Solo questi: gli impegni di oggi senza promemoria li mostra il calendario
  // qui sotto, con il puntino sul giorno.
  const avvisi = appuntamenti?.prossimi || [];
  const unaVoce = (a) =>
    `<strong>${esc(a.title)}</strong>${a.quando_detto ? ` — ${esc(a.quando_detto)}` : ''}`;
  const appHtml = avvisi.length
    ? `<div class="oggi-riga"><span class="oggi-ico" aria-hidden="true">${ico('cal')}</span>
         <span class="oggi-txt">${avvisi.slice(0, 3).map(unaVoce).join('<br>')}${
           avvisi.length > 3 ? `<br>e altri ${avvisi.length - 3}` : ''}</span></div>`
    : '';

  // Domani: gli impegni non ancora chiusi. Sapere stasera che domani c'e' il
  // dentista e' utile — quelli che non avvisano ancora non stanno in `prossimi`.
  // Una riga sola, per non raddoppiare il riquadro «Domani» piu' sotto.
  const impegniDomani = (domaniApp?.appointments || []).filter((a) => !a.done);
  const domaniHtml = impegniDomani.length
    ? `<div class="oggi-riga"><span class="oggi-ico" aria-hidden="true">${ico('arrow-ur')}</span>
         <span class="oggi-txt">Domani: ${impegniDomani.slice(0, 3).map((a) =>
           `<strong>${esc(a.title)}</strong>${a.time ? ` alle ${esc(a.time)}` : ''}`
         ).join(', ')}${impegniDomani.length > 3 ? ` e altri ${impegniDomani.length - 3}` : ''}</span></div>`
    : '';

  // quello che scade entro pochi giorni: e' l'informazione che si perde piu'
  // facilmente restando in dispensa
  const inScadenza = (dispensa || []).filter((v) => {
    const s = statoScadenza(v.expires_at);
    return s.classe === 'scad-oltre' || s.classe === 'scad-vicino';
  });
  const scadHtml = inScadenza.length
    ? `<div class="oggi-riga"><span class="oggi-ico" aria-hidden="true">${ico('clock')}</span>
         <span class="oggi-txt">In dispensa sta per scadere: <strong>${
           inScadenza.slice(0, 4).map((v) => esc(v.name)).join(', ')
         }</strong>${inScadenza.length > 4 ? ` e altri ${inScadenza.length - 4}` : ''}</span></div>`
    : '';

  const contenuto = pastiHtml + appHtml + domaniHtml + scadHtml;
  if (!contenuto) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.innerHTML = `<h2 class="oggi-titolo">Oggi</h2>${contenuto}`;
  box.classList.remove('hidden');
}

/* Il calendario degli impegni in fondo alla home: la stessa griglia del mese
   della scheda Calendario, ma in sola lettura. Il mese si sfoglia qui (vive in
   `homeCalVista`, indipendente da `calVista`), i giorni occupati hanno il loro
   puntino, e cliccando un giorno si apre il Calendario nei Appunti — dove si
   aggiunge, si modifica e si segna come fatto. Se il server non risponde il
   riquadro resta nascosto: un calendario vuoto in home e' peggio di nessuno. */
async function renderHomeCalendario() {
  const box = $('#home-cal');
  if (!box) return;
  if (!calMeta.categories.length) {
    try { calMeta = await api('/api/calendario/meta'); } catch (e) { box.classList.add('hidden'); return; }
  }
  let dati;
  try { dati = await api('/api/appointments' + (homeCalVista ? `?mese=${homeCalVista}` : '')); }
  catch (e) { box.classList.add('hidden'); return; }
  if (!homeCalVista) homeCalVista = `${dati.mese.anno}-${pad(dati.mese.mese)}`;
  const m = dati.mese;
  $('#home-cal-mese').textContent = `${calMeta.months[m.mese - 1]} ${m.anno}`;
  const perGiorno = {};
  (dati.appointments || []).forEach((a) => {
    (perGiorno[a.when_date] = perGiorno[a.when_date] || []).push(a);
  });
  const oggi = iso(new Date());
  const sett = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'];
  $('#home-cal-grid').innerHTML = `
    <div class="cal-sett">${sett.map((s) => `<span>${s}</span>`).join('')}</div>
    <div class="cal-celle">${m.celle.map((c) => {
      const voci = perGiorno[c.iso] || [];
      const cls = [
        'cal-cella',
        c.nel_mese ? '' : 'fuori',
        c.weekend ? 'weekend' : '',
        c.iso === oggi ? 'oggi' : '',
        voci.length ? 'occupato' : '',
      ].filter(Boolean).join(' ');
      return `<button class="${cls}" data-giorno="${c.iso}">
          <span class="cal-num">${c.giorno}</span>
          <span class="cal-punti">${voci.slice(0, 3).map((v) =>
            `<span class="cal-dot" style="background:var(${calMeta.category_colors[v.category]})"></span>`).join('')}</span>
        </button>`;
    }).join('')}</div>`;
  box.classList.remove('hidden');
}

$('#home-cal-prev').addEventListener('click', () => {
  const [a, mm] = homeCalVista.split('-').map(Number);
  const d = new Date(a, mm - 2, 1);
  homeCalVista = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  renderHomeCalendario();
});
$('#home-cal-next').addEventListener('click', () => {
  const [a, mm] = homeCalVista.split('-').map(Number);
  const d = new Date(a, mm, 1);
  homeCalVista = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  renderHomeCalendario();
});
$('#home-cal-grid').addEventListener('click', (e) => {
  const cella = e.target.closest('.cal-cella');
  if (!cella) return;
  // il Calendario nei Appunti si apre sullo stesso mese e sullo stesso giorno
  calVista = homeCalVista;
  calGiorno = cella.dataset.giorno;
  apriSezione('progetti');
  switchTab('calendario');
});
$('#home-cal-apri').addEventListener('click', () => {
  calVista = homeCalVista;
  apriSezione('progetti');
  switchTab('calendario');
});

$('#home-notizie-apri').addEventListener('click', () => {
  apriSezione('tv');
});

async function renderHomeNotizie() {
  const box = $('#home-notizie');
  if (!box) return;
  let dati;
  try { dati = await api('/api/notizie'); }
  catch (e) { box.classList.add('hidden'); return; }
  const notizie = dati.notizie || [];
  if (!notizie.length) { box.classList.add('hidden'); return; }
  // In home se ne mostrano al massimo dieci: e' un assaggio, non l'elenco
  // completo. La sezione TV resta con tutte quelle della cache (`MAX_NOTIZIE`,
  // 20): il taglio e' della home, non del feed.
  const inHome = notizie.slice(0, 10);
  // solo i titoli, con fonte e data: la home rimanda alla TV per il resto
  $('#home-notizie-elenco').innerHTML = inHome.map((n) => `
    <article class="tv-notizia">
      <a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">
        <span class="tv-notizia-titolo">${esc(senzaEmoji(n.titolo))}</span>
        <span class="tv-notizia-fonte">${esc(n.fonte || '')}${
          n.data ? ` · ${esc(n.data.slice(0, 10))}` : ''} · apri la fonte ↗</span>
      </a>
    </article>`).join('');
  box.classList.remove('hidden');
}

// All'avvio non si carica niente: prima si chiede al server chi e' collegato.
// `avviaApp` decide se mostrare la home o la schermata di accesso.
avviaApp();

/** Prima apertura: segnala sulla scheda Cucina che c'e' da completare il profilo. */
function mostraInvitoProfilo() {
  if (profile.onboarded && profile.fav_prompted) return;
  const card = $('.home-card[data-section="cucina"]');
  if (card && !card.querySelector('.home-todo')) {
    const tag = document.createElement('span');
    tag.className = 'home-todo';
    tag.textContent = 'Da completare';
    card.appendChild(tag);
  }
}

/** Le domande iniziali si aprono entrando in Cucina. */
function avviaProfiloSeServe() {
  if (!profile.onboarded) openOnboarding();
  // profilo gia' fatto ma preferite mai chieste (utenti precedenti): solo il passo 2
  else if (!profile.fav_prompted) openFavoritesStep();
}
