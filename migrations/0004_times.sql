-- How long each word took to write, in milliseconds (null when skipped or unknown). Kept to learn what a fair pace is; not scored.
ALTER TABLE scores ADD COLUMN times TEXT;
