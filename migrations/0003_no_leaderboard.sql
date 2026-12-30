-- Nobody is listed by score any more, so the index that found the day's best only slows saving down.
DROP INDEX scores_top;
