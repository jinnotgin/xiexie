-- Which characters were right, as JSON true or false for each character of each word, in the order of `words`.
-- Null in rows from before, where only whole words are known (`correct`).
ALTER TABLE scores ADD COLUMN chars TEXT;
