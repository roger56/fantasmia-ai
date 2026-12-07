# ABB CT / ADMIN — 7 dicembre 2026

Branch `feat/abb-ct-admin-20261207`, basato sul commit ADMIN verificato `52a6f0910719e01f1b9df8899ed0179f53dd5a8a`. Nessun merge o rilascio di produzione automatico. Il WEB parte dall'omologo checkpoint ADMIN; i cambiamenti ABB restano separati dai commit già collaudati.

## Verifica ADMIN via email

- Password corretta avvia una challenge, senza JWT/cookie operativo. Il codice casuale di quattro cifre (anche con zeri iniziali) è inviato a `quando.ruggero@gmail.com` come primo destinatario.
- Codice monouso, valido cinque minuti, cinque tentativi per challenge. Trenta tentativi per IP ogni quindici minuti; massimo cinque invii per destinatario nello stesso intervallo. Reinvio dopo un minuto, con invalidazione della challenge precedente. Errori email/Redis non abilitano l'accesso.
- La verifica emette un JWT ADMIN di un'ora con jti e prova MFA; il server verifica anche la sessione Redis. I vecchi JWT ADMIN con sola password non autorizzano più CRUD SU o operazioni amministrative rooms/diagnostica. Per rooms cambia esclusivamente la verifica ADMIN: logica Classroom invariata. I moduli TRACE non sono modificati.
- L'email può essere modificata soltanto da una sessione MFA valida. Si verifica il nuovo indirizzo prima di salvarlo; fino alla conferma resta attuale quello precedente. Il cambio invalida le altre sessioni ADMIN, conservando quella che lo ha confermato. Nessun recupero email tramite login incompleto.
- Chiavi `admin:security:v1:preview:*` e `admin:security:v1:production:*` separate. Nessun nuovo segreto richiesto: firma/HMAC con ADMIN_JWT_SECRET e invio con RESEND_API_KEY già configurati. Redis conserva solo l'HMAC del codice e mai la password ADMIN. Nessun endpoint serverless aggiunto.
- Password SU/NSU e protocollo OTL invariati. Nessun polling.

## File completi

- `lib/adminSecurity.ts`: challenge, email, limiti, impostazioni e verifica sessioni.
- `api/admin/login.ts`: dispatch, primo/secondo passaggio e gate ADMIN sul CRUD/diagnostica. Le operazioni SU/NSU mantengono il proprio percorso.
- `api/admin/rooms.ts`: la verifica ADMIN esistente richiede anche sessione MFA valida; nessuna modifica alle azioni di stanza/gruppo.
- `tests/admin-security.integration.mjs`: 43 verifiche automatiche MFA con Redis reale isolato e invio email simulato.
- `tests/admin-superusers.integration.mjs`: 86 verifiche CRUD/NSU aggiornate alla sessione MFA.

Test: Node 22+, dipendenze applicative, esbuild/ioredis solo di test e redis-server locale (REDIS_SERVER_BIN se non nel PATH). Eseguire i due script da repository. Nessuna email reale o dato cloud usato dai test. Il test MFA usa la porta locale 6398; il test CRUD usa 6399 e arresta il proprio Redis alla fine.

## Rilascio e prova

Prima distribuire API, poi WEB, dopo approvazione. La Preview WEB deve usare VITE_ADMIN_LOGIN_URL e VITE_API_BASE_URL della stessa API Preview; impostazioni limitate al nuovo branch. VITE_ADMIN_SU_API_URL punta al medesimo dispatcher. Nessun cambio alle variabili di produzione.

Prova manuale: password ADMIN abituale → codice ricevuto via email → ingresso. Cambiare l'email da Impostazioni ADMIN richiede conferma del codice alla nuova destinazione. Queste email sono inviate soltanto quando l'utente avvia esplicitamente le operazioni; lo sviluppo e gli smoke test non inviano email. Gli account SU/NSU reali non vengono modificati automaticamente.
