/* Client-side SQL result simulation.
 * Builds an in-memory SQLite database from the connected schema and fills it with
 * synthetic demo rows. Your real database is never queried by this file.
 */
(function (global) {
  'use strict';

  const FIRST = ['Ava', 'Noah', 'Mia', 'Liam', 'Zoe', 'Ethan', 'Iris', 'Lucas', 'Nora', 'Leo', 'Maya', 'Owen'];
  const LAST = ['Chen', 'Patel', 'Rivera', 'Kim', 'Okafor', 'Singh', 'Brooks', 'Tanaka', 'Silva', 'Novak', 'Reyes', 'Ahmed'];
  const CITIES = ['Singapore', 'Tokyo', 'London', 'Austin', 'Berlin', 'Toronto', 'Sydney', 'Bengaluru'];
  const STATUSES = ['active', 'pending', 'completed', 'cancelled', 'archived'];
  const ROLES = ['admin', 'editor', 'viewer', 'member'];
  const CATEGORIES = ['hardware', 'software', 'subscription', 'services', 'other'];
  const LABELS = ['alpha', 'beta', 'gamma', 'delta', 'omega', 'north', 'south', 'core'];

  function hashString(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function quoteIdent(name) {
    return '"' + String(name).replace(/"/g, '""') + '"';
  }

  function sqliteType(t) {
    const s = String(t || '').toLowerCase();
    if (/int|serial|bigint|smallint/.test(s)) return 'INTEGER';
    if (/num|dec|float|double|real|money/.test(s)) return 'REAL';
    if (/bool/.test(s)) return 'INTEGER';
    if (/date|time|timestamp/.test(s)) return 'TEXT';
    return 'TEXT';
  }

  function demoValue(col, rowIndex, rand, parentValues) {
    const name = String(col.name || '').toLowerCase();
    const type = String(col.type || '').toLowerCase();
    if (parentValues && parentValues.length) {
      return parentValues[Math.floor(rand() * parentValues.length)];
    }
    if (col.nullable && rand() < 0.06 && !col.pk && !/_id$/.test(name)) return null;

    if (/bool|is_|has_|active|enabled|deleted|verified/.test(name) || /^bool/.test(type)) {
      return rand() < 0.65 ? 1 : 0;
    }
    if (col.pk || name === 'id' || /_id$/.test(name) || /int|serial|bigint/.test(type)) {
      return rowIndex + 1;
    }
    if (/email/.test(name)) {
      const f = FIRST[rowIndex % FIRST.length].toLowerCase();
      const l = LAST[(rowIndex * 3) % LAST.length].toLowerCase();
      return `${f}.${l}${rowIndex + 1}@example.com`;
    }
    if (/first_name|fname|given_name/.test(name)) return FIRST[rowIndex % FIRST.length];
    if (/last_name|lname|surname|family_name/.test(name)) return LAST[rowIndex % LAST.length];
    if (/(^|_)name$|title|label|product|company/.test(name)) {
      return `${LABELS[rowIndex % LABELS.length]} ${LAST[(rowIndex * 5) % LAST.length]}${rowIndex + 1}`;
    }
    if (/city|location|country/.test(name)) return CITIES[rowIndex % CITIES.length];
    if (/phone|mobile/.test(name)) return `+1-555-${String(100 + rowIndex * 7).slice(-3)}-${String(1000 + rowIndex * 37).slice(-4)}`;
    if (/status|state/.test(name)) return STATUSES[Math.floor(rand() * STATUSES.length)];
    if (/role|permission/.test(name)) return ROLES[Math.floor(rand() * ROLES.length)];
    if (/category|type|kind|tier/.test(name)) return CATEGORIES[Math.floor(rand() * CATEGORIES.length)];
    if (/uuid|guid|token|key/.test(name)) {
      const hex = () => Math.floor(rand() * 0xffff).toString(16).padStart(4, '0');
      return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
    }
    if (/url|website|link/.test(name)) return `https://example.com/${name}/${rowIndex + 1}`;
    if (/amount|price|total|salary|cost|balance|fee|revenue|value|qty|quantity|rating|score/.test(name)) {
      if (/qty|quantity|count|score|rating/.test(name)) return Math.floor(rand() * 90) + 1;
      return Math.round((rand() * 950 + 5) * 100) / 100;
    }
    if (/num|dec|float|double|real|money/.test(type)) return Math.round((rand() * 1000) * 100) / 100;
    if (/date|time|created|updated|deleted_at|timestamp/.test(name) || /date|time/.test(type)) {
      const daysAgo = Math.floor(rand() * 120);
      const d = new Date(Date.now() - daysAgo * 86400000);
      return d.toISOString().replace('T', ' ').slice(0, /time/.test(type) && !/date/.test(type) ? 19 : 10);
    }
    if (/description|note|comment|bio|message|address/.test(name)) {
      return `Sample ${name.replace(/_/g, ' ')} #${rowIndex + 1}`;
    }
    return `${String(col.name).replace(/_/g, ' ')} ${rowIndex + 1}`;
  }

  function normalizeSQL(sql, schemaNames) {
    let s = String(sql || '').trim();
    s = s.replace(/\/\*[\s\S]*?\*\//g, ' ');
    s = s.replace(/--[^\n]*/g, ' ');
    s = s.replace(/`([^`]+)`/g, '"$1"');
    s = s.replace(/\bILIKE\b/gi, 'LIKE');
    s = s.replace(/::[a-zA-Z_][\w]*(?:\(\s*\d+(?:\s*,\s*\d+)?\s*\))?/g, '');
    s = s.replace(/\bNOW\(\)/gi, 'CURRENT_TIMESTAMP');
    s = s.replace(/\bCURDATE\(\)/gi, "date('now')");
    s = s.replace(/\bIFNULL\(/gi, 'COALESCE(');
    s = s.replace(/\bRETURNING\b[\s\S]*$/i, '');
    // strip known schema qualifiers (public.users -> "users")
    for (const prefix of schemaNames) {
      if (prefix === 'public') continue;
      const re = new RegExp('(^|[\\s(.,])' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.', 'gi');
      s = s.replace(re, '$1');
    }
    s = s.replace(/(^|[\s(.,])public\./gi, '$1');
    s = s.replace(/;\s*$/, '');
    return s.trim();
  }

  function targetTable(sql, tables) {
    const m = String(sql || '').match(/\b(?:INSERT\s+INTO|REPLACE\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE\s+TABLE)\s+["`]?([\w.]+)["`]?/i);
    if (!m) return null;
    const raw = m[1].replace(/"/g, '');
    const base = raw.split('.').pop();
    return tables.find(t => t.name === raw || t.name === base) || null;
  }

  function fallbackColumns(sql, tables) {
    const s = String(sql || '').trim();
    const t = targetTable(s, tables);
    if (t) return { columns: t.columns.map(c => c.name), table: t.name };
    const sel = s.match(/^\s*SELECT\s+([\s\S]+?)\s+FROM\b/i);
    if (!sel) return { columns: [], table: null };
    const list = sel[1];
    if (/^\s*\*\s*$/.test(list)) {
      const from = s.match(/\bFROM\s+["`]?([\w.]+)["`]?/i);
      const base = from ? from[1].split('.').pop() : null;
      const tbl = tables.find(x => x.name === base) || tables[0];
      return { columns: tbl ? tbl.columns.map(c => c.name) : [], table: tbl ? tbl.name : null };
    }
    const parts = list.split(',').map(p => {
      const item = p.trim();
      const alias = item.match(/\bAS\s+["`]?([\w ]+)["`]?\s*$/i);
      if (alias) return alias[1].trim();
      const last = item.match(/["`]?([\w]+)["`]?\s*$/);
      return last ? last[1] : item;
    });
    return { columns: parts, table: null };
  }

  class SimulationEngine {
    constructor() {
      this.SQL = null;
      this.schema = [];
      this.seed = 0;
      this.tables = [];
      this.db = null;
      this.ready = false;
    }

    async init() {
      if (this.ready) return;
      this.SQL = await global.initSqlJs({
        locateFile: file => '/vendor/' + file
      });
      this.ready = true;
    }

    setSchema(schema) {
      this.schema = schema || [];
      this.seed = hashString(JSON.stringify(this.schema.map(t => [t.name, t.columns.map(c => c.name + c.type)])));
      this.rebuild();
    }

    regenerate() {
      this.seed = (this.seed + 7919) >>> 0;
      this.rebuild();
    }

    rebuild() {
      if (!this.ready) return;
      if (this.db) this.db.close();
      this.db = new this.SQL.Database();
      const rand = mulberry32(this.seed);
      const tableByName = new Map(this.schema.map(t => [t.name, t]));
      const generated = new Map();
      const fkMap = new Map();

      // Generate synthetic rows for each table and record parent column values for FKs.
      for (const t of this.schema) {
        const colDefs = t.columns.map(c => `${quoteIdent(c.name)} ${sqliteType(c.type)}${c.pk ? ' PRIMARY KEY' : ''}`).join(', ');
        this.db.run(`CREATE TABLE ${quoteIdent(t.name)} (${colDefs})`);
        const n = 12;
        const rows = [];
        for (let i = 0; i < n; i++) {
          rows.push(t.columns.map(c => demoValue(c, i, rand, null)));
        }
        generated.set(t.name, rows);
      }

      // Resolve foreign keys after every table has demo rows (order-independent).
      for (const t of this.schema) {
        for (const fk of (t.fks || [])) {
          const refParts = String(fk.ref || '').split('.');
          const refCol = refParts.pop();
          const refTable = refParts.pop();
          const rt = tableByName.get(refTable) || this.schema.find(x => x.name === refTable);
          if (!rt) continue;
          const rIdx = rt.columns.findIndex(c => c.name === refCol);
          if (rIdx < 0 || !generated.has(rt.name)) continue;
          fkMap.set(`${t.name}.${fk.column}`, generated.get(rt.name).map(r => r[rIdx]));
        }
      }

      // Second pass: make foreign key columns point at generated parent keys.
      for (const t of this.schema) {
        const rows = generated.get(t.name);
        t.columns.forEach((c, idx) => {
          const parents = fkMap.get(`${t.name}.${c.name}`);
          if (!parents) return;
          const rand2 = mulberry32(this.seed + hashString(t.name + c.name));
          rows.forEach((r, i) => { r[idx] = parents[Math.floor(rand2() * parents.length)]; });
        });
        const cols = t.columns.map(c => quoteIdent(c.name)).join(', ');
        const placeholders = t.columns.map(() => '?').join(', ');
        const stmt = this.db.prepare(`INSERT INTO ${quoteIdent(t.name)} (${cols}) VALUES (${placeholders})`);
        for (const r of rows) stmt.run(r);
        stmt.free();
      }
    }

    simulate(sql) {
      if (!this.ready) return { ok: false, reason: 'Simulator is still loading…' };
      const s = String(sql || '').trim();
      if (!s) return { ok: false, reason: 'No SQL to simulate.' };
      const schemaNames = [...new Set(this.schema.map(t => t.name.split('.')[0]))];
      const sqliteSQL = normalizeSQL(s, schemaNames);
      const isWrite = /^(INSERT|UPDATE|DELETE|REPLACE|TRUNCATE|CREATE|ALTER|DROP)\b/i.test(sqliteSQL);
      const t = targetTable(sqliteSQL, this.schema);

      // Always rebuild so every preview starts from the same deterministic demo dataset.
      this.rebuild();
      try {
        if (isWrite) {
          const query = t ? `SELECT * FROM ${quoteIdent(t.name)} LIMIT 25` : null;
          const before = query ? this.db.exec(query)[0] || null : null;
          this.db.run(sqliteSQL);
          const affected = this.db.getRowsModified();
          const after = query ? this.db.exec(query)[0] || null : null;
          return {
            ok: true, kind: 'write', affected, table: t ? t.name : null,
            columns: after ? after.columns : (before ? before.columns : []),
            rows: after ? after.values : [],
            before: before ? { columns: before.columns, rows: before.values } : null,
            approx: false
          };
        }
        const res = this.db.exec(sqliteSQL);
        const set = res.find(r => r.values && r.values.length) || res[0];
        const columns = set ? set.columns : fallbackColumns(sqliteSQL, this.schema).columns;
        const rows = set ? set.values : [];
        return { ok: true, kind: 'read', columns, rows, totalRows: rows.length, approx: false };
      } catch (err) {
        // Dialect-specific SQL that SQLite cannot run: still show a plausible column layout.
        const fb = fallbackColumns(sqliteSQL, this.schema);
        const demoRows = [];
        const rand = mulberry32(this.seed);
        const colMeta = this.schema.flatMap(x => x.columns);
        for (let i = 0; i < 4; i++) {
          demoRows.push(fb.columns.map(name => demoValue(colMeta.find(c => c.name === name) || { name, type: 'text', nullable: true }, i, rand, null)));
        }
        return {
          ok: false, kind: isWrite ? 'write' : 'read',
          reason: String(err.message || err),
          columns: fb.columns, rows: demoRows, table: t ? t.name : fb.table, approx: true
        };
      }
    }

    summary() {
      return this.schema.map(t => ({ name: t.name, demoRows: 12 }));
    }
  }

  global.SimulationEngine = SimulationEngine;
})(window);
