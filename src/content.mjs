import { audit, bool, choice, date, ensure, integer, link, notify, pagination, text } from './http.mjs';
import { permit, requireUser } from './access.mjs';

const missionStates = ['Upcoming', 'Active', 'Completed', 'Archived'];
const eventStates = ['Draft', 'Upcoming', 'Ongoing', 'Completed', 'Cancelled', 'Archived'];
export const tashkentDate = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tashkent' }).format(new Date());

function mission(db, id, publicOnly = true) {
  const row = db.one('SELECT * FROM missions WHERE id=? AND (?=0 OR published=1)', id, Number(publicOnly));
  ensure(row, 404, 'Mission not found.');
  return row;
}

function saveMission(db, actor, input, id) {
  permit(db, actor, id ? 'edit_missions' : 'publish_missions');
  const old = id ? mission(db, id, false) : null;
  const published = bool(input.published, 'publication setting');
  if (published !== (old?.published ?? 0)) permit(db, actor, 'publish_missions');
  const start = date(input.start_date, 'start date');
  const end = date(input.end_date, 'end date');
  ensure(start <= end, 400, 'The end date must follow the start date.');
  const month = start.slice(0, 7);
  const slot = integer(input.slot, 'monthly mission slot', 1, 2);
  const values = [
    month, slot, text(input.title, 'Title', 120), text(input.description, 'Description', 4000),
    text(input.objectives, 'Objectives', 4000), text(input.instructions, 'Instructions', 4000),
    text(input.category, 'Category', 70, true), start, end, text(input.requirements, 'Participation requirements', 2000),
    text(input.outcomes, 'Expected outcomes', 2000), text(input.results, 'Results', 4000, true),
    link(input.image_url, 'Image URL'), link(input.materials_url, 'Materials URL'),
    choice(input.status, missionStates, 'status'), published,
  ];
  return db.transaction(() => {
    ensure(!db.one('SELECT id FROM missions WHERE month=? AND slot=? AND id<>?', month, slot, id || 0),
      409, 'This month already has a mission in slot ' + slot + '.');
    if (id) {
      db.run(`UPDATE missions SET month=?,slot=?,title=?,description=?,objectives=?,instructions=?,category=?,
        start_date=?,end_date=?,requirements=?,outcomes=?,results=?,image_url=?,materials_url=?,status=?,published=? WHERE id=?`,
        ...values, id);
    } else {
      id = Number(db.run(`INSERT INTO missions (month,slot,title,description,objectives,instructions,category,
        start_date,end_date,requirements,outcomes,results,image_url,materials_url,status,published)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, ...values).lastInsertRowid);
    }
    audit(db, actor, published !== (old?.published ?? 0) ? (published ? 'mission.published' : 'mission.unpublished')
      : old ? 'mission.updated' : 'mission.created', 'mission', id);
    return mission(db, id, false);
  });
}

function rateMission(db, actor, current, input) {
  ensure(['Completed', 'Archived'].includes(current.status), 409, 'Ratings open once the mission is completed.');
  const id = current.id;
  const stars = integer(input.stars, 'star rating', 1, 5);
  const comment = text(input.comment, 'Comment', 1500, true);
  ensure(db.run('INSERT OR IGNORE INTO mission_ratings (mission_id,user_id,stars,comment) VALUES (?,?,?,?)',
    id, actor.id, stars, comment).changes === 1, 409, 'You have already rated this mission.');
  return { ok: true };
}

function missionAction(db, actor, id, action, input) {
  requireUser(actor, true);
  return db.transaction(() => {
    const current = mission(db, id);
    if (action === 'join') {
      const today = tashkentDate();
      ensure(current.status === 'Active' && current.start_date <= today && current.end_date >= today,
        409, 'This mission is currently closed to new participants.');
      db.run('INSERT OR IGNORE INTO mission_participants (mission_id,user_id) VALUES (?,?)', id, actor.id);
      return { ok: true };
    }
    ensure(db.one('SELECT 1 FROM mission_participants WHERE mission_id=? AND user_id=?', id, actor.id),
      403, 'Join this mission before submitting a report or rating.');
    if (action === 'rate') return rateMission(db, actor, current, input);
    ensure(['Active', 'Completed'].includes(current.status), 409, 'This mission is closed to reports.');
    const report = text(input.report, 'Report', 5000);
    const previous = db.one('SELECT status FROM mission_reports WHERE mission_id=? AND user_id=?', id, actor.id);
    ensure(!previous || previous.status === 'Rejected', 409, 'A report is already on file.');
    db.run(`INSERT INTO mission_reports (mission_id,user_id,report) VALUES (?,?,?)
      ON CONFLICT(mission_id,user_id) DO UPDATE SET report=excluded.report,status='Submitted',
      submitted_at=CURRENT_TIMESTAMP,reviewed_by=NULL,reviewed_at=NULL`, id, actor.id, report);
    return { ok: true };
  });
}

function event(db, id, publicOnly = true) {
  const row = db.one('SELECT * FROM events WHERE id=? AND (?=0 OR published=1)', id, Number(publicOnly));
  ensure(row, 404, 'Event not found.');
  return row;
}

function saveEvent(db, actor, input, id) {
  permit(db, actor, 'manage_events');
  const old = id ? event(db, id, false) : null;
  const status = choice(input.status, eventStates, 'status');
  const published = bool(input.published, 'publication setting');
  ensure(!published || !['Draft', 'Archived'].includes(status), 400, 'Choose another status before publishing.');
  const time = text(input.start_time, 'Start time', 5);
  ensure(/^([01]\d|2[0-3]):[0-5]\d$/.test(time), 400, 'Enter a valid starting time.');
  const values = [
    text(input.title, 'Title', 120), text(input.description, 'Description', 5000), date(input.event_date, 'event date'),
    time, text(input.location, 'Location', 250), link(input.image_url, 'Poster URL'), text(input.organizer, 'Organizer', 150),
    text(input.registration, 'Registration information', 2000, true), status, published,
  ];
  return db.transaction(() => {
    if (id) {
      db.run(`UPDATE events SET title=?,description=?,event_date=?,start_time=?,location=?,image_url=?,organizer=?,
        registration=?,status=?,published=? WHERE id=?`, ...values, id);
    } else {
      id = Number(db.run(`INSERT INTO events(title,description,event_date,start_time,location,image_url,organizer,registration,status,published)
        VALUES (?,?,?,?,?,?,?,?,?,?)`, ...values).lastInsertRowid);
    }
    audit(db, actor, published !== (old?.published ?? 0) ? (published ? 'event.published' : 'event.unpublished')
      : old ? 'event.updated' : 'event.created', 'event', id);
    return event(db, id, false);
  });
}

export function publicSummary(db) {
  return {
    stats: db.one(`SELECT
      (SELECT count(*) FROM profiles p JOIN users u ON u.id=p.user_id WHERE u.membership_state='Approved' AND u.suspended=0) AS members,
      (SELECT count(*) FROM missions WHERE published=1 AND status IN ('Completed','Archived')) AS completed,
      (SELECT count(*) FROM mission_participants p JOIN missions m ON m.id=p.mission_id
        WHERE m.published=1 AND m.status IN ('Completed','Archived')) AS contributions,
      (SELECT count(*) FROM events WHERE published=1 AND status IN ('Upcoming','Ongoing') AND event_date>=?) AS upcoming`, tashkentDate()),
    missions: db.all("SELECT * FROM missions WHERE published=1 AND status IN ('Active','Upcoming') ORDER BY start_date DESC LIMIT 2"),
    events: db.all("SELECT * FROM events WHERE published=1 AND status IN ('Upcoming','Ongoing') AND event_date>=? ORDER BY event_date,start_time LIMIT 3", tashkentDate()),
  };
}

export function contentApi({ db, actor, url, method, input, parts, throttle }) {
  const [group, raw, action, person] = parts;
  if (!['missions', 'events'].includes(group)) return;
  const isMission = group === 'missions';
  const admin = raw === 'admin';
  const id = raw && !admin ? integer(Number(raw), group + ' ID') : null;
  if (method === 'GET' && !raw) {
    const { page, size, offset } = pagination(url);
    const items = isMission
      ? db.all('SELECT * FROM missions WHERE published=1 ORDER BY month DESC,slot LIMIT ? OFFSET ?', size + 1, offset)
      : db.all("SELECT * FROM events WHERE published=1 AND status IN ('Upcoming','Ongoing') AND event_date>=? ORDER BY event_date,start_time LIMIT ? OFFSET ?", tashkentDate(), size + 1, offset);
    return { items: items.slice(0, size), page, more: items.length > size };
  }
  if (method === 'GET' && admin) {
    const { page, size, offset } = pagination(url);
    if (isMission) {
      permit(db, actor, url.searchParams.get('mode') === 'publish' ? 'publish_missions' : 'edit_missions');
    } else permit(db, actor, 'manage_events');
    const items = isMission ? db.all('SELECT * FROM missions ORDER BY month DESC,slot LIMIT ? OFFSET ?', size + 1, offset)
      : db.all('SELECT * FROM events ORDER BY event_date DESC,start_time DESC LIMIT ? OFFSET ?', size + 1, offset);
    return { items: items.slice(0, size), page, more: items.length > size };
  }
  if (method === 'GET' && id && !action) {
    if (!isMission) return event(db, id);
    const result = mission(db, id);
    const ratings = db.all('SELECT stars,count(*) AS count FROM mission_ratings WHERE mission_id=? GROUP BY stars ORDER BY stars', id);
    const summary = db.one('SELECT count(*) AS count,round(avg(stars),2) AS average FROM mission_ratings WHERE mission_id=?', id);
    const participation = actor ? db.one(`SELECT p.joined_at,r.status,r.report,t.stars FROM mission_participants p
      LEFT JOIN mission_reports r ON r.mission_id=p.mission_id AND r.user_id=p.user_id
      LEFT JOIN mission_ratings t ON t.mission_id=p.mission_id AND t.user_id=p.user_id
      WHERE p.mission_id=? AND p.user_id=?`, id, actor.id) : null;
    return { ...result, ratings, summary, participation: participation || null };
  }
  if (method === 'GET' && isMission && id && action === 'participants') {
    permit(db, actor, 'edit_missions');
    mission(db, id, false);
    const { page, size, offset } = pagination(url);
    const items = db.all(`SELECT p.user_id,p.joined_at,COALESCE(u.public_name,'Member #'||p.user_id) AS display_name,
      r.report,r.status,r.submitted_at,t.stars,t.comment FROM mission_participants p
      LEFT JOIN profiles u ON u.user_id=p.user_id
      LEFT JOIN mission_reports r ON r.mission_id=p.mission_id AND r.user_id=p.user_id
      LEFT JOIN mission_ratings t ON t.mission_id=p.mission_id AND t.user_id=p.user_id
      WHERE p.mission_id=? ORDER BY p.joined_at,p.user_id LIMIT ? OFFSET ?`, id, size + 1, offset);
    return { items: items.slice(0, size), page, more: items.length > size };
  }
  if (method === 'PATCH' && isMission && id && action === 'participants') {
    permit(db, actor, 'edit_missions');
    const userId = integer(Number(person), 'participant ID');
    return db.transaction(() => {
      ensure(db.one('SELECT 1 FROM mission_participants WHERE mission_id=? AND user_id=?', id, userId), 404, 'Participant not found.');
      if (input.status === 'Remove') {
        db.run('DELETE FROM mission_participants WHERE mission_id=? AND user_id=?', id, userId);
      } else {
        const state = choice(input.status, ['Approved', 'Rejected'], 'report status');
        ensure(db.run(`UPDATE mission_reports SET status=?,reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP
          WHERE mission_id=? AND user_id=? AND status='Submitted'`, state, actor.id, id, userId).changes === 1, 409, 'There is no report awaiting review.');
      }
      audit(db, actor, 'mission.participant_reviewed', 'mission', id, { userId, status: input.status });
      notify(db, userId, 'Your mission participation has been updated.');
      return { ok: true };
    });
  }
  if (method === 'POST' && isMission && id && ['join', 'report', 'rate'].includes(action)) {
    requireUser(actor);
    if (action === 'rate') throttle('ratings', 12, 30);
    return missionAction(db, actor, id, action, input);
  }
  if (method === 'PATCH' && isMission && id && action === 'publication') {
    permit(db, actor, 'publish_missions');
    const published = bool(input.published, 'publication setting');
    return db.transaction(() => {
      const current = mission(db, id, false);
      if (current.published !== published) {
        db.run('UPDATE missions SET published=? WHERE id=?', published, id);
        audit(db, actor, published ? 'mission.published' : 'mission.unpublished', 'mission', id);
      }
      return { ok: true };
    });
  }
  if ((method === 'POST' && !raw) || (method === 'PATCH' && id && !action)) {
    return isMission ? saveMission(db, actor, input, id) : saveEvent(db, actor, input, id);
  }
  if (method === 'DELETE' && id && !action && !isMission) {
    permit(db, actor, 'manage_events');
    return db.transaction(() => {
      event(db, id, false);
      db.run('DELETE FROM events WHERE id=?', id);
      audit(db, actor, 'event.deleted', 'event', id);
      return { ok: true };
    });
  }
}
