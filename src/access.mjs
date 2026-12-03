import { ensure } from './http.mjs';

export function accessFor(db, actor) {
  if (!actor) return new Set();
  if (actor.is_owner) return new Set(db.all('SELECT name FROM permissions').map(row => row.name));
  if (actor.membership_state !== 'Approved') return new Set();
  return new Set(db.all(`SELECT DISTINCT p.permission FROM user_roles r
    JOIN role_permissions p ON p.role_id=r.role_id WHERE r.user_id=?`, actor.id).map(row => row.permission));
}

export function requireUser(actor, approved = false) {
  ensure(actor, 401, 'Sign in to continue.');
  if (approved) ensure(actor.registered && actor.membership_state === 'Approved', 403, 'An approved membership is required.');
  return actor;
}

export function requireOwner(actor) {
  requireUser(actor);
  ensure(actor.is_owner, 403, 'This action requires the owner account.');
}

export function permit(db, actor, permission) {
  requireUser(actor);
  ensure(accessFor(db, actor).has(permission), 403, 'Your account does not have permission to do this.');
}
