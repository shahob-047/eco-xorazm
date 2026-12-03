ALTER TABLE sessions ADD COLUMN auth_method TEXT NOT NULL DEFAULT 'google';
UPDATE sessions SET auth_method=provider;
CREATE TABLE password_credentials (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL
);
