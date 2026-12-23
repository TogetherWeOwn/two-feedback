-- Rounds become items: one row per creative work, and people answer each work on its own.
-- This stops the release if anyone has sent feedback or been invited, so nothing is ever lost.
CREATE TABLE nothing_to_lose (count INTEGER CHECK (count = 0));
INSERT INTO nothing_to_lose SELECT COUNT(*) FROM responses;
INSERT INTO nothing_to_lose SELECT COUNT(*) FROM invites;
DROP TABLE nothing_to_lose;

DROP TABLE announcements;
DROP TABLE links;
DROP TABLE answers;
DROP TABLE responses;
DROP TABLE batches;
DROP TABLE invites;
DROP TABLE versions;
DROP TABLE files;
DROP TABLE rounds;
DROP TABLE types;

ALTER TABLE people ADD COLUMN is_invited INTEGER NOT NULL DEFAULT 0;
-- When they said they are an adult and live where we can take feedback from.
ALTER TABLE people ADD COLUMN agreed_at INTEGER;

CREATE TABLE types (
	slug TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	description TEXT NOT NULL,
	position INTEGER NOT NULL,
	options TEXT NOT NULL
);

CREATE TABLE items (
	id INTEGER PRIMARY KEY,
	type TEXT NOT NULL REFERENCES types (slug),
	slug TEXT NOT NULL,
	title TEXT NOT NULL,
	kind TEXT NOT NULL,
	made_with TEXT,
	is_on_sale INTEGER NOT NULL,
	owner_note TEXT NOT NULL,
	visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'invited', 'public')),
	UNIQUE (type, slug)
);

CREATE TABLE versions (
	id INTEGER PRIMARY KEY,
	item_id INTEGER NOT NULL REFERENCES items (id) ON DELETE CASCADE,
	key TEXT NOT NULL,
	number INTEGER NOT NULL,
	made TEXT NOT NULL,
	about TEXT NOT NULL,
	details TEXT NOT NULL,
	media TEXT NOT NULL,
	options TEXT,
	picks TEXT NOT NULL,
	picks_label TEXT NOT NULL,
	changed TEXT,
	why TEXT,
	-- A new version of something people can already see waits here until Rick shows it.
	is_held INTEGER NOT NULL,
	UNIQUE (item_id, key)
);

-- What one person thinks of one version. Until they confirm their address it belongs to a device.
CREATE TABLE feedback (
	id INTEGER PRIMARY KEY,
	version_id INTEGER NOT NULL REFERENCES versions (id),
	person_id INTEGER REFERENCES people (id) ON DELETE CASCADE,
	session TEXT REFERENCES sessions (hash) ON DELETE SET NULL,
	is_confirmed INTEGER NOT NULL,
	value TEXT,
	picks TEXT NOT NULL,
	note TEXT NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('waiting', 'approved', 'dismissed')),
	approved_at INTEGER,
	owner_note TEXT NOT NULL DEFAULT '',
	batch_id TEXT REFERENCES batches (id) ON DELETE SET NULL,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX one_confirmed ON feedback (version_id, person_id) WHERE is_confirmed = 1;
CREATE UNIQUE INDEX one_unconfirmed ON feedback (version_id, session) WHERE is_confirmed = 0;
CREATE INDEX feedback_by_person ON feedback (person_id);
CREATE INDEX feedback_by_session ON feedback (session);
CREATE INDEX feedback_by_batch ON feedback (batch_id);

-- Only the hash of a link is kept. An invite works until it expires, the others work once.
CREATE TABLE links (
	hash TEXT PRIMARY KEY,
	kind TEXT NOT NULL CHECK (kind IN ('confirm', 'signin', 'invite')),
	person_id INTEGER NOT NULL REFERENCES people (id) ON DELETE CASCADE,
	session TEXT,
	path TEXT NOT NULL,
	wants_updates INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL
);

CREATE TABLE batches (
	id TEXT PRIMARY KEY,
	type TEXT NOT NULL REFERENCES types (slug),
	created_at INTEGER NOT NULL,
	delivered_at INTEGER,
	attempts INTEGER NOT NULL DEFAULT 0,
	started_at INTEGER,
	done_at INTEGER,
	summary TEXT
);

CREATE TABLE announcements (
	id INTEGER PRIMARY KEY,
	type TEXT NOT NULL REFERENCES types (slug),
	person_id INTEGER NOT NULL REFERENCES people (id) ON DELETE CASCADE,
	created_at INTEGER NOT NULL,
	sent_at INTEGER,
	error TEXT
);
