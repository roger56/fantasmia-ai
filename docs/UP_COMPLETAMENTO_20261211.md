# Completamento UP — 11 dicembre 2026

Correzione successiva al primo collaudo: [massimo due browser per Prova e avviso sugli archivi separati](PROVA_DUE_BROWSER_20261211.md), con terzo bloccato e uscita esplicita per liberare il posto.

Branch dedicato WEB/API: `feat/up-completamento-20261211`. Consolidato nell’anteprima `feat/up-prova-salvataggi-20261209` per conservare indirizzo, configurazione e sessioni di test. Non è un rilascio in produzione.

## Comportamento

- **UP 1/3, Prova:** email come credenziale, PIN casuale di quattro cifre (anche con zero iniziale), nome o alias scelto per l’autore. Link personale e credenziali riaprono lo stesso OTL; nessun rinnovo. Attivazione e durata restano i due parametri ADMIN esistenti, inizialmente 24+24 ore. Registrazione sotto il SU GHOST manuale esistente e attivo.
- **UP 6, Cosa farei se fossi…:** «Avanti» porta alla seconda pagina «Perché?». Andata e ritorno conservano entrambe le risposte. Il salvataggio unisce i due paragrafi e apre il dettaglio AM con i comandi già previsti. Il nuovo testo conserva entrambe le risposte anche nei metadati.
- **UP 7, CT:** «Scarica gli autori della storia». Esportazione JSON e permessi invariati.
- **UP 8, home:** «Cos’è Fantasmia» apre lo stesso `/about`; testo di presentazione invariato.

Gli UP precedenti, Propp e ABB CT/ADMIN restano nel branch consolidato. UP 2 annullato, UP 3 assorbito in UP 1. Nessuna modifica ai moduli TRACE né nuovo polling; conservati gli stessi punti TRACE nei file modificati.

## Credenziali e compatibilità

API: PBKDF2 con sale casuale e pepper HMAC dal segreto OTL, indice email normalizzata/hashed, cinque errori complessivi per accesso (prenotazione atomica prima del calcolo hash), limiti IP/utente già presenti. Un accesso corretto restituisce la propria prenotazione senza azzerare gli errori precedenti. Il link email resta utilizzabile dopo il blocco del PIN. Nessun PIN nella risposta di registrazione o nei log.

I vecchi nomi `prova_…`, password lunghe e link già emessi restano validi. L’alias è il nome visualizzato dell’OTL, l’ID completo dell’accesso isola profilo e AM anche tra persone con lo stesso alias. Le storie non usano l’email come nome dell’autore.

## Sorgenti completi

Percorsi nel repository WEB:

- `src/components/shared/TrialAccessPanel.tsx`
- `src/pages/ProfessionStoryEditor.tsx`
- `src/components/shared/ContinuaTuAuthors.tsx`
- `src/pages/NewHome.tsx`
- `tests/up-prova.ui.mjs`
- `docs/UP_FANTASMIA.md`

Percorsi nel repository API:

- `lib/trialAccess.ts`
- `tests/up-trial.integration.mjs`

## Verifiche

- UI con componenti reali, rete/archivi simulati: email/PIN, zeri iniziali, vecchie credenziali, passaggio tra risposte e salvataggio concatenato, navigazione About, dati del download autori invariati; regressioni salvataggi AM/AG, errori e ruolo non autorizzato.
- API: 54 richieste con Redis/Resend/orologio simulati. PIN `0007`, hash, alias uguali con ID distinti, limite cinque errori anche cambiando IP e aspettando la fine del limite breve, link ancora valido, vecchie credenziali, durata OTL invariata, revoca, GHOST disabilitato/assente, errore email, parametri ADMIN separati e protetti da MFA.
- Regressioni dedicate Propp sospendi/riprendi e CT Apri/Chiudi.
- TypeScript WEB e build Vite/PWA.
- Il controllo TypeScript globale API presenta gli stessi errori già presenti nel baseline (tipi CT e dipendenze nell’ambiente locale): nessuna nuova diagnostica rispetto al parent. Non è dichiarato superato il controllo globale API.

I test automatici non inviano email reali, non leggono dati personali e non modificano Redis/Neon remoti. La consegna reale del nuovo PIN è compresa nella prova utente.

## Prova finale

1. Profili → Prova Fantasmia: richiedere un nuovo accesso con alias e email, poi entrare con email/PIN. Controllare alias e rientro nella stessa prova.
2. «Cosa farei se fossi…»: prima risposta → Avanti → Perché?, tornare indietro e avanti, poi salvare. Nell’AM devono esserci entrambe le risposte.
3. Home: «Cos’è Fantasmia» apre la stessa presentazione. Su una storia CT importata: «Scarica gli autori della storia» scarica i soliti autori.
4. Verifiche residue facoltative: avviso aggiornamenti solo su richiesta; salvataggio nell’editor alternativo `/magic-story-editor`.

Dopo la conferma, rilascio WEB/API coordinato su produzione e verifica del dominio `www.fantasmia.it` prima della mail agli amici clown.
