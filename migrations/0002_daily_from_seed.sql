-- Words now come from the date and the seed (server/dailyWords.ts), and a day is only saved once someone opens it.
-- Clears the days filled in ahead, and the stroke data, which the server now carries itself.
DELETE FROM daily WHERE day NOT IN (SELECT day FROM scores);
ALTER TABLE daily DROP COLUMN medians;
