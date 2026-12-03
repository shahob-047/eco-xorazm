export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function ensure(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}

export function text(input, label, max = 200, optional = false) {
  if (optional && (input == null || input === '')) return null;
  ensure(typeof input === 'string' && input.trim().length > 0, 400, label + ' is required.');
  const value = input.trim();
  ensure(value.length <= max, 400, label + ' must be ' + max + ' characters or fewer.');
  return value;
}

export function choice(value, options, label) {
  ensure(options.includes(value), 400, 'Choose a valid ' + label + '.');
  return value;
}

export function integer(value, label, min = 1, max = Number.MAX_SAFE_INTEGER) {
  ensure(Number.isSafeInteger(value) && value >= min && value <= max, 400, 'Enter a valid ' + label + '.');
  return value;
}

export function date(value, label) {
  const input = text(value, label, 10);
  const time = Date.parse(input + 'T00:00:00.000Z');
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(input) && !Number.isNaN(time) &&
    new Date(time).toISOString().slice(0, 10) === input, 400, 'Enter a valid ' + label + '.');
  return input;
}

export function link(input, label) {
  const value = text(input, label, 2048, true);
  if (!value) return null;
  let url;
  try { url = new URL(value); } catch {}
  ensure(url?.protocol === 'https:' && !url.username && !url.password, 400, label + ' must be an HTTPS URL.');
  return url.href;
}

export function bool(value, label) {
  ensure(typeof value === 'boolean', 400, 'Choose a valid ' + label + '.');
  return Number(value);
}

export async function readJson(req) {
  ensure(/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''), 415, 'Send a JSON request.');
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 65536) {
      const error = new HttpError(413, 'This request is too large.');
      req.resume();
      throw error;
    }
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
  ensure(value && typeof value === 'object' && !Array.isArray(value), 400, 'Enter valid form data.');
  return value;
}

export function limit(db, key, windows, now = Date.now()) {
  for (const [duration, max] of windows) {
    const bucket = Math.floor(now / duration) * duration;
    const row = db.one(`INSERT INTO rate_limits VALUES (?,?,1)
      ON CONFLICT(key,bucket) DO UPDATE SET count=count+1 RETURNING count`, key + ':' + duration, bucket);
    ensure(row.count <= max, 429, 'Too many requests. Please try again later.');
  }
}

export function pagination(url) {
  const raw = url.searchParams.get('page') || '1';
  const page = integer(Number(raw), 'page number', 1, 100000);
  return { page, size: 20, offset: (page - 1) * 20 };
}

export function audit(db, actor, action, entity, id, detail = null) {
  db.run('INSERT INTO audit_logs (actor_id,action,entity,entity_id,detail) VALUES (?,?,?,?,?)',
    actor.id, action, entity, Number(id), detail ? JSON.stringify(detail) : null);
}

export function notify(db, userId, message) {
  db.run('INSERT INTO notifications (user_id,message) VALUES (?,?)', userId, message);
}
