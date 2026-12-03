CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  google_subject TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  is_owner INTEGER NOT NULL DEFAULT 0 CHECK (is_owner IN (0,1)),
  suspended INTEGER NOT NULL DEFAULT 0 CHECK (suspended IN (0,1)),
  membership_state TEXT NOT NULL DEFAULT 'Pending' CHECK (membership_state IN ('Pending','Approved','Rejected')),
  rank_id INTEGER NOT NULL DEFAULT 1 REFERENCES ranks(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX single_owner ON users(is_owner) WHERE is_owner = 1;
CREATE TABLE identities (
  provider TEXT NOT NULL CHECK (provider = 'telegram'),
  subject TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  username TEXT,
  PRIMARY KEY (provider, subject),
  UNIQUE (provider, user_id)
);
CREATE TABLE profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  telegram_username TEXT NOT NULL,
  membership TEXT NOT NULL CHECK (membership IN ('University','External')),
  public_name TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE university_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES profiles(user_id) ON DELETE CASCADE,
  position TEXT NOT NULL CHECK (position IN ('Student','Teacher','University Staff','Other')),
  faculty TEXT NOT NULL,
  year INTEGER CHECK (year BETWEEN 1 AND 10),
  group_name TEXT,
  CHECK ((position = 'Student' AND year IS NOT NULL AND group_name IS NOT NULL) OR
         (position <> 'Student' AND year IS NULL AND group_name IS NULL))
);
CREATE TABLE ranks (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, level INTEGER NOT NULL UNIQUE);
INSERT INTO ranks (id,name,level) VALUES (1,'Member',0);
CREATE TABLE roles (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  required INTEGER NOT NULL DEFAULT 0 CHECK (required IN (0,1))
);
INSERT INTO roles (name,required) VALUES ('Chairman of Student Affairs'' Department',1);
CREATE TABLE permissions (name TEXT PRIMARY KEY);
INSERT INTO permissions VALUES ('manage_users'),('manage_roles'),('publish_missions'),
 ('edit_missions'),('manage_events'),('review_feedback'),('approve_rank'),('view_statistics');
CREATE TABLE role_permissions (
  role_id INTEGER REFERENCES roles(id) ON DELETE CASCADE,
  permission TEXT REFERENCES permissions(name),
  PRIMARY KEY (role_id,permission)
);
CREATE TABLE user_roles (
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  role_id INTEGER REFERENCES roles(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id,role_id)
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires);
CREATE TABLE oauth_attempts (
  token_hash TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  nonce TEXT NOT NULL,
  verifier TEXT NOT NULL,
  provider TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX oauth_expiry ON oauth_attempts(expires);
CREATE TABLE rate_limits (
  key TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (key,bucket)
);
CREATE INDEX rate_limit_expiry ON rate_limits(bucket);
CREATE TABLE missions (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot IN (1,2)),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  objectives TEXT NOT NULL,
  instructions TEXT NOT NULL,
  category TEXT,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL CHECK (end_date >= start_date),
  requirements TEXT NOT NULL,
  outcomes TEXT NOT NULL,
  results TEXT,
  image_url TEXT,
  materials_url TEXT,
  status TEXT NOT NULL CHECK (status IN ('Upcoming','Active','Completed','Archived')),
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (month,slot),
  CHECK (month = substr(start_date,1,7))
);
CREATE TABLE mission_participants (
  mission_id INTEGER REFERENCES missions(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (mission_id,user_id)
);
CREATE INDEX mission_participants_by_user ON mission_participants(user_id);
CREATE TABLE mission_reports (
  mission_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  report TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Submitted' CHECK (status IN ('Submitted','Approved','Rejected')),
  submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  PRIMARY KEY (mission_id,user_id),
  FOREIGN KEY (mission_id,user_id) REFERENCES mission_participants(mission_id,user_id) ON DELETE CASCADE
);
CREATE TABLE mission_ratings (
  mission_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (mission_id,user_id),
  FOREIGN KEY (mission_id,user_id) REFERENCES mission_participants(mission_id,user_id) ON DELETE CASCADE
);
CREATE TABLE user_ratings (
  rater_id INTEGER REFERENCES users(id),
  recipient_id INTEGER REFERENCES users(id),
  contribution INTEGER NOT NULL CHECK (contribution BETWEEN 1 AND 5),
  cooperation INTEGER NOT NULL CHECK (cooperation BETWEEN 1 AND 5),
  participation INTEGER NOT NULL CHECK (participation BETWEEN 1 AND 5),
  responsibility INTEGER NOT NULL CHECK (responsibility BETWEEN 1 AND 5),
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (rater_id,recipient_id),
  CHECK (rater_id <> recipient_id)
);
CREATE INDEX user_ratings_received ON user_ratings(recipient_id,hidden);
CREATE TABLE rank_requests (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  previous_rank INTEGER NOT NULL REFERENCES ranks(id),
  requested_rank INTEGER NOT NULL REFERENCES ranks(id),
  explanation TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Approved','Rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT
);
CREATE UNIQUE INDEX one_pending_rank ON rank_requests(user_id) WHERE status = 'Pending';
CREATE INDEX rank_queue ON rank_requests(status,id);
CREATE TABLE achievements (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT,
  awarded_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  event_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  location TEXT NOT NULL,
  image_url TEXT,
  organizer TEXT NOT NULL,
  registration TEXT,
  status TEXT NOT NULL CHECK (status IN ('Draft','Upcoming','Ongoing','Completed','Cancelled','Archived')),
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (published = 0 OR status NOT IN ('Draft','Archived'))
);
CREATE INDEX events_public ON events(published,status,event_date,start_time);
CREATE TABLE feedback (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Complaint','Suggestion','General feedback','Improvement idea')),
  status TEXT NOT NULL DEFAULT 'Submitted' CHECK (status IN ('Submitted','Under Review','Accepted','Rejected','Resolved')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX feedback_author ON feedback(user_id,id);
CREATE INDEX feedback_queue ON feedback(status,id);
CREATE TABLE feedback_responses (
  id INTEGER PRIMARY KEY,
  feedback_id INTEGER NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES users(id),
  message TEXT NOT NULL,
  internal INTEGER NOT NULL DEFAULT 0 CHECK (internal IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX feedback_thread ON feedback_responses(feedback_id,id);
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at TEXT
);
CREATE INDEX notifications_owner ON notifications(user_id,id);
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY,
  actor_id INTEGER NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
