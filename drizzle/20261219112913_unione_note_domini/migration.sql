-- Unione dei rami paralleli «note personali» e «dominio senza cliente».
-- Non cambia nulla nel database: il suo snapshot.json dice a drizzle-kit qual è lo
-- schema unito, così `generate` non propone di ricostruire tabelle già corrette.
SELECT 1;
