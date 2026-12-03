import { audit, bool, choice, ensure, integer, notify, pagination, text } from './http.mjs';
import { accessFor, permit, requireOwner } from './access.mjs';
import { personalProfile } from './members.mjs';
import { tashkentDate } from './content.mjs';

function stats(db) {
  const values = db.one(`SELECT
    (SELECT count(*) FROM profiles) AS registered,
    (SELECT count(*) FROM profiles WHERE membership='University') AS university,
    (SELECT count(*) FROM profiles WHERE membership='External') AS external,
    (SELECT count(*) FROM users u WHERE u.suspended=0 AND EXISTS(SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.expires>?)) AS active_users,
    (SELECT count(*) FROM missions) AS missions,
    (SELECT count(*) FROM missions WHERE status='Active') AS active_missions,
    (SELECT count(*) FROM missions WHERE status IN ('Completed','Archived')) AS completed_missions,
    (SELECT count(*) FROM events WHERE published=1 AND status IN ('Upcoming','Ongoing') AND event_date>=?) AS upcoming_events,
    (SELECT count(*) FROM feedback WHERE status IN ('Submitted','Under Review')) AS pending_feedback,
    (SELECT count(*) FROM rank_requests WHERE status='Pending') AS pending_ranks`, Date.now(), tashkentDate());
  const roles = db.all(`SELECT r.name,count(ur.user_id) AS count FROM roles r
    LEFT JOIN user_roles ur ON ur.role_id=r.id GROUP BY r.id ORDER BY r.name`);
  return { ...values, roles: [{ name: 'Owner', count: db.one('SELECT count(*) AS total FROM users WHERE is_owner=1').total }, ...roles] };
}

function directory(db, url, actor) {
  const { page, size, offset } = pagination(url);
  const search = (url.searchParams.get('q') || '').trim().slice(0, 100);
  const faculty = (url.searchParams.get('faculty') || '').trim().slice(0, 150);
  const membership = url.searchParams.get('membership') || '';
  const year = url.searchParams.get('year') ? integer(Number(url.searchParams.get('year')), 'academic year', 1, 10) : 0;
  ensure(actor.is_owner || (!faculty && !membership && !year), 403, 'University and membership filters are available to the owner.');
  const role = url.searchParams.get('role') ? integer(Number(url.searchParams.get('role')), 'role ID') : 0;
  const items = db.all(`SELECT u.id,u.is_owner,u.membership_state,u.suspended,u.created_at,p.public_name, CASE WHEN ?=1 THEN p.membership END AS membership, CASE WHEN ?=1 THEN trim(p.first_name||' '||p.last_name) END AS full_name,
    (SELECT group_concat(r.name, ', ') FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id) AS roles
    FROM users u LEFT JOIN profiles p ON p.user_id=u.id LEFT JOIN university_profiles t ON t.user_id=u.id
    WHERE (?='' OR instr(lower(COALESCE(p.public_name,'')),lower(?))>0 OR CAST(u.id AS TEXT)=? OR (?=1 AND instr(lower(p.first_name||' '||p.last_name),lower(?))>0))
      AND (?='' OR p.membership=?) AND (?='' OR instr(lower(t.faculty),lower(?))>0)
      AND (?=0 OR t.year=?) AND (?=0 OR EXISTS(SELECT 1 FROM user_roles WHERE user_id=u.id AND role_id=?))
    ORDER BY u.id DESC LIMIT ? OFFSET ?`, actor.is_owner, actor.is_owner, search, search, search, actor.is_owner, search, membership, membership, faculty, faculty, year, year, role, role, size + 1, offset);
  return { page, items: items.slice(0, size), more: items.length > size };
}

function manageUser(db, actor, id, input) {
  return db.transaction(() => {
    const member = db.one('SELECT id,is_owner,suspended,membership_state FROM users WHERE id=?', id);
    ensure(member, 404, 'Member not found.');
    ensure(!member.is_owner && id !== actor.id, 403, 'This account is protected from this action.');
    if (input.action === 'suspension') {
      permit(db, actor, 'manage_users');
      const suspended = bool(input.suspended, 'account status');
      db.run('UPDATE users SET suspended=? WHERE id=?', suspended, id);
      if (suspended) {
        db.run('DELETE FROM sessions WHERE user_id=?', id);
        db.run('DELETE FROM oauth_attempts WHERE user_id=?', id);
      }
      audit(db, actor, suspended ? 'user.suspended' : 'user.reactivated', 'user', id);
    } else if (input.action === 'membership') {
      permit(db, actor, 'manage_users');
      const state = choice(input.status, ['Approved', 'Rejected'], 'membership decision');
      ensure(db.one('SELECT user_id FROM profiles WHERE user_id=?', id), 409, 'The member must complete registration first.');
      db.run('UPDATE users SET membership_state=? WHERE id=?', state, id);
      audit(db, actor, 'membership.' + state.toLowerCase(), 'user', id);
      notify(db, id, 'Your membership was ' + state.toLowerCase() + '.');
    } else if (input.action === 'roles') {
      requireOwner(actor);
      ensure(Array.isArray(input.roles) && input.roles.length <= 100, 400, 'Choose valid roles.');
      const roles = Array.from(new Set(input.roles.map(role => integer(role, 'role ID'))));
      for (const role of roles) ensure(db.one('SELECT id FROM roles WHERE id=?', role), 400, 'Choose an existing role.');
      db.run('DELETE FROM user_roles WHERE user_id=?', id);
      for (const role of roles) db.run('INSERT INTO user_roles VALUES (?,?)', id, role);
      audit(db, actor, 'user.roles_changed', 'user', id, { roles });
    } else if (input.action === 'recognition') {
      requireOwner(actor);
      db.run('INSERT INTO achievements (user_id,title,description,awarded_by) VALUES (?,?,?,?)', id,
        text(input.title, 'Title', 150), text(input.description, 'Description', 3000, true), actor.id);
      audit(db, actor, 'user.recognized', 'user', id);
      notify(db, id, 'You received a new recognition.');
    } else ensure(false, 400, 'Choose a valid action.');
    return { ok: true };
  });
}

function roleEditable(db, actor, roleId, permissions) {
  if (actor.is_owner) return true;
  if (roleId && db.one('SELECT 1 FROM user_roles WHERE user_id=? AND role_id=?', actor.id, roleId)) return false;
  const allowed = accessFor(db, actor);
  return permissions.every(permission => allowed.has(permission));
}

function rolesList(db, actor) {
  const permissions = [...accessFor(db, actor)].sort();
  const roles = db.all('SELECT * FROM roles ORDER BY name');
  const assigned = db.all('SELECT role_id,permission FROM role_permissions ORDER BY permission');
  return { permissions, items: roles.map(role => {
    const rolePermissions = assigned.filter(row => row.role_id === role.id).map(row => row.permission);
    return { ...role, permissions: rolePermissions, editable: roleEditable(db, actor, role.id, rolePermissions) };
  }) };
}

function changeRole(db, actor, method, raw, input) {
  permit(db, actor, 'manage_roles');
  let id = raw ? integer(Number(raw), 'role ID') : null;
  return db.transaction(() => {
    const current = id ? db.one('SELECT * FROM roles WHERE id=?', id) : null;
    ensure(!id || current, 404, 'Role not found.');
    const existing = id ? db.all('SELECT permission FROM role_permissions WHERE role_id=?', id).map(row => row.permission) : [];
    ensure(roleEditable(db, actor, id, existing), 403, 'You cannot modify roles assigned to you or roles outside your permissions.');
    if (method === 'DELETE') {
      ensure(current && !current.required, 409, 'This position is required.');
      db.run('DELETE FROM roles WHERE id=?', id);
      audit(db, actor, 'role.deleted', 'role', id, { name: current.name });
      return { ok: true };
    }
    const name = text(input.name, 'Role name', 100);
    ensure(name.toLowerCase() !== 'owner' && (!current?.required || current.name === name), 400, 'This role name is reserved.');
    ensure(Array.isArray(input.permissions) && input.permissions.length <= 30, 400, 'Choose valid permissions.');
    const validPermissions = new Set(db.all('SELECT name FROM permissions').map(row => row.name));
    const selected = Array.from(new Set(input.permissions));
    ensure(selected.every(permission => validPermissions.has(permission)), 400, 'Choose existing permissions.');
    ensure(roleEditable(db, actor, id, selected), 403, 'You can only grant permissions your account holds.');
    if (id) {
      db.run('UPDATE roles SET name=? WHERE id=?', name, id);
      db.run('DELETE FROM role_permissions WHERE role_id=?', id);
    } else {
      id = Number(db.run('INSERT INTO roles (name) VALUES (?)', name).lastInsertRowid);
    }
    for (const permission of selected) db.run('INSERT INTO role_permissions VALUES (?,?)', id, permission);
    audit(db, actor, current ? 'role.permissions_changed' : 'role.created', 'role', id, { permissions: selected });
    return { id };
  });
}

export function adminApi({ db, actor, url, method, input, parts }) {
  const [group, section, raw] = parts;
  if (group !== 'admin') return;
  if (method === 'GET' && section === 'stats') {
    permit(db, actor, 'view_statistics');
    return stats(db);
  }
  if (section === 'users') {
    if (method === 'GET') {
      permit(db, actor, 'manage_users');
      if (!raw) return { ...directory(db, url, actor), roleOptions: db.all('SELECT id,name FROM roles ORDER BY name') };
      requireOwner(actor);
      const id = integer(Number(raw), 'member ID');
      const account = db.one('SELECT id,is_owner,suspended,membership_state,created_at FROM users WHERE id=?', id);
      ensure(account, 404, 'Member not found.');
      return { account, profile: personalProfile(db, account), roles: db.all('SELECT role_id FROM user_roles WHERE user_id=?', id).map(row => row.role_id) };
    }
    if (method === 'PATCH' && raw) return manageUser(db, actor, integer(Number(raw), 'member ID'), input);
  }
  if (section === 'roles') {
    if (method === 'GET') {
      permit(db, actor, 'manage_roles');
      return rolesList(db, actor);
    }
    if ((method === 'POST' && !raw) || (['PATCH', 'DELETE'].includes(method) && raw)) return changeRole(db, actor, method, raw, input);
  }
  if (section === 'ranks') {
    requireOwner(actor);
    if (method === 'GET') return { items: db.all('SELECT * FROM ranks ORDER BY level') };
    if (method === 'POST') {
      return db.transaction(() => {
        const name = text(input.name, 'Rank name', 90);
        const level = integer(input.level, 'rank level', 1, 1000);
        const id = Number(db.run('INSERT INTO ranks (name,level) VALUES (?,?)', name, level).lastInsertRowid);
        audit(db, actor, 'rank.created', 'rank', id, { level });
        return { id };
      });
    }
  }
  if (section === 'audit' && method === 'GET') {
    requireOwner(actor);
    const { page, size, offset } = pagination(url);
    const items = db.all('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ? OFFSET ?', size + 1, offset);
    return { page, items: items.slice(0, size), more: items.length > size };
  }
}
