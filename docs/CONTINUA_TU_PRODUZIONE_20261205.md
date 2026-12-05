# Continua Tu — configurazione produzione, 5 dicembre 2026

Rilascio autorizzato dall'utente dopo il collaudo di creazione, inviti, chiusura,
scadenza, importazione AM, anti-duplicati, colori, alias JSON e iscrizione OTL GHOST.

## Attivazione e dati

`CONTINUA_TU_ENABLED=1` abilita le API soltanto nell'ambiente Vercel production.
Preview mantiene il proprio percorso di test. La connessione viene letta da
`CONTINUA_TU_DATABASE_URL` quando presente, altrimenti dal nome legacy
`CONTINUA_TU_TEST_DATABASE_URL` dell'integrazione Neon. Il valore resta sensibile,
esclusivamente nel progetto API. Per il rilascio il target di quest'ultima variabile
è esteso a production senza leggerne o modificarne il valore.

Lo stesso server Neon ospita due gruppi separati: TEST in `public`, produzione in
`ct_live`. Le query vengono qualificate dal server in base a VERCEL_ENV; il client
non può scegliere lo schema. Nessuna storia di prova viene copiata o mostrata in
produzione. La predisposizione di `ct_live` è idempotente, transazionale e serializzata
con advisory lock: soltanto CREATE IF NOT EXISTS, mai DROP/DELETE/TRUNCATE.
Il controllo è memorizzato per cold start, senza timer o polling.

GHOST rimane il SU creato manualmente dall'utente. L'autenticazione e gli OTL esistenti
non sono sostituiti. Le chiavi di rate limit delle iscrizioni separano Preview e
production; gli OTL reali puntano a www.fantasmia.it.

## Sorgenti completi

- `AI/lib/continuaTuDatabase.ts`: trasporto SQL, schema e isolamento ambienti.
- `AI/lib/continuaTuCreate.ts`: creazione e controllo disponibilità.
- `AI/lib/continuaTuCollaborate.ts`: partecipazione e operazioni proprietario.
- `AI/lib/continuaTuGuest.ts`: iscrizione OTL con SU GHOST esistente.

## Verifiche prima del rilascio

TypeScript API e bundle dispatcher. Test PostgreSQL locale: prima predisposizione di
ct_live vuoto, namespace TEST intatto, creazione reale simulata, unicità storia aperta,
invito/pubblicazione/chiusura/export, impossibilità di leggere ID/token TEST tramite
API production, CORS separato e OTL con URL reale. Le medesime verifiche Preview e AM
continuano a passare. Nessuna modifica a moduli TRACE o Classroom e nessun nuovo polling.

## Ordine e ripristino

Pubblicare API, verificare health production, quindi pubblicare WEB. I precedenti
deployment sono ripristinabili senza modificare i dati ct_live:

- API precedente: `dpl_Hi1HxoJqFcR33paLj5asGaMYq1XA`.
- WEB precedente: `dpl_2aRwxS8fkyPgnaH61uLsvsbECx7N`.

La modifica delle variabili Vercel richiede un nuovo deployment per avere effetto.
Per un rollback immediato usare i deployment precedenti. Non eliminare le tabelle reali.
