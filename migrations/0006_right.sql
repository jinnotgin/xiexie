-- Which words were right, as JSON true or false in the order of `words`: a messy word can be right with a low score.
-- Null in rows from before, where the score alone tells.
ALTER TABLE scores ADD COLUMN correct TEXT;
