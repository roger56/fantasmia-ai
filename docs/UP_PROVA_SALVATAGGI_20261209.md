# UP Fantasmia — prova autonoma e salvataggi, 9 dicembre 2026

Branch WEB/API: `feat/up-prova-salvataggi-20261209`, derivato da `feat/abb-ct-admin-20261207`. Conserva gli ABB e l’ADMIN già provati. Nessun merge in produzione.

## Prova autonoma, UP 1 comprensivo di UP 3

Profili → **Prova Fantasmia — Utente occasionale**. Sottotitolo: «Prova a inventare una storia: vedrai che ti piace». Nome, email e consenso inviano un OTL v2, username e password casuali sotto il SU GHOST già creato dall’ADMIN. Il server verifica che GHOST esista e sia attivo; non ne crea uno e non usa la sua password.

L’email indica due finestre distinte: inizialmente 24 ore dall’emissione per attivare il link e altre 24 ore dal primo accesso. ADMIN → NSU One-Time Links → **OTL — Prova Fantasmia sotto GHOST** permette di configurarle separatamente da 1 a 24 ore, rispettando il limite OTL attuale. I nuovi parametri valgono per i nuovi inviti e sono separati fra Preview e Production. L’OTL CT del banner esistente mantiene le sue modalità.

«Ho già ricevuto l’accesso» usa le credenziali per riaprire lo stesso OTL: stesso access_id, archivio locale e scadenza, senza creare una sessione alternativa o rinnovare il tempo. Si continua a usare il claim OTL già esistente. La registrazione pubblica restituisce soltanto un messaggio; link e password vengono consegnati solo alla mail richiesta. Password PBKDF2 SHA-256 con sale casuale e 120.000 iterazioni, controllo temporale e revoca; limiti per IP/email/credenziali. Un errore email revoca l’accesso eventualmente registrato. Nessun polling.

L’API riutilizza la funzione serverless login con il rewrite `/api/trial-access`, senza aggiungere una funzione Vercel. Redis: parametri e limiti `otl:trial:v1:<ambiente>:*`, record `ot_access:<id>` e indice SU esistente `auth:remote_list:ghost`. I dati sensibili non sono inclusi nella directory pubblicata dall’ADMIN.

## Propp libero, UP 4

Tolto il pulsante «Salva» incompleto durante la scrittura. Restano «Sospendi» e «Fine Storia»; il salvataggio finale conserva il percorso al dettaglio AM. La sospensione/ripresa è già stata confermata dall’utente: non sono state modificate persistenza o ripresa. Nuovo collaudo completo rinviato; i test automatici verificano soltanto i comandi dell’interfaccia. Il vecchio gestore non collegato resta per conservare i punti TRACE.

## Editor aggiuntivi, UP 5

L’editor alternativo Fatto Strano apre il dettaglio AM dopo la scrittura riuscita. L’editor scientifico salva nel deposito AG effettivamente letto dal visualizzatore e apre il dettaglio SU, senza copie nell’AM. In quest’ultimo percorso il salvataggio richiede il ruolo SU. Nessuna modifica agli altri editor o alla disposizione dell’ADMIN.

## File completi

WEB: `src/components/shared/TrialAccessPanel.tsx`, `src/components/admin/TrialOtlSettings.tsx`, `src/lib/trialAccess.ts`, `src/pages/Profiles.tsx`, `src/pages/admin/AdminOneTimeLinks.tsx`, `src/utils/ctGuestTokenIdentity.ts`, `src/pages/ProppEditor.tsx`, `src/components/propp/ProppFreeWritingScreen.tsx`, `src/pages/MagicStoryEditor.tsx`, `src/pages/ScienceStoryEditor.tsx`, `tests/up-prova.ui.mjs`, documenti UP.

API: `lib/trialAccess.ts`, `api/admin/login.ts`, `vercel.json`, `tests/up-trial.integration.mjs`, questo documento. Moduli TRACE e logica Classroom invariati.

## Verifiche e limiti

- Build WEB Vite/PWA e TypeScript WEB superati.
- `node tests/up-prova.ui.mjs`: componenti reali, rete e archivi simulati; consenso, richiesta email, credenziali verso OTL, parametri ADMIN, pulsanti Propp, destinazioni AM/AG, errore di salvataggio e ruolo non SU.
- `node tests/up-trial.integration.mjs` nell’API: 42 richieste ai gestori reali, incluso il dispatcher login e il claim OTL. Redis ed email simulati; nessuna chiamata a dati o utenti reali. Durate 24+24, configurazione, mancata estensione al rientro, credenziali errate, link alterato, invito/sessione scaduti, revoca, GHOST assente/sospeso, limiti, invio fallito e separazione Preview/Production.
- Il controllo TypeScript completo API presenta gli stessi errori della baseline nell’ambiente locale (dipendenze cors/nodemailer mancanti e tipi preesistenti CT). Il confronto prima/dopo non aggiunge errori; il bundle dei gestori API viene compilato ed eseguito nei test.

Da provare manualmente nell’anteprima: ricezione email della prova, apertura del link, creazione/salvataggio di una storia e rientro con le credenziali. Il nuovo test completo Propp Sospendi/riprendi resta rinviato come richiesto. Non inviare email di prova dagli script automatici.
