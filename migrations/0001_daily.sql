-- Each day's words, worked out ahead by scripts/daily-words.mjs. `medians` is the stroke data to score them with.
CREATE TABLE daily (
  day TEXT PRIMARY KEY,
  words TEXT NOT NULL,
  medians TEXT NOT NULL
) WITHOUT ROWID;

-- One go per player per day. `player` is a random id made on their device, and never leaves the server.
CREATE TABLE scores (
  day TEXT NOT NULL,
  player TEXT NOT NULL,
  points INTEGER NOT NULL,
  words TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (day, player)
) WITHOUT ROWID;
CREATE INDEX scores_top ON scores (day, points DESC, at);

-- How many players got each score, so a rank reads this instead of every player.
CREATE TABLE tally (
  day TEXT NOT NULL,
  points INTEGER NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (day, points)
) WITHOUT ROWID;
CREATE TRIGGER scores_tally AFTER INSERT ON scores BEGIN
  INSERT INTO tally (day, points, n) VALUES (NEW.day, NEW.points, 1)
  ON CONFLICT (day, points) DO UPDATE SET n = n + 1;
END;
