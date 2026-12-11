# Prova Fantasmia — massimo due browser

Correzione richiesta dall’utente l’11 dicembre 2026 durante il collaudo degli UP: consentire due browser contemporaneamente, avvisando il secondo che le storie restano separate. Branch WEB/API: `fix/prova-due-browser-20261211`, consolidato nell’anteprima `feat/up-prova-salvataggi-20261209`. Nessun rilascio di produzione.

## Regole

- Link personale ed email/PIN accedono alla stessa prova: insieme possono occupare al massimo due posti browser.
- Più schede dello stesso browser usano la medesima identità locale e non consumano posti aggiuntivi.
- Il secondo browser vede un avviso prima di proseguire e un richiamo nelle pagine con `StoryLayout`: ogni browser conserva il proprio AM; le storie create o salvate nell’altro non sono visibili qui, e viceversa. Nessuna sincronizzazione delle storie è aggiunta.
- Il terzo browser riceve un blocco con l’indicazione di uscire da uno dei due già ammessi.
- «Esci dalla prova» libera soltanto il posto corrente dopo la conferma dell’utente. Un errore di rete non elimina la sessione locale. Chiudere una scheda non equivale a uscire e non libera il posto.
- Rientro e cambio browser non rinnovano la prova. Le storie AM già salvate restano nel browser originale, con il medesimo ID profilo alla riapertura dello stesso accesso.
- La regola riguarda gli accessi `source: free-trial` sotto GHOST, anche quelli già emessi. Gli altri OTL e gli NSU permanenti mantengono le regole esistenti.

## Attuazione

Il browser conserva una chiave casuale di 256 bit per accesso, condivisa tra schede tramite localStorage; Web Locks serializza la prima creazione tra schede quando disponibile. Non usa fingerprinting. Il server conserva solo gli hash.

Un unico script Redis Lua rilegge identità e revoca e aggiorna in modo atomico i due posti e la prima attivazione. Due richieste contemporanee non possono sovrascrivere l’attivazione o ammettere un terzo browser. Il rilascio usa il token firmato e la chiave del browser; non libera posti altrui. Una riconvalida rimasta in volo dopo «Esci» non può rioccupare il posto: serve riaprire esplicitamente il link o entrare con email/PIN. Nessun nuovo polling, timer di controllo o modulo TRACE modificato. Conservati tutti i punti TRACE nei sorgenti interessati.

Aggiornare con Ctrl+F5 le pagine di prova già aperte prima di questa correzione. Il server richiede ora la verifica browser anche per gli accessi Prova già esistenti.

## Sorgenti completi

WEB:

- `src/utils/trialBrowser.ts`
- `src/utils/oneTimeTokenManager.ts`
- `src/pages/OneTimeAccess.tsx`
- `src/components/shared/TrialBrowserNotice.tsx`
- `src/components/shared/StoryLayout.tsx`
- `tests/trial-browsers.ui.mjs`
- `tests/propp-suspend.ui.mjs` (adattato solo lo stub del gestore sessione)

API:

- `lib/trialBrowsers.ts`
- `api/openai/claim-link-one-time.ts`
- `tests/up-trial.integration.mjs`
- `tests/trial-browsers.lua.py`

## Verifiche

- `node tests/up-trial.integration.mjs`: 72 richieste ai gestori reali, Redis/Resend/orologio simulati. Due browser via link/PIN, terzo negato, più schede, rilascio, tentativi simultanei, tempi invariati, revoca, vecchie credenziali e limiti PIN.
- `python tests/trial-browsers.lua.py`: eseguito lo script Lua reale con liblua5.4 locale e chiamate Redis simulate. Capienza, riapertura, rilascio del solo posto corrente, conservazione dei campi, scadenza e revoca.
- `node tests/trial-browsers.ui.mjs`: gestore e pagina di ingresso reali con rete/DB simulati. Avviso visibile prima della navigazione del secondo browser, richiamo nelle pagine, messaggio del terzo, uscita/rientro ed errore di rete.
- Regressioni `propp-suspend.ui.mjs` e `up-prova.ui.mjs`, TypeScript WEB e build Vite/PWA superati.
- TypeScript globale API: diagnostiche identiche al baseline locale già documentato, nessuna nuova diagnostica.

Nessuna email reale e nessuna modifica a Redis/Neon remoti da parte dei test automatici.

## Collaudo utente

### Correzione del primo collaudo: risposta Redis

L’utente ha segnalato «Accesso non disponibile — errore di rete» in entrambi i browser. I log Vercel dell’11 dicembre confermano `SyntaxError: "[object Object]" is not valid JSON` in `manageTrialBrowser`: il client Upstash aveva già decodificato il JSON dentro la risposta EVAL. Il successivo `JSON.parse` provocava un errore 500 dopo la corretta registrazione del posto browser.

Corretto il solo adattatore API: accetta sia l’oggetto già decodificato sia la stringa JSON. Nessuna modifica alle regole dei due browser, ai posti registrati o alla scadenza. Nessun reset dei dati e nessuna nuova registrazione necessaria.

La regressione è stata riprodotta usando il client `@upstash/redis` reale con trasporto locale simulato: il codice precedente fallisce con lo stesso errore dei log, quello corretto supera **73 richieste**, comprese entrambe le rappresentazioni della risposta. Ripassato anche il test Lua reale. TypeScript API: stesse diagnostiche del baseline locale. WEB invariato; il test manuale va ripetuto con il link/credenziali già ricevuti.

1. Ctrl+F5 in entrambi i browser già aperti. Riaprire la prova dal link nel primo e da email/PIN nel secondo.
2. Nel secondo deve apparire l’avviso sugli archivi separati; premere «Ho capito, continua».
3. Aprire lo stesso accesso in un terzo browser o contesto privato: deve essere bloccato. Una seconda scheda nello stesso browser resta ammessa.
4. «Esci dalla prova» in uno dei due, quindi riprovare il terzo: deve entrare mantenendo la scadenza originale.

Proseguire poi con il collaudo «Perché?» e delle etichette; produzione solo dopo conferma del collaudo finale.
