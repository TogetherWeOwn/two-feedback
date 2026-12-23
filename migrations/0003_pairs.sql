-- "Which one would you buy?" is feedback on two versions. The lower id is always version_id, so a
-- pair has one row however it was shown. value then says first, second or neither.
ALTER TABLE feedback ADD COLUMN opponent_id INTEGER REFERENCES versions (id) CHECK (
	opponent_id IS NULL
	OR (opponent_id > version_id AND value IS NOT NULL AND value IN ('first', 'second', 'neither'))
);
ALTER TABLE feedback ADD COLUMN reasons TEXT NOT NULL DEFAULT '[]';

DROP INDEX one_confirmed;
DROP INDEX one_unconfirmed;
CREATE UNIQUE INDEX one_confirmed ON feedback (version_id, person_id)
	WHERE is_confirmed = 1 AND opponent_id IS NULL;
CREATE UNIQUE INDEX one_unconfirmed ON feedback (version_id, session)
	WHERE is_confirmed = 0 AND opponent_id IS NULL;
CREATE UNIQUE INDEX one_confirmed_pair ON feedback (version_id, opponent_id, person_id)
	WHERE is_confirmed = 1 AND opponent_id IS NOT NULL;
CREATE UNIQUE INDEX one_unconfirmed_pair ON feedback (version_id, opponent_id, session)
	WHERE is_confirmed = 0 AND opponent_id IS NOT NULL;
CREATE INDEX feedback_by_opponent ON feedback (opponent_id);
