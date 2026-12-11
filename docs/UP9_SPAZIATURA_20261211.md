# UP 9 — un solo a capo tra passaggi e contributi

11 dicembre 2026. Branch dedicato WEB/API: `feat/up9-spaziatura-storie-20261211`, da consolidare nell’anteprima già usata `feat/up-prova-salvataggi-20261209`. Produzione separata dal collaudo.

## Regola

I passaggi narrativi vengono uniti con `joinStorySteps`: bordi ripuliti, parti vuote escluse, un solo `\n` tra passaggi. I capoversi interni del singolo contributo restano intatti. Non viene applicata una sostituzione globale delle righe vuote a testi già scritti: una riga vuota interna può essere stata voluta dall’autore.

I riepiloghi di risposte hanno spaziatura verticale nulla tra contributi e conservano gli a capo dell’autore. Restano le intestazioni utili di domanda/carta/fase. Nessuna modifica al layout ADMIN, alle autorizzazioni, ai colori CT o agli indici degli archivi.

## Censimento e interventi

| Percorso | Intervento |
| --- | --- |
| Cosa farei se fossi… | Prima risposta e Perché? unite con un solo a capo; stesso testo in salvataggio e lettura |
| Cosa succede se…? | Un solo a capo nel riepilogo, nel testo con domande e nel finale; sezioni riconosciute dai titoli anziché dalle righe vuote; testo finale passato direttamente al salvataggio |
| CSS, modifica/ripresa | Metadati facoltativi `cssDraft` nell’AM, senza cambio schema IndexedDB; riusati soltanto quando coincidono con il testo attuale. Le modifiche libere al testo restano autorevoli |
| GHOST / Rodari | Unione delle risposte e riepilogo senza margini aggiuntivi |
| AIROTS | Unione delle risposte e riepilogo senza margini aggiuntivi; intestazione separata negli export invariata |
| Una Parola, Tante Storie | Anteprima, prosecuzione e salvataggio usano lo stesso separatore singolo |
| Propp seriale / libero | Passaggio completato, aggiunta al testo, sospensione e ripresa con un solo separatore; stato carte e stesso ID AM invariati |
| Campbell | Il testo delle fasi già usava un solo a capo. Corretta anche la combinazione con la fase in scrittura; il finale conserva i capoversi manuali invece di appiattirli |
| Fatto strano guidato | Sei risposte nel template, ciascuna a capo, senza righe vuote automatiche; riepilogo compatto |
| La cima della rima / editor aggiuntivi Magia-Fatto Strano e Scienza | Testo continuo, nessun assemblaggio di fasi che aggiunga righe vuote: non richiede normalizzazione globale |
| Continua Tu | Un solo a capo tra contributi sia nella pagina collaborativa sia nelle due esportazioni verso AM; contenuti e attribuzioni degli autori invariati |
| Storia di gruppo con approvazione SU | Composizione dei contributi e pubblicazione AG con separatore singolo, conservando i capoversi interni |
| Stanze e gruppi Classroom con rotazione | Singolo separatore sul server per stanza e gruppo, stessa regola per l’incipit aggiunto nel client; live e snapshot congelati conservano l’attuale flusso di turni e archiviazione |

L’estrattore `extractLastContribution` mantiene il formato legacy a doppio a capo: il censimento conferma che non è richiamato nei percorsi attuali di stanza/gruppo. La rotazione usa lo snapshot cumulativo del server, senza ricavare i turni dalle righe vuote.

Non viene eseguita una migrazione degli archivi esistenti: il nuovo separatore vale quando le fasi vengono composte o esportate. Le vecchie righe vuote ormai presenti dentro un unico testo non sono eliminabili in sicurezza senza distinguere quelle automatiche da quelle scritte dall’autore.

## Percorsi sorgenti

WEB: `src/utils/storySteps.ts`; `src/pages/ProfessionStoryEditor.tsx`, `CSSEditor.tsx`, `GhostEditor.tsx`, `AirotsEditor.tsx`, `ParoleChiamanoEditor.tsx`, `ProppEditor.tsx`, `StrangeFactEditor.tsx`, `ContinuaTuJoinTest.tsx`, `GroupRoom.tsx`; `src/components/css/CSSFinalScreen.tsx`, `CSSGuidedQuestionsScreen.tsx`; `src/components/propp/ProppFreeWritingScreen.tsx`, `ProppWritingScreen.tsx`; `src/components/campbell/CampbellWritingScreen.tsx`, `CampbellFinalScreen.tsx`; `src/components/classroom/GroupStoriesViewer.tsx`; `src/utils/proppDraft.ts`, `storyLines.ts`; `src/lib/groupStoryManager.ts`, `storiesRepo.ts`.

API: `lib/storySteps.ts`, `lib/continuaTuCollaborate.ts`, `api/admin/rooms.ts`.

Nessun punto TRACE rimosso o cambiato e nessun nuovo polling. Nessun aggiornamento dello schema Neon o IndexedDB, nessuna cancellazione dei dati o delle storie di test.

## Verifiche

- `WEB/tests/up9-spacing.ui.mjs`: CSS finale/modifica/salvataggio AM/riapertura sullo stesso ID, capoversi manuali conservati, modifica libera dei titoli senza perdita di testo, sei passaggi Fatto strano, colori CT distinti, composizione e approvazione AG del gruppo. Componenti e repository reali con rete/IndexedDB simulati; selezione delle domande CSS simulata.
- Regressioni WEB: `up-prova.ui.mjs` (compresa la doppia risposta Professioni), `propp-suspend.ui.mjs`, `abb-ct.ui.mjs`, `trial-browsers.ui.mjs` superate. Attese aggiornate soltanto da due a uno a capo tra passaggi distinti.
- `API/tests/up9-spacing.integration.mjs`: 10 richieste ai gestori reali, Redis/Neon/autenticazione simulati. Stanza singola, contributi successivi, snapshot congelati, cambio turno e rotazione, rifiuto duplicati/estranei, entrambe le esportazioni CT.
- `API/tests/up-trial.integration.mjs`: 73 richieste con SDK Redis reale e trasporto simulato; preservata la correzione del doppio parsing e il limite dei due browser.
- TypeScript WEB e build Vite/PWA superati. API TypeScript globale: stesse diagnostiche già presenti nel baseline locale, con il solo spostamento dei numeri di riga.

Nessuna email reale e nessuna connessione Redis/Neon remota dai test automatici.

## Prova in anteprima

1. Ctrl+F5, poi creare una nuova «Cosa farei se fossi…»: le due risposte devono essere su righe consecutive nell’AM.
2. Scrivere deliberatamente un capoverso vuoto dentro una risposta: deve restare, mentre tra risposte distinte viene inserito un solo a capo.
3. In una nuova CT, controllare il confine tra due autori, i colori e l’importazione AM. In una stanza/gruppo già predisposta, il nuovo contributo deve seguire la storia precedente con un solo a capo.

Il rilascio su `www.fantasmia.it` seguirà la conferma del collaudo finale.
