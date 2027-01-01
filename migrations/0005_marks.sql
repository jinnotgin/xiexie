-- What each character scored as it came in, before the round is finished: {"0-1": 87} is the first word's second
-- character. The first answer for a character stays, so writing it again changes nothing.
CREATE TABLE marks (
  day TEXT NOT NULL,
  player TEXT NOT NULL,
  marks TEXT NOT NULL,
  PRIMARY KEY (day, player)
) WITHOUT ROWID;
