# Gestione centrale Superuser — 7 dicembre 2026

Branch: `feat/admin-su-crud-20261207`. Richiesta: CRUD SU e consultazione automatica NSU dall'ADMIN, senza migrare schede amministrative dei browser. Il rilascio in produzione richiede approvazione dopo la Preview.

## Sorgenti completi

- `lib/adminSuperusers.ts`: azioni CRUD e DTO amministrativi; lettura paginata SU e directory NSU esistenti, controlli concorrenza e dipendenze.
- `api/admin/login.ts`: dispatch nello stesso endpoint/serverless, autenticazione ADMIN esistente, stato SU su login e operazioni SU; JWT NSU invariati.
- `api/openai/create-link-one-time.ts`: controllo SU e registrazione atomica accesso/indice.
- `lib/continuaTuGuest.ts`: registrazione atomica per GHOST già creato manualmente.
- `tests/admin-superusers.integration.mjs`: test isolato con Redis reale locale, senza accessi cloud o invii email.

## Interfaccia API

POST `/api/admin/login`, `Authorization: Bearer <JWT ADMIN>`. Stessa gestione CORS esistente; nessun ruolo SU/NSU ammesso alle nuove operazioni.

Azioni: `admin_su_list` (cursore SCAN stringa, iniziale `0`, terminare quando torna `0`), `admin_su_get`, `admin_su_create`, `admin_su_update`, `admin_su_password`, `admin_su_status`, `admin_su_delete`, `admin_su_remove_nsu`.

Le operazioni di modifica richiedono `su_name` e `revision` letti dalla scheda. Un conflitto restituisce 409, senza sovrascrivere l'altra modifica. `su_create`, vecchia azione amministrativa, resta disponibile solo come creazione: un nome già usato restituisce 409 e non cambia password o metadati.

Parametri: `display_name`, `su_email`, `su_cell`, `hub_url`, `organization_type`, `cei`, `contract` (null/Free/Family/Fantasy), `max_nsu` (null/intero 1–1000). Contratto e massimo NSU sono DESCRITTIVI: nessuna nuova applicazione di piani o quote. I campi mancanti nei record precedenti restano mancanti. L'aggiornamento mantiene hash password, data creazione e metadati sconosciuti. Reset password separato con PBKDF2; password mai restituite/salvate in chiaro.

`admin_su_get` aggiunge gli NSU indicizzati già presenti sul server: locali con credenziali, remoti con credenziali, accessi permanenti e OTL. Ogni accesso è una riga; i conteggi non rappresentano necessariamente persone univoche. Sono inclusi i disabilitati/scaduti. Nessun recupero di profili o storie dai browser. La scheda cerca anche i collegamenti storici non indicizzati e permette di rimuoverli con conferma esplicita, senza ricreare record o indici.

## Sospensione, dipendenze e sessioni

- Sospendere blocca nuovi login SU e le operazioni SU del dispatcher, inclusa la creazione NSU e OTL. Il reset password e i cambi stato ruotano la versione del JWT SU per queste operazioni. Il fallback WEB storico non aggira il rifiuto esplicito del server.
- NSU già autorizzati, OTL già emessi e AM rimangono utilizzabili secondo le autorizzazioni esistenti. Non si introduce un comando di blocco dell'intera organizzazione. Le altre funzioni/sessioni già avviate, inclusa Classroom, mantengono i controlli e le scadenze originarie: non sono state modificate.
- GHOST è sempre collegato al banner CT: sospensione blocca nuove iscrizioni, eliminazione vietata; nessun SU creato automaticamente e nessuna password GHOST incorporata.
- Eliminazione: solo SU sospeso, senza credenziali NSU/accessi collegati. Verifica anche record non indicizzati; scansione incompleta => rifiuto conservativo. I riferimenti a record già inesistenti sono ripuliti durante l’eliminazione; i record reali restano bloccanti fino a rimozione esplicita.
- Registrazione NSU/accesso e indice è atomica e ricontrolla lo stato SU nello stesso script Lua, evitando accessi orfani durante una sospensione/eliminazione simultanea. L'eliminazione conserva solo un marcatore booleano senza dati personali per impedire l'uso dei vecchi token; alla ricreazione la nuova versione impedisce il riutilizzo dei JWT precedenti.
- Il controllo riguarda dipendenze note nel server di autenticazione; il server non può ispezionare archivi e profili presenti solo nei browser. Nessun archivio locale viene cancellato.

## Verifiche ripetibili

Prerequisiti: Node 22+, dipendenze applicative, Redis locale disponibile come `redis-server` (oppure percorso in `REDIS_SERVER_BIN`). Strumenti solo test: `npm install --no-save --package-lock=false esbuild ioredis`. Avvio dalla repository: `node tests/admin-superusers.integration.mjs`. Il test avvia Redis locale sulla porta 6399, senza persistenza, e lo arresta alla fine; non usa credenziali o database reali.

Verificati 62 controlli API più assert su Lua Redis reale: autorizzazione, CORS, duplicati, conservazione metadati/password, conteggi e NSU, sospensione con NSU ancora utilizzabili, OTL, reset, revisioni concorrenti, GHOST, eliminazione e ricreazione senza riuso di token. TypeScript sui sorgenti interessati e bundle dispatcher completi verificati. Moduli TRACE e Classroom invariati; nessun polling aggiunto.

## Rilascio

Distribuire API prima del WEB. La Preview usa la configurazione Redis già prevista dal progetto: l'anagrafica può essere condivisa con la produzione. Per la prova manuale usare un SU dedicato; non modificare account operativi per test. Nessuna modifica automatica ai record reali è eseguita da build, apertura elenco o test locali. Nessuna migrazione e nessun nuovo endpoint serverless. Rollback tramite commit/deployment precedente; i nuovi campi sono additivi. Non eliminare record o indici come operazione di rollback.

## Correzione del test eliminazione SU — 7 dicembre 2026

La vecchia cancellazione dalla gestione utenti SU rimuoveva i profili locali ma non sempre le credenziali centrali; per alcuni remoti conservava il record revocato. Questo lasciava dipendenze reali che bloccavano correttamente l'eliminazione del SU.

Ora `nsu_delete` rimuove credenziali/accesso e relativo indice prima della cancellazione locale, solo per il SU proprietario autenticato. Disponibile anche per righe presenti solo sul server; la conferma distingue esplicitamente accesso server e archivi presenti nel browser corrente. Se il passaggio server fallisce i dati locali vengono conservati.

La scheda ADMIN esegue una ricerca completa dei collegamenti, inclusi quelli storici non indicizzati, e li rende visibili senza ricreare utenti o indici. Il riepilogo principale usa gli indici esistenti per ridurre le letture; la scheda completa include anche i record storici. Dopo sospensione, ogni riga dispone di Rimuovi dal server con conferma: questa operazione non cancella profili/storie nei browser. Revisione SU e impronta della riga impediscono una rimozione da una scheda superata. La cancellazione finale del SU rimuove solo riferimenti a record già inesistenti; blocca se restano record reali. Nessun comando di cancellazione collettiva, nessuna cancellazione automatica di utenze operative.

Test API estesi: 86 controlli più assert Lua Redis reale, inclusi record non indicizzati, rimozione per riga, revisioni obsolete, proprietà SU, credenziali e indici rimossi insieme, riferimenti vuoti, SU eliminabile dopo rimozione degli accessi e protezione degli account di altri SU. Test UI esteso al percorso di rimozione con conferma e conservazione degli archivi locali. TRACE, Classroom e contenuti CT invariati.
