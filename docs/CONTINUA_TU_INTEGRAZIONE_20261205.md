# Continua Tu — API del percorso integrato, 5 dicembre 2026

Branch `feat/continua-tu-link-20261202`, solo Vercel Preview. Nessuna migrazione SQL nuova.
Nessun merge o rilascio di produzione previsto da questo commit.

## Proprietario

`POST /api/continua-tu/collaborate`, JWT NSU remoto firmato:

- `owner_status`: stato delle proprie storie e conteggio contributi, senza polling.
- `owner_open {story_id}`: nuovo collegamento del creatore, anche per la storia aperta,
  solo dopo controllo identità/proprietà. Invalida il precedente link personale del creatore.
- `owner_export {story_id}`: esportazione delle sole proprie storie concluse/interrotte.
  Il JWT firmato rende superflua la copia manuale di una capability; gli invitati non
  ottengono questa autorizzazione dal solo link di partecipazione.

Restano disponibili `archive_export` e `creator_link_reset` per compatibilità e recupero.
Non viene cancellato alcun testo online durante l'importazione nell'AM.

## Iscrizione invitati / GHOST

`POST /api/continua-tu/guest`, action `register`, con story_id/access_token dell'invitato,
nome, email e consent=true. Il creatore non usa questa procedura.

**Il SU `ghost` deve essere creato manualmente in ADMIN dall'utente.** Il codice legge
`auth:su:ghost`, senza creare/aggiornare il SU e senza usare la sua password nel codice.
Se il record non esiste o non è disponibile, l'iscrizione restituisce un errore controllato.

Requisiti già usati da Fantasmia: Redis Upstash, NSU_ONE_TIME_SECRET, RESEND_API_KEY.
Il mittente email è quello del servizio esistente, `FantasMia <noreply@fantasmia.it>`.
Il nuovo accesso viene registrato in `ot_access:{UUID}` e nell'indice `auth:remote_list:ghost`.
Il protocollo OTL è quello esistente: v2/NSU_ONE_TIME, created_by=SU, permanent=false,
invito valido 12 ore, sessione default di 5 ore. Il nuovo campo firmato source=ct-guest
permette al frontend di isolare archivio/cache usando l'access_id completo.

Il link viene consegnato soltanto via email, all'origine Preview della richiesta.
La risposta pubblica non contiene il token. Un limite di un invio per invito/email
ogni 12 ore è registrato sotto `ct:guest:preview:*`; l'indirizzo email non compare nelle chiavi.
In caso di errore/incertezza nell'invio, l'accesso appena creato viene revocato.

Non viene aggiunta una funzione serverless: il rewrite riusa il dispatcher login.
Il dispatcher aggiunge soltanto l'import e il ramo CT prima della logica esistente.
Le funzioni di login, claim OTL, TRACE e Classroom restano invariate.

## File completi

- `AI/lib/continuaTuCollaborate.ts`
- `AI/lib/continuaTuGuest.ts`
- `AI/api/admin/login.ts`
- `AI/vercel.json`

## Verifiche

SQL reale PostgreSQL locale (PGlite): owner_open, rotazione link, controllo proprietà,
pubblicazione, chiusura al limite, interruzione per scadenza e recupero parziale.
Integrazione client AM: secondo import senza duplicati o sovrascrittura di testo modificato.
Registrazione GHOST con Redis/Resend simulati: record SU invariato, consenso obbligatorio,
invito personale non creatore, associazione GHOST, firma OTL, rate limit e nessun token
in risposta. API disabilitate in ambiente production. TypeScript e bundle del dispatcher verificati.

La consegna e l'attivazione di una email reale saranno collaudate dall'utente nell'anteprima.
I test automatici non inviano email né modificano database remoti.
