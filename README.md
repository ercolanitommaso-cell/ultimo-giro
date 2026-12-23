# Ultimo Giro

Due giochi da festa in una lobby con codice: il tabellone, per tutti insieme, e Colpo Basso, missioni segrete sul telefono di ognuno.

- `contenuti.js`: tutte le carte. Per aggiungerne una basta una riga in fondo al gruppo giusto.
- `gioco.js`, `disegni.js`, `stile.css`: il sito, senza compilazione.
- `server/festa.sql`: tabelle e funzioni su Supabase. Il sito non legge mai le tabelle: passa solo dalle funzioni `festa_*`.
- `server/notifiche.sql` e `server/festa-push`: notifiche push e sfide che partono dal server.
- `test/attacchi.mjs` e `test/notifiche.mjs`: prove di sicurezza, da lanciare su un database locale (`db.sh`, `server.mjs`).

`config.js` contiene solo la chiave pubblica di Supabase, che può stare in chiaro. Qui non vanno mai messe chiavi segrete.

`qrcode.js` è [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 1.4.4 (licenza MIT). Caratteri: Dela Gothic One e Familjen Grotesk (licenza OFL).
