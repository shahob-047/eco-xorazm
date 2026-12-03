import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const sqlite = new DatabaseSync(path);
  sqlite.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  const db = {
    all: (sql, ...values) => sqlite.prepare(sql).all(...values),
    one: (sql, ...values) => sqlite.prepare(sql).get(...values),
    run: (sql, ...values) => sqlite.prepare(sql).run(...values),
    close: () => sqlite.close(),
    transaction(work) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const result = work();
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };

  sqlite.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY)');
  const directory = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(directory).filter(file => file.endsWith('.sql')).sort()) {
    db.transaction(() => {
      if (db.one('SELECT name FROM schema_migrations WHERE name=?', name)) return;
      sqlite.exec(readFileSync(new URL(name, directory), 'utf8'));
      db.run('INSERT INTO schema_migrations VALUES (?)', name);
    });
  }
  return db;
}
