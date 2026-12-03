import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const groups = {
  accounts: ['ranks', 'roles', 'permissions', 'users', 'profiles', 'university_profiles',
    'identities', 'role_permissions', 'user_roles', 'password_credentials', 'password_reset_codes',
    'sessions', 'oauth_attempts'],
  content: ['missions', 'events', 'mission_participants', 'mission_reports', 'mission_ratings'],
  activity: ['user_ratings', 'rank_requests', 'achievements', 'feedback', 'feedback_responses',
    'notifications', 'audit_logs', 'rate_limits'],
};
const tables = Object.values(groups).flat();
const optionalTables = new Set(['password_reset_codes']);
const migrations = new URL('../migrations/', import.meta.url);

function atomicWrite(path, contents) {
  const temporary = path + '.' + process.pid + '.tmp';
  writeFileSync(temporary, contents, { mode: 0o600 });
  renameSync(temporary, path);
}

function restoreJournal(directory) {
  const journal = join(directory, '.pending-json-transaction');
  if (!existsSync(journal)) return;
  const state = JSON.parse(readFileSync(journal, 'utf8'));
  if (!state || typeof state !== 'object' || Array.isArray(state) ||
    Object.keys(state).length !== Object.keys(groups).length ||
    Object.entries(groups).some(([name, names]) => !names.every(table =>
      optionalTables.has(table) && !Object.hasOwn(state[name] || {}, table) || Array.isArray(state[name]?.[table])))) {
    throw new Error('Invalid JSON database transaction journal.');
  }
  for (const [name, names] of Object.entries(groups)) {
    for (const table of names) if (!Object.hasOwn(state[name], table)) state[name][table] = [];
  }
  for (const [name, data] of Object.entries(state)) {
    atomicWrite(join(directory, name + '.json'), JSON.stringify(data, null, 2) + '\n');
  }
  unlinkSync(journal);
}

export function openDatabase(directory = './data', legacyPath = join(directory, 'club.sqlite')) {
  const memoryOnly = directory === ':memory:';
  const root = memoryOnly ? null : resolve(directory);
  if (root) {
    mkdirSync(root, { recursive: true });
    restoreJournal(root);
  }

  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=MEMORY;');
  const schema = sqlite.exec.bind(sqlite);
  schema('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY)');
  for (const name of readdirSync(migrations).filter(file => file.endsWith('.sql')).sort()) {
    const applied = sqlite.prepare('SELECT name FROM schema_migrations WHERE name=?').get(name);
    if (applied) continue;
    schema(readFileSync(new URL(name, migrations), 'utf8'));
    sqlite.prepare('INSERT INTO schema_migrations VALUES (?)').run(name);
  }

  const tablesPresent = root && Object.keys(groups).some(name => existsSync(join(root, name + '.json')));
  if (tablesPresent && Object.keys(groups).some(name => !existsSync(join(root, name + '.json')))) {
    throw new Error('The JSON database is incomplete. Restore the missing JSON files before starting the app.');
  }
  const legacy = root && !tablesPresent && existsSync(resolve(legacyPath)) ? new DatabaseSync(resolve(legacyPath), { readOnly: true }) : null;
  if (tablesPresent || legacy) {
    const available = new Set(sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
    for (const table of [...tables].reverse()) {
      if (available.has(table)) sqlite.exec('DELETE FROM "' + table + '"');
    }

    for (const [group, names] of Object.entries(groups)) {
      const path = root && join(root, group + '.json');
      let data;
      if (path && existsSync(path)) {
        data = JSON.parse(readFileSync(path, 'utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data) ||
          !names.every(table => optionalTables.has(table) && !Object.hasOwn(data, table) || Array.isArray(data[table]))) {
          throw new Error('Invalid JSON database file: ' + basename(path));
        }
        for (const table of names) if (!Object.hasOwn(data, table)) data[table] = [];
      }
      for (const table of names) {
        const rows = data
          ? data[table]
          : legacy && legacy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table)
            ? legacy.prepare('SELECT * FROM "' + table + '"').all()
            : [];
        if (!Array.isArray(rows)) throw new Error('Invalid table data in ' + group + '.json: ' + table);
        if (!rows.length) continue;
        const columns = sqlite.prepare('PRAGMA table_info("' + table + '")').all().map(column => column.name);
        for (const row of rows) {
          const entry = table === 'sessions' && !Object.hasOwn(row, 'auth_method')
            ? { ...row, auth_method: row.provider } : row;
          const fields = Object.keys(entry).filter(field => columns.includes(field));
          const statement = sqlite.prepare('INSERT INTO "' + table + '" (' + fields.map(field => '"' + field + '"').join(',') +
            ') VALUES (' + fields.map(() => '?').join(',') + ')');
          statement.run(...fields.map(field => entry[field]));
        }
      }
    }
    legacy?.close();
  }

  let transactionDepth = 0;
  const persist = () => {
    if (!root) return;
    const state = {};
    for (const [group, names] of Object.entries(groups)) {
      state[group] = Object.fromEntries(names.map(table =>
        [table, sqlite.prepare('SELECT * FROM "' + table + '"').all()]));
    }
    const journal = join(root, '.pending-json-transaction');
    atomicWrite(journal, JSON.stringify(state));
    for (const [group, data] of Object.entries(state)) {
      atomicWrite(join(root, group + '.json'), JSON.stringify(data, null, 2) + '\n');
    }
    unlinkSync(journal);
  };

  const persistIfWrite = sql => {
    if (!transactionDepth && /^\s*(?:INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql)) persist();
  };
  if (root) persist();
  return {
    all: (sql, ...values) => sqlite.prepare(sql).all(...values),
    one(sql, ...values) {
      const result = sqlite.prepare(sql).get(...values);
      persistIfWrite(sql);
      return result;
    },
    run(sql, ...values) {
      const result = sqlite.prepare(sql).run(...values);
      if (!transactionDepth) persist();
      return result;
    },
    close: () => sqlite.close(),
    transaction(work) {
      if (transactionDepth) return work();
      sqlite.exec('BEGIN IMMEDIATE');
      transactionDepth++;
      let result;
      try {
        result = work();
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      } finally {
        transactionDepth--;
      }
      persist();
      return result;
    },
  };
}
