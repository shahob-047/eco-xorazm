import { audit, bool, choice, ensure, integer, notify, pagination, text } from './http.mjs';
import { permit, requireOwner, requireUser } from './access.mjs';

const feedbackCategories = ['Complaint', 'Suggestion', 'General feedback', 'Improvement idea'];
const feedbackStates = ['Submitted', 'Under Review', 'Accepted', 'Rejected', 'Resolved'];

export function personalProfile(db, actor) {
  return db.one(`SELECT u.id,u.email,u.membership_state,p.first_name,p.last_name,p.phone,p.telegram_username,
    p.membership,p.public_name,t.position,t.faculty,t.year,t.group_name,i.username AS linked_username,
    i.subject IS NOT NULL AS telegram_linked,k.name AS rank,k.level AS rank_level
    FROM users u LEFT JOIN profiles p ON p.user_id=u.id LEFT JOIN university_profiles t ON t.user_id=u.id
    LEFT JOIN identities i ON i.user_id=u.id AND i.provider='telegram' JOIN ranks k ON k.id=u.rank_id WHERE u.id=?`, actor.id);
}

function saveProfile(db, actor, body) {
  const first = text(body.first_name, 'First name', 80);
  const last = text(body.last_name, 'Last name', 80);
  const phone = text(body.phone, 'Phone number', 40).replace(/[\s().-]/g, '');
  ensure(/^\+[1-9]\d{6,14}$/.test(phone), 400, 'Enter an international phone number beginning with + and a country code.');
  const username = text(body.telegram_username, 'Telegram username', 33).replace(/^@/, '');
  ensure(/^[A-Za-z0-9_]{5,32}$/.test(username), 400, 'Enter a valid Telegram username.');
  const membership = choice(body.membership, ['University', 'External'], 'membership type');
  const publicName = text(body.public_name, 'Public display name', 60, true);
  let university;
  if (membership === 'University') {
    const position = choice(body.position, ['Student', 'Teacher', 'University Staff', 'Other'], 'university position');
    const faculty = text(body.faculty, 'Faculty', 150);
    university = [
      position, faculty,
      position === 'Student' ? integer(body.year, 'academic year', 1, 10) : null,
      position === 'Student' ? text(body.group_name, 'Group', 80) : null,
    ];
  }
  return db.transaction(() => {
    const old = personalProfile(db, actor);
    db.run(`INSERT INTO profiles (user_id,first_name,last_name,phone,telegram_username,membership,public_name)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET first_name=excluded.first_name,
      last_name=excluded.last_name,phone=excluded.phone,telegram_username=excluded.telegram_username,
      membership=excluded.membership,public_name=excluded.public_name,updated_at=CURRENT_TIMESTAMP`,
      actor.id, first, last, phone, username, membership, publicName);
    db.run('DELETE FROM university_profiles WHERE user_id=?', actor.id);
    if (university) db.run('INSERT INTO university_profiles VALUES (?,?,?,?,?)', actor.id, ...university);
    if (!actor.is_owner && (!old.membership || old.membership !== membership)) {
      db.run("UPDATE users SET membership_state='Pending' WHERE id=?", actor.id);
    }
    return personalProfile(db, actor);
  });
}

export function reputation(db, id) {
  return db.one(`SELECT count(*) AS count,round(avg((contribution+cooperation+participation+responsibility)/4.0),2) AS average
    FROM user_ratings WHERE recipient_id=? AND hidden=0`, id);
}

function feedbackThread(db, userId, id) {
  const row = db.one('SELECT id,subject,message,category,status,created_at FROM feedback WHERE id=? AND user_id=?', id, userId);
  ensure(row, 404, 'Feedback submission not found.');
  return { ...row, responses: db.all('SELECT id,message,created_at FROM feedback_responses WHERE feedback_id=? AND internal=0 ORDER BY id', id) };
}

function reviewFeedback(db, actor, id, input) {
  permit(db, actor, 'review_feedback');
  const status = choice(input.status, feedbackStates, 'status');
  const message = text(input.message, 'Response', 5000, true);
  const internal = bool(input.internal, 'response visibility');
  return db.transaction(() => {
    const row = db.one('SELECT id,user_id,status FROM feedback WHERE id=?', id);
    ensure(row, 404, 'Feedback submission not found.');
    db.run('UPDATE feedback SET status=? WHERE id=?', status, id);
    if (message) db.run('INSERT INTO feedback_responses (feedback_id,author_id,message,internal) VALUES (?,?,?,?)',
      id, actor.id, message, internal);
    if (status !== row.status || (message && !internal)) notify(db, row.user_id, 'Your feedback submission has an update.');
    audit(db, actor, 'feedback.reviewed', 'feedback', id, { status });
    return { ok: true };
  });
}

function requestRank(db, actor, input) {
  requireUser(actor, true);
  const requested = integer(input.rank_id, 'requested rank');
  const explanation = text(input.explanation, 'Explanation', 5000);
  return db.transaction(() => {
    const ranks = db.one(`SELECT current.id AS present,current.level AS current_level,target.level AS target_level
      FROM users u JOIN ranks current ON current.id=u.rank_id JOIN ranks target ON target.id=? WHERE u.id=?`, requested, actor.id);
    ensure(ranks && ranks.target_level > ranks.current_level, 400, 'Choose a rank above your current rank.');
    ensure(!db.one("SELECT id FROM rank_requests WHERE user_id=? AND status='Pending'", actor.id), 409, 'Your existing request is awaiting review.');
    db.run('INSERT INTO rank_requests (user_id,previous_rank,requested_rank,explanation) VALUES (?,?,?,?)',
      actor.id, ranks.present, requested, explanation);
    return { ok: true };
  });
}

function reviewRank(db, actor, id, input) {
  permit(db, actor, 'approve_rank');
  const status = choice(input.status, ['Approved', 'Rejected'], 'decision');
  return db.transaction(() => {
    const row = db.one(`SELECT r.*,u.rank_id AS current_rank,u.suspended,u.membership_state,current.level AS current_level,target.level AS target_level
      FROM rank_requests r JOIN users u ON u.id=r.user_id JOIN ranks current ON current.id=u.rank_id
      JOIN ranks target ON target.id=r.requested_rank WHERE r.id=?`, id);
    ensure(row && row.status === 'Pending', 409, 'There is no pending request with this ID.');
    ensure(row.user_id !== actor.id, 403, 'An administrator cannot review their own request.');
    if (status === 'Approved') {
      ensure(!row.suspended && row.membership_state === 'Approved' && row.previous_rank === row.current_rank && row.target_level > row.current_level, 409,
        'The applicant’s membership or rank changed since this request was submitted.');
      db.run('UPDATE users SET rank_id=? WHERE id=?', row.requested_rank, row.user_id);
    }
    db.run('UPDATE rank_requests SET status=?,reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?', status, actor.id, id);
    audit(db, actor, 'rank.' + status.toLowerCase(), 'rank_request', id,
      { userId: row.user_id, previous: row.previous_rank, requested: row.requested_rank });
    notify(db, row.user_id, 'Your rank request was ' + status.toLowerCase() + '.');
    return { ok: true };
  });
}

function community(db, url) {
  const { page, size, offset } = pagination(url);
  const query = (url.searchParams.get('q') || '').trim().slice(0, 100);
  const items = db.all(`SELECT u.id,p.public_name,k.name AS rank,
    round(avg((t.contribution+t.cooperation+t.participation+t.responsibility)/4.0),2) AS average,count(t.rater_id) AS count
    FROM profiles p JOIN users u ON u.id=p.user_id JOIN ranks k ON k.id=u.rank_id
    LEFT JOIN user_ratings t ON t.recipient_id=u.id AND t.hidden=0
    WHERE p.public_name IS NOT NULL AND u.suspended=0 AND u.membership_state='Approved' AND instr(lower(p.public_name),lower(?))>0
    GROUP BY u.id ORDER BY p.public_name,u.id LIMIT ? OFFSET ?`, query || '', size + 1, offset);
  return { page, items: items.slice(0, size), more: items.length > size };
}

function rateMember(db, actor, id, input) {
  requireUser(actor, true);
  ensure(id !== actor.id, 400, 'You cannot rate yourself.');
  const values = ['contribution', 'cooperation', 'participation', 'responsibility'].map(category =>
    integer(input[category], category + ' rating', 1, 5));
  return db.transaction(() => {
    ensure(db.one(`SELECT 1 FROM users u JOIN profiles p ON p.user_id=u.id
      WHERE u.id=? AND u.suspended=0 AND u.membership_state='Approved' AND p.public_name IS NOT NULL`, id), 404, 'Member not found.');
    ensure(db.one(`SELECT 1 FROM mission_participants a JOIN mission_participants b ON b.mission_id=a.mission_id
      JOIN missions m ON m.id=a.mission_id WHERE a.user_id=? AND b.user_id=? AND m.status IN ('Completed','Archived') LIMIT 1`,
      actor.id, id), 403, 'You can rate members after completing a shared mission.');
    ensure(db.run(`INSERT OR IGNORE INTO user_ratings (rater_id,recipient_id,contribution,cooperation,participation,responsibility)
      VALUES (?,?,?,?,?,?)`, actor.id, id, ...values).changes === 1, 409, 'You have already rated this member.');
    return { ok: true };
  });
}

function dashboard(db, actor) {
  const id = actor.id;
  return {
    profile: personalProfile(db, actor),
    roles: db.all('SELECT r.name FROM roles r JOIN user_roles ur ON ur.role_id=r.id WHERE ur.user_id=? ORDER BY r.name', id).map(row => row.name),
    reputation: reputation(db, id),
    missions: db.all(`SELECT m.id,m.title,m.status,m.published,p.joined_at,r.status AS report_status,t.stars
      FROM mission_participants p JOIN missions m ON m.id=p.mission_id
      LEFT JOIN mission_reports r ON r.mission_id=p.mission_id AND r.user_id=p.user_id
      LEFT JOIN mission_ratings t ON t.mission_id=p.mission_id AND t.user_id=p.user_id
      WHERE p.user_id=? ORDER BY p.joined_at DESC,m.id DESC LIMIT 100`, id),
    achievements: db.all('SELECT id,title,description,created_at FROM achievements WHERE user_id=? ORDER BY id DESC LIMIT 100', id),
    feedback: db.all('SELECT id,subject,category,status,created_at FROM feedback WHERE user_id=? ORDER BY id DESC LIMIT 100', id),
    requests: db.all(`SELECT r.id,r.explanation,r.status,r.created_at,r.reviewed_at,k.name AS requested,a.name AS previous
      FROM rank_requests r JOIN ranks k ON k.id=r.requested_rank JOIN ranks a ON a.id=r.previous_rank
      WHERE r.user_id=? ORDER BY r.id DESC LIMIT 100`, id),
    notifications: db.all('SELECT id,message,read_at,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 30', id),
    options: db.all('SELECT id,name FROM ranks WHERE level>(SELECT k.level FROM ranks k JOIN users u ON u.rank_id=k.id WHERE u.id=?) ORDER BY level', id),
  };
}

export function memberApi({ db, actor, url, method, input, parts, throttle }) {
  const [group, raw, action] = parts;
  if (group === 'profile') {
    requireUser(actor);
    if (method === 'PATCH') return saveProfile(db, actor, input);
    if (method === 'GET') return personalProfile(db, actor);
  }
  if (method === 'GET' && group === 'dashboard') return dashboard(db, requireUser(actor));
  if (group === 'notifications' && method === 'PATCH') {
    requireUser(actor);
    db.run('UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE user_id=? AND read_at IS NULL', actor.id);
    return { ok: true };
  }
  if (group === 'community') {
    if (method === 'GET' && !raw) return community(db, url);
    if (method === 'POST' && action === 'rate') {
      requireUser(actor, true);
      throttle('ratings', 12, 30);
      return rateMember(db, actor, integer(Number(raw), 'member ID'), input);
    }
  }
  if (group === 'feedback') {
    requireUser(actor);
    if (method === 'GET' && raw) return feedbackThread(db, actor.id, integer(Number(raw), 'feedback ID'));
    if (method === 'POST' && !raw) {
      ensure(actor.registered, 403, 'Complete your profile before sending feedback.');
      throttle('feedback', 4, 12);
      const result = db.run('INSERT INTO feedback (user_id,subject,message,category) VALUES (?,?,?,?)', actor.id,
        text(input.subject, 'Subject', 160), text(input.message, 'Message', 5000), choice(input.category, feedbackCategories, 'category'));
      return { id: Number(result.lastInsertRowid) };
    }
  }
  if (group === 'rank-requests' && method === 'POST') return requestRank(db, actor, input);
  if (group === 'admin' && ['feedback', 'rank-requests', 'ratings'].includes(raw)) {
    const { page, size, offset } = pagination(url);
    if (raw === 'feedback') {
      permit(db, actor, 'review_feedback');
      if (method === 'PATCH') return reviewFeedback(db, actor, integer(Number(action), 'feedback ID'), input);
      if (method === 'GET' && action) {
        const id = integer(Number(action), 'feedback ID');
        const row = db.one('SELECT * FROM feedback WHERE id=?', id);
        ensure(row, 404, 'Feedback submission not found.');
        return { ...row, responses: db.all('SELECT id,message,internal,created_at FROM feedback_responses WHERE feedback_id=? ORDER BY id', id) };
      }
      if (method === 'GET') {
        const items = db.all("SELECT * FROM feedback ORDER BY status NOT IN ('Submitted','Under Review'), id DESC LIMIT ? OFFSET ?", size + 1, offset);
        return { items: items.slice(0, size), page, more: items.length > size };
      }
    }
    if (raw === 'rank-requests') {
      permit(db, actor, 'approve_rank');
      if (method === 'PATCH') return reviewRank(db, actor, integer(Number(action), 'request ID'), input);
      if (method === 'GET') {
        const items = db.all(`SELECT r.*,COALESCE(p.public_name,'Member #'||r.user_id) AS applicant,
          k.name AS requested,a.name AS previous,current.name AS current_rank FROM rank_requests r
          LEFT JOIN profiles p ON p.user_id=r.user_id JOIN ranks k ON k.id=r.requested_rank JOIN ranks a ON a.id=r.previous_rank
          JOIN users u ON u.id=r.user_id JOIN ranks current ON current.id=u.rank_id
          ORDER BY r.status<>'Pending',r.id DESC LIMIT ? OFFSET ?`, size + 1, offset);
        return { items: items.slice(0, size), page, more: items.length > size };
      }
    }
    if (raw === 'ratings') {
      requireOwner(actor);
      if (method === 'PATCH') {
        const recipient = integer(Number(action), 'recipient ID');
        const from = integer(input.rater_id, 'rater ID');
        const hidden = bool(input.hidden, 'visibility');
        return db.transaction(() => {
          ensure(db.run('UPDATE user_ratings SET hidden=? WHERE rater_id=? AND recipient_id=?', hidden, from, recipient).changes,
            404, 'Rating not found.');
          audit(db, actor, 'rating.visibility_changed', 'user', recipient, { raterId: from, hidden });
          return { ok: true };
        });
      }
      if (method === 'GET') {
        const items = db.all(`SELECT r.*, (SELECT count(*) FROM user_ratings WHERE rater_id=r.rater_id AND date(created_at)=date(r.created_at)) AS daily_ratings,
          EXISTS(SELECT 1 FROM user_ratings WHERE rater_id=r.recipient_id AND recipient_id=r.rater_id) AS reciprocal
          FROM user_ratings r ORDER BY reciprocal DESC,daily_ratings DESC,r.created_at DESC,r.rater_id,r.recipient_id LIMIT ? OFFSET ?`, size + 1, offset);
        return { items: items.slice(0, size), page, more: items.length > size };
      }
    }
  }
}
