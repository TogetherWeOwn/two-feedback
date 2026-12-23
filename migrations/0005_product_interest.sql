-- Product labels are metadata; existing version ids, content and answers stay intact.
ALTER TABLE versions ADD COLUMN product_kind TEXT;

-- Keep one lifecycle for version, pair and design-level answers, with disjoint identities.
CREATE TABLE feedback_next (
 id INTEGER PRIMARY KEY,
 version_id INTEGER REFERENCES versions(id),
 interest_item_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
 person_id INTEGER REFERENCES people(id) ON DELETE CASCADE,
 session TEXT REFERENCES sessions(hash) ON DELETE SET NULL,
 is_confirmed INTEGER NOT NULL,
 value TEXT,
 picks TEXT NOT NULL,
 note TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('waiting','approved','dismissed')),
 approved_at INTEGER,
 owner_note TEXT NOT NULL DEFAULT '',
 batch_id TEXT REFERENCES batches(id) ON DELETE SET NULL,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 opponent_id INTEGER REFERENCES versions(id),
 reasons TEXT NOT NULL DEFAULT '[]',
 CHECK ((version_id IS NOT NULL AND interest_item_id IS NULL) OR
        (version_id IS NULL AND interest_item_id IS NOT NULL AND opponent_id IS NULL AND value IS NULL)),
 CHECK (opponent_id IS NULL OR (opponent_id > version_id AND value IS NOT NULL AND value IN ('first','second','neither')))
);
INSERT INTO feedback_next (id, version_id, person_id, session, is_confirmed, value, picks, note,
 status, approved_at, owner_note, batch_id, created_at, updated_at, opponent_id, reasons)
SELECT id, version_id, person_id, session, is_confirmed, value, picks, note,
 status, approved_at, owner_note, batch_id, created_at, updated_at, opponent_id, reasons FROM feedback;
DROP TABLE feedback;
ALTER TABLE feedback_next RENAME TO feedback;
CREATE UNIQUE INDEX one_confirmed ON feedback(version_id, person_id) WHERE is_confirmed = 1 AND opponent_id IS NULL;
CREATE UNIQUE INDEX one_unconfirmed ON feedback(version_id, session) WHERE is_confirmed = 0 AND opponent_id IS NULL;
CREATE UNIQUE INDEX one_confirmed_pair ON feedback(version_id, opponent_id, person_id) WHERE is_confirmed = 1 AND opponent_id IS NOT NULL;
CREATE UNIQUE INDEX one_unconfirmed_pair ON feedback(version_id, opponent_id, session) WHERE is_confirmed = 0 AND opponent_id IS NOT NULL;
CREATE UNIQUE INDEX one_confirmed_interest ON feedback(interest_item_id, person_id) WHERE is_confirmed = 1 AND interest_item_id IS NOT NULL;
CREATE UNIQUE INDEX one_unconfirmed_interest ON feedback(interest_item_id, session) WHERE is_confirmed = 0 AND interest_item_id IS NOT NULL;
CREATE INDEX feedback_by_person ON feedback(person_id);
CREATE INDEX feedback_by_session ON feedback(session);
CREATE INDEX feedback_by_batch ON feedback(batch_id);
CREATE INDEX feedback_by_opponent ON feedback(opponent_id);
-- A single atomic snapshot. No catalog failure can erase the last good value.
CREATE TABLE catalog (id INTEGER PRIMARY KEY CHECK(id = 1), refreshed_at INTEGER NOT NULL, products TEXT NOT NULL);
