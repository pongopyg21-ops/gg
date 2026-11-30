"""Script di avvio, Windows e pubblicazione.

Fixture in `conftest.py`; helper in `test_comuni.py`. Test estratti
da `test_cucina.py`, spezzato per modulo.
"""
from test_comuni import *  # noqa: F401,F403



def test_avvia_accende_anche_la_sorveglianza():
    """`./avvia.sh` da solo deve bastare: dopo ogni ricreazione del container la
    sorveglianza andava riaccesa a mano ed era il passo che si dimenticava, così
    il link restava a 502. Qui si guarda che l'accensione ci sia, che `stop`/lo
    `stop` di `ferma()` la spenga (altrimenti riavvia il server appena fermato) e
    che il richiamo dal sorvegliante non la riaccenda (ricorsione infinita)."""
    avvia = open(f"{BASE_APP}/avvia.sh", encoding="utf-8").read()
    sorveglia = open(f"{BASE_APP}/sorveglia.sh", encoding="utf-8").read()

    assert "avvia_sorveglianza()" in avvia, "manca l'accensione della sorveglianza"
    assert "avvia_sorveglianza" in avvia.split("avvia() {", 1)[1], \
        "avvia() deve chiamarla, non solo definirla"
    assert "ferma_sorveglianza" in avvia.split("ferma() {", 1)[1], \
        "ferma() deve spegnere la sorveglianza prima del server"
    assert "MAGGIORDOMO_SORVEGLIA_GIRO" in avvia
    assert "MAGGIORDOMO_SORVEGLIA_GIRO" in sorveglia, \
        "il sorvegliante deve esportare il freno prima di richiamare avvia.sh"
    # il freno e' un export, non una semplice menzione
    assert "export MAGGIORDOMO_SORVEGLIA_GIRO=1" in sorveglia
    # e lo script sa accendere la sorveglianza da solo
    assert "sorveglianza|sorveglia)" in avvia








def test_windows_avvia_dietro_il_tunnel(client):
    """Su Windows l'app sta dietro Tailscale Funnel (o Cloudflare, o nginx):
    `avvia.bat` deve dirlo all'app, altrimenti vede l'indirizzo del tunnel al
    posto di quello di chi bussa e il freno ai tentativi conta tutti insieme.

    Dimenticarlo non rompe niente in modo visibile — l'app funziona — quindi si
    scoprirebbe solo dal sintomo sbagliato (qualcuno che aspetta senza motivo)."""
    bat = open(f"{BASE_APP}/windows/avvia.bat", encoding="utf-8").read()
    assert "DIETRO_PROXY=1" in bat, "avvia.bat non dichiara di stare dietro un proxy"
    # e la funzione che lo legge esiste davvero lato server
    app_py = open(f"{BASE_APP}/app.py", encoding="utf-8").read()
    assert "DIETRO_PROXY" in app_py and "ProxyFix" in app_py

def test_verifica_pubblico_controlla_le_tre_cose(client):
    """`verifica-pubblico.bat` e' il controllo da fare quando il tunnel sembra
    attivo ma il telefono non carica: le tre cause si confondono fra loro, e se
    ne dimenticasse una il suo verdetto mentirebbe. Deve guardare il tunnel, se
    l'app risponde, e se `DIETRO_PROXY` e' dichiarato in `avvia.bat`.

    Si guarda il file vero: il lavoro sta nel `.ps1` e il `.bat` lo chiama, per
    la stessa ragione per cui esiste `indirizzo.ps1`."""
    bat = open(f"{BASE_APP}/windows/verifica-pubblico.bat", encoding="utf-8").read()
    ps1 = open(f"{BASE_APP}/windows/verifica-pubblico.ps1", encoding="utf-8").read()
    # il .bat non fa il lavoro: chiama il .ps1 accanto a se'
    assert "verifica-pubblico.ps1" in bat
    # 1. il tunnel: si cerca l'indirizzo https invece di fidarsi del codice di
    # uscita, che cambia fra versioni di Tailscale
    assert "funnel status" in ps1 and "https://" in ps1
    # 2. l'app che risponde
    assert "Invoke-WebRequest" in ps1
    # 3. DIETRO_PROXY dichiarato nel file che comanda davvero
    assert 'set "DIETRO_PROXY=1"' in ps1




def test_il_comando_pubblica_rifiuta_senza_credenziali():
    """Il push non deve mai partire senza un modo di autenticarsi: senza, git
    chiederebbe l'username a un terminale che non c'e' e il fallimento sembrerebbe
    un problema di rete. Si esegue lo script vero senza token e **senza chiave SSH**
    (il percorso della chiave si punta a un file inesistente), e si guarda che
    rifiuti dicendo cosa serve, invece di tentare un push a vuoto.

    E' il difetto che ha lasciato commit non pubblicati credendo che il token ci
    fosse: la variabile puo' esistere ma essere vuota, ed e' lo stesso."""
    import os
    import subprocess
    ambiente = dict(os.environ)
    for nome in ("GITHUB_TOKEN", "GH_TOKEN", "GIT_SSH_COMMAND"):
        ambiente.pop(nome, None)
    ambiente["MAGGIORDOMO_SSH_CONFIG"] = "/nonexistent/ssh/config"
    esito = subprocess.run(["./avvia.sh", "pubblica"], cwd=BASE_APP,
                           env=ambiente, capture_output=True, text=True)
    assert esito.returncode != 0, "senza credenziali il push non deve riuscire"
    assert "autenticarsi" in esito.stdout.lower()
    # e niente push a vuoto: la URL non deve comparire con credenziali dentro
    assert "@github.com" not in esito.stdout + esito.stderr
