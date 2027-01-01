-- What players wrote, kept for 90 days to improve the marking. Apart from their scores and without their id. `round` holds each word's ink, marks and score as JSON; the words are in `daily`.
CREATE TABLE ink (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  round TEXT NOT NULL
);
CREATE INDEX ink_day ON ink (day);
