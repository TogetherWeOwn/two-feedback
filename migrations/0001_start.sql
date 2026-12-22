CREATE TABLE types (
	slug TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	description TEXT NOT NULL
);

CREATE TABLE rounds (
	id INTEGER PRIMARY KEY,
	type TEXT NOT NULL REFERENCES types (slug),
	slug TEXT NOT NULL,
	title TEXT NOT NULL,
	description TEXT NOT NULL,
	cover TEXT NOT NULL,
	made TEXT NOT NULL,
	visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'invited', 'public')),
	is_open INTEGER NOT NULL DEFAULT 1,
	published_at INTEGER NOT NULL,
	UNIQUE (type, slug)
);

CREATE TABLE files (
	round_id INTEGER NOT NULL REFERENCES rounds (id) ON DELETE CASCADE,
	path TEXT NOT NULL,
	hash TEXT NOT NULL,
	PRIMARY KEY (round_id, path)
);

CREATE INDEX files_by_hash ON files (hash);

-- One question in one round. Rows with the same design are versions of one design.
CREATE TABLE versions (
	id INTEGER PRIMARY KEY,
	round_id INTEGER NOT NULL REFERENCES rounds (id) ON DELETE CASCADE,
	key TEXT NOT NULL,
	position INTEGER NOT NULL,
	label TEXT NOT NULL,
	image TEXT,
	media TEXT NOT NULL,
	options TEXT NOT NULL,
	picks TEXT NOT NULL,
	design INTEGER,
	number INTEGER NOT NULL DEFAULT 1,
	revises INTEGER REFERENCES versions (id),
	changed TEXT,
	why TEXT,
	UNIQUE (round_id, key),
	UNIQUE (design, number)
);

CREATE TABLE people (
	id INTEGER PRIMARY KEY,
	email TEXT UNIQUE,
	name TEXT NOT NULL,
	email_confirmed_at INTEGER,
	updates_at INTEGER,
	stopped_at INTEGER,
	stop_token TEXT NOT NULL UNIQUE,
	is_owner INTEGER NOT NULL DEFAULT 0,
	is_trusted INTEGER NOT NULL DEFAULT 0,
	is_blocked INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	seen_at INTEGER NOT NULL
);

-- People who don't want invitations. It outlives the person, so it holds only a hash of the address.
CREATE TABLE refusals (
	email_hash TEXT PRIMARY KEY,
	created_at INTEGER NOT NULL
);

-- Whose stop link is in an email we sent in the last 60 days. It outlives the person too.
CREATE TABLE stop_links (
	email_hash TEXT PRIMARY KEY,
	token TEXT NOT NULL UNIQUE,
	mailed_at INTEGER NOT NULL
);

CREATE TABLE invites (
	round_id INTEGER NOT NULL REFERENCES rounds (id) ON DELETE CASCADE,
	person_id INTEGER NOT NULL REFERENCES people (id) ON DELETE CASCADE,
	created_at INTEGER NOT NULL,
	PRIMARY KEY (round_id, person_id)
);

-- A device. It has a person only after that person opened a link we gave them.
CREATE TABLE sessions (
	hash TEXT PRIMARY KEY,
	person_id INTEGER REFERENCES people (id) ON DELETE CASCADE,
	expires_at INTEGER NOT NULL
);

CREATE TABLE responses (
	id INTEGER PRIMARY KEY,
	round_id INTEGER NOT NULL REFERENCES rounds (id) ON DELETE CASCADE,
	person_id INTEGER REFERENCES people (id) ON DELETE CASCADE,
	session TEXT REFERENCES sessions (hash) ON DELETE SET NULL,
	is_confirmed INTEGER NOT NULL DEFAULT 0,
	note TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'approved', 'dismissed')),
	approved_at INTEGER,
	owner_note TEXT NOT NULL DEFAULT '',
	batch_id TEXT REFERENCES batches (id) ON DELETE SET NULL,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX one_confirmed_response ON responses (round_id, person_id) WHERE is_confirmed = 1;
CREATE UNIQUE INDEX one_unconfirmed_response ON responses (round_id, session) WHERE is_confirmed = 0;

CREATE TABLE answers (
	response_id INTEGER NOT NULL REFERENCES responses (id) ON DELETE CASCADE,
	version_id INTEGER NOT NULL REFERENCES versions (id),
	value TEXT,
	picks TEXT NOT NULL,
	note TEXT NOT NULL,
	is_left_out INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (response_id, version_id)
);

CREATE INDEX answers_by_version ON answers (version_id);

-- Only the hash of a link is kept. An invite works until it expires, the others work once.
CREATE TABLE links (
	hash TEXT PRIMARY KEY,
	kind TEXT NOT NULL CHECK (kind IN ('confirm', 'signin', 'invite')),
	person_id INTEGER NOT NULL REFERENCES people (id) ON DELETE CASCADE,
	response_id INTEGER REFERENCES responses (id) ON DELETE CASCADE,
	path TEXT NOT NULL,
	wants_updates INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL
);

CREATE TABLE batches (
	id TEXT PRIMARY KEY,
	round_id INTEGER NOT NULL REFERENCES rounds (id) ON DELETE CASCADE,
	created_at INTEGER NOT NULL,
	delivered_at INTEGER,
	attempts INTEGER NOT NULL DEFAULT 0,
	started_at INTEGER,
	done_at INTEGER,
	summary TEXT,
	next_round_id INTEGER REFERENCES rounds (id) ON DELETE SET NULL
);

CREATE TABLE announcements (
	round_id INTEGER NOT NULL REFERENCES rounds (id) ON DELETE CASCADE,
	person_id INTEGER NOT NULL REFERENCES people (id) ON DELETE CASCADE,
	created_at INTEGER NOT NULL,
	sent_at INTEGER,
	error TEXT,
	PRIMARY KEY (round_id, person_id)
);

CREATE TABLE settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);
