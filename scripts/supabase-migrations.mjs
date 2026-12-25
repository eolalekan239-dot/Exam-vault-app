#!/usr/bin/env node
/**
 * Which files in supabase/migrations a database already has. It works this out from the objects
 * each file creates (tables, views, functions, added columns, indexes, policies, triggers and
 * named constraints) and from the Supabase CLI's migration history.
 *
 * Files run in the SQL Editor or through the Management API leave no history, so `supabase db
 * push` would run them again, and some files can't run twice: a later file widens a view that an
 * earlier one creates. The Supabase deploy workflow records those as applied (`supabase migration
 * repair`) and pushes only the files still to run.
 *
 * Usage:
 *   node scripts/supabase-migrations.mjs status   [--psql <url>]   what's applied, what's still to run
 *   node scripts/supabase-migrations.mjs verify   [--psql <url>]   checks every file is applied and recorded
 *   node scripts/supabase-migrations.mjs payments [--psql <url>]   only the payment-table checks
 *   node scripts/supabase-migrations.mjs sql                       prints the read-only check query
 *
 * Without --psql it asks the Supabase Management API, read-only, using SUPABASE_ACCESS_TOKEN and
 * SUPABASE_PROJECT_REF (SUPABASE_API_URL points it elsewhere, for tests). With GITHUB_OUTPUT set,
 * `status` writes repair=, pending= and payments_ok= for the workflow, and `payments` writes
 * payments_ok=. With GITHUB_STEP_SUMMARY set, the commands also write their tables to the run's
 * summary page.
 *
 * Exit codes. `status` exits 2, before anything changes, in two cases: a file still to run is
 * older than one the database already has, since running it would put older definitions back,
 * or the history names a file that isn't in supabase/migrations. `verify` exits 1 unless every
 * file's objects exist and every file is in the history. `payments` exits 1 when a rule on the older
 * payment tables would refuse what the payment functions write. It also lists, without failing,
 * the older policies on those tables with what each allows, and any view or owner's-rights
 * function that would let students read other people's payments, passes or codes.
 */
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pgArray } from './pg-array.mjs';

const root = new URL('..', import.meta.url).pathname;
const migrationsDir = join(root, 'supabase', 'migrations');

// ---------------------------------------------------------------------------------------------
// Reading the SQL

/** Splits SQL into statements, skipping comments and keeping quoted and $$-quoted text whole. */
export function statements(sql) {
  const out = [];
  let buf = '';
  let i = 0;
  const push = () => {
    const text = buf.trim();
    if (text) out.push(text);
    buf = '';
  };
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
      buf += ' ';
      continue;
    }
    if (c === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') (depth += 1), (i += 2);
        else if (sql[i] === '*' && sql[i + 1] === '/') (depth -= 1), (i += 2);
        else i += 1;
      }
      buf += ' ';
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      buf += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '$' && !/[A-Za-z0-9_]/.test(sql[i - 1] ?? '')) {
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 64));
      if (tag) {
        const close = sql.indexOf(tag[0], i + tag[0].length);
        const end = close === -1 ? sql.length : close + tag[0].length;
        buf += sql.slice(i, end);
        i = end;
        continue;
      }
    }
    if (c === ';') {
      push();
      i += 1;
      continue;
    }
    buf += c;
    i += 1;
  }
  push();
  return out;
}

const IDENT = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)`;
// One name, or schema.name: (first)(second?)
const QNAME = String.raw`(${IDENT})(?:\s*\.\s*(${IDENT}))?`;

const ident = (s) => (s.startsWith('"') ? s.slice(1, -1).replace(/""/g, '"') : s.toLowerCase());
const qname = (a, b) => (b ? { schema: ident(a), name: ident(b) } : { schema: 'public', name: ident(a) });

const RX = {
  table: new RegExp(String.raw`^create\s+(?:(?:global|local)\s+)?(?:(?:temp|temporary|unlogged)\s+)?table\s+(?:if\s+not\s+exists\s+)?${QNAME}`, 'i'),
  view: new RegExp(String.raw`^create\s+(?:or\s+replace\s+)?(?:(?:temp|temporary)\s+)?(?:recursive\s+)?(?:materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?${QNAME}`, 'i'),
  func: new RegExp(String.raw`^create\s+(?:or\s+replace\s+)?(?:function|procedure)\s+${QNAME}\s*\(`, 'i'),
  index: new RegExp(String.raw`^create\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?(${IDENT})\s+on\s+(?:only\s+)?${QNAME}`, 'i'),
  policy: new RegExp(String.raw`^create\s+policy\s+(${IDENT})\s+on\s+${QNAME}`, 'i'),
  trigger: new RegExp(String.raw`^create\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\s+(${IDENT})\s[\s\S]*?\son\s+${QNAME}`, 'i'),
  alter: new RegExp(String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${QNAME}\s+([\s\S]*)$`, 'i'),
  dropPolicy: new RegExp(String.raw`^drop\s+policy\s+(?:if\s+exists\s+)?(${IDENT})\s+on\s+${QNAME}`, 'i'),
  dropTrigger: new RegExp(String.raw`^drop\s+trigger\s+(?:if\s+exists\s+)?(${IDENT})\s+on\s+${QNAME}`, 'i'),
  dropList: /^drop\s+(table|view|materialized\s+view|function|procedure|index)\s+(?:concurrently\s+)?(?:if\s+exists\s+)?([\s\S]+?)(?:\s+(?:cascade|restrict))?$/i,
};

/** What one statement creates or drops, as [action, object] pairs. */
export function actions(sql) {
  const out = [];
  let m;
  if ((m = RX.table.exec(sql)) || (m = RX.view.exec(sql))) out.push(['create', { kind: 'relation', ...qname(m[1], m[2]) }]);
  else if ((m = RX.func.exec(sql))) out.push(['create', { kind: 'function', ...qname(m[1], m[2]) }]);
  else if ((m = RX.index.exec(sql))) {
    const on = qname(m[2], m[3]);
    out.push(['create', { kind: 'index', schema: on.schema, name: ident(m[1]), on: on.name }]);
  } else if ((m = RX.policy.exec(sql))) {
    const on = qname(m[2], m[3]);
    out.push(['create', { kind: 'policy', schema: on.schema, table: on.name, name: ident(m[1]) }]);
  } else if ((m = RX.trigger.exec(sql))) {
    const on = qname(m[2], m[3]);
    out.push(['create', { kind: 'trigger', schema: on.schema, table: on.name, name: ident(m[1]) }]);
  } else if ((m = RX.dropPolicy.exec(sql))) {
    const on = qname(m[2], m[3]);
    out.push(['drop', { kind: 'policy', schema: on.schema, table: on.name, name: ident(m[1]) }]);
  } else if ((m = RX.dropTrigger.exec(sql))) {
    const on = qname(m[2], m[3]);
    out.push(['drop', { kind: 'trigger', schema: on.schema, table: on.name, name: ident(m[1]) }]);
  } else if ((m = RX.dropList.exec(sql))) {
    const what = m[1].toLowerCase();
    const kind = what === 'function' || what === 'procedure' ? 'function' : what === 'index' ? 'index' : 'relation';
    // Names are comma separated; function names may carry an argument list.
    for (const part of m[2].replace(/\([^)]*\)/g, '').split(',')) {
      const name = new RegExp(String.raw`^\s*${QNAME}\s*$`).exec(part);
      if (name) out.push(['drop', { kind, ...qname(name[1], name[2]) }]);
    }
  } else if ((m = RX.alter.exec(sql))) {
    const on = qname(m[1], m[2]);
    const rest = m[3];
    const on1 = { schema: on.schema, table: on.name };
    for (const a of rest.matchAll(new RegExp(String.raw`\badd\s+column\s+(?:if\s+not\s+exists\s+)?(${IDENT})`, 'gi'))) {
      out.push(['create', { kind: 'column', ...on1, name: ident(a[1]) }]);
    }
    for (const a of rest.matchAll(new RegExp(String.raw`\badd\s+constraint\s+(${IDENT})`, 'gi'))) {
      out.push(['create', { kind: 'constraint', ...on1, name: ident(a[1]) }]);
    }
    for (const a of rest.matchAll(new RegExp(String.raw`\bdrop\s+column\s+(?:if\s+exists\s+)?(${IDENT})`, 'gi'))) {
      out.push(['drop', { kind: 'column', ...on1, name: ident(a[1]) }]);
    }
    for (const a of rest.matchAll(new RegExp(String.raw`\bdrop\s+constraint\s+(?:if\s+exists\s+)?(${IDENT})`, 'gi'))) {
      out.push(['drop', { kind: 'constraint', ...on1, name: ident(a[1]) }]);
    }
    for (const a of rest.matchAll(new RegExp(String.raw`\brename\s+column\s+(${IDENT})\s+to\s+(${IDENT})`, 'gi'))) {
      out.push(['drop', { kind: 'column', ...on1, name: ident(a[1]) }]);
      out.push(['create', { kind: 'column', ...on1, name: ident(a[2]) }]);
    }
    const renamed = new RegExp(String.raw`^rename\s+to\s+(${IDENT})\s*$`, 'i').exec(rest.trim());
    if (renamed) {
      out.push(['drop', { kind: 'relation', ...on }]);
      out.push(['create', { kind: 'relation', schema: on.schema, name: ident(renamed[1]) }]);
    }
  }
  return out;
}

const keyOf = (o) => [o.kind, o.schema, o.table ?? '', o.name].join('|');

/** The migration files in order, each with the objects it creates that should still exist. */
export function plan(files) {
  const state = new Map();
  const created = new Map();
  for (const file of files) {
    const mine = new Set();
    for (const sql of statements(file.sql)) {
      for (const [action, obj] of actions(sql)) {
        const key = keyOf(obj);
        if (action === 'create') {
          state.set(key, { exists: true, obj });
          mine.add(key);
          continue;
        }
        state.set(key, { exists: false, obj });
        if (obj.kind === 'relation') {
          // Dropping a table takes its columns, indexes, policies, triggers and constraints too.
          for (const entry of state.values()) {
            const of = entry.obj.table ?? entry.obj.on;
            if (entry.obj.schema === obj.schema && of === obj.name) entry.exists = false;
          }
        }
      }
    }
    created.set(file.version, mine);
  }
  return files.map((file) => ({
    ...file,
    expect: [...created.get(file.version)].filter((k) => state.get(k).exists).map((k) => state.get(k).obj),
  }));
}

export function loadFiles(dir = migrationsDir) {
  return readdirSync(dir)
    .filter((name) => /^\d{14}_.+\.sql$/.test(name))
    .sort()
    .map((name) => ({
      version: name.slice(0, 14),
      name: name.slice(15, -4),
      file: name,
      sql: readFileSync(join(dir, name), 'utf8'),
    }));
}

// ---------------------------------------------------------------------------------------------
// Asking the database (read-only)

const lit = (v) => (v === null || v === undefined ? 'null::text' : `'${String(v).replace(/'/g, "''")}'`);

const PRESENT = {
  relation: `exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = e.sch and c.relname = e.obj and c.relkind in ('r', 'p', 'v', 'm', 'f'))`,
  function: `exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname = e.sch and p.proname = e.obj)`,
  column: `exists (select 1 from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid = a.attrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = e.sch and c.relname = e.tbl and a.attname = e.obj and a.attnum > 0 and not a.attisdropped)`,
  index: `exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = e.sch and c.relname = e.obj and c.relkind in ('i', 'I'))`,
  policy: `exists (select 1 from pg_catalog.pg_policy p join pg_catalog.pg_class c on c.oid = p.polrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = e.sch and c.relname = e.tbl and p.polname = e.obj)`,
  trigger: `exists (select 1 from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = e.sch and c.relname = e.tbl and t.tgname = e.obj and not t.tgisinternal)`,
  constraint: `exists (select 1 from pg_catalog.pg_constraint k join pg_catalog.pg_class c on c.oid = k.conrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = e.sch and c.relname = e.tbl and k.conname = e.obj)`,
};

export function checkSql(planned) {
  const rows = planned.flatMap((f) =>
    f.expect.map((o) => `(${lit(f.version)}, ${lit(o.kind)}, ${lit(o.schema)}, ${lit(o.table)}, ${lit(o.name)})`),
  );
  if (rows.length === 0) return 'select null::text as version where false';
  const cases = Object.entries(PRESENT).map(([kind, test]) => `    when '${kind}' then ${test}`).join('\n');
  return `with e(version, kind, sch, tbl, obj) as (values\n  ${rows.join(',\n  ')}\n)\nselect e.version, e.kind, e.sch, e.tbl, e.obj,\n  case e.kind\n${cases}\n  end as present\nfrom e`;
}

const HISTORY_EXISTS = `select to_regclass('supabase_migrations.schema_migrations') is not null as present`;
const HISTORY = `select version from supabase_migrations.schema_migrations order by version`;

// The payment tables your project had before 20261216120000_applicant_workspace.sql. The
// migration keeps them and adds columns; these checks catch older rules that would refuse
// what the payment functions write, and anything that would show a student other people's rows.
const PAY_TABLES = ['payment_transactions', 'access_codes', 'user_entitlements'];
// What the payment functions write: paystack-init (pending, init_failed, and Paystack's own
// failed, abandoned or reversed), sv_fulfill_payment (success, amount_mismatch,
// paid_unknown_product, and new codes as unused) and redeem_access_code (redeemed).
const PAY_STATUSES = {
  payment_transactions: ['pending', 'init_failed', 'failed', 'abandoned', 'reversed', 'success', 'amount_mismatch', 'paid_unknown_product'],
  access_codes: ['unused', 'redeemed'],
};
// The owner-only (restrictive) policy each table gets from 20261224120000_payment_status_and_isolation.sql.
const PAY_OWNER_ONLY = {
  payment_transactions: 'sv: only your own payments',
  user_entitlements: 'sv: only your own passes',
  access_codes: 'sv: only codes you bought or redeemed',
};
const STUDENT_ROLES = ['public', 'anon', 'authenticated'];
const PAY_UUIDS = {
  user_entitlements: ['user_id'],
  payment_transactions: ['user_id'],
  access_codes: ['created_by_user_id', 'redeemed_by_user_id'],
};
const PAY_IN = PAY_TABLES.map(lit).join(', ');
const PAY_COLUMNS = `select c.relname as tbl, a.attname as col, pg_catalog.format_type(a.atttypid, a.atttypmod) as type,
    (select array_agg(x.enumlabel::text order by x.enumsortorder) from pg_catalog.pg_enum x where x.enumtypid = a.atttypid) as labels
  from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid = a.attrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in (${PAY_IN}) and a.attnum > 0 and not a.attisdropped`;
const PAY_CHECKS = `select c.relname as tbl, k.conname as name, pg_catalog.pg_get_constraintdef(k.oid) as def
  from pg_catalog.pg_constraint k join pg_catalog.pg_class c on c.oid = k.conrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in (${PAY_IN}) and k.contype = 'c'`;
// The role names as text, so roles is a text[]: the Management API sends a name[] as text
// ("{authenticated}"), not a list. payments() reads it through pgArray() either way.
const PAY_POLICIES = `select c.relname as tbl, p.polname as name, p.polpermissive as permissive,
    case p.polcmd when 'r' then 'select' when 'a' then 'insert' when 'w' then 'update' when 'd' then 'delete' else 'all' end as cmd,
    array(select case when r.id = 0 then 'public' else coalesce(ro.rolname::text, r.id::text) end
      from unnest(p.polroles) as r(id) left join pg_catalog.pg_roles ro on ro.oid = r.id order by 1) as roles,
    pg_catalog.pg_get_expr(p.polqual, p.polrelid) as using_expr,
    pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) as check_expr
  from pg_catalog.pg_policy p join pg_catalog.pg_class c on c.oid = p.polrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in (${PAY_IN})`;
// Views (also through other views) and materialized views over the payment tables that students
// can read. A view runs with its owner's rights unless security_invoker is on, and that skips the
// tables' policies; a materialized view has none.
const PAY_VIEWS = `with recursive reads (id) as (
    select c.oid from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname in (${PAY_IN})
    union
    select rw.ev_class from reads
      join pg_catalog.pg_depend d on d.refobjid = reads.id and d.refclassid = 'pg_catalog.pg_class'::regclass
        and d.classid = 'pg_catalog.pg_rewrite'::regclass
      join pg_catalog.pg_rewrite rw on rw.oid = d.objid
      where rw.ev_class <> reads.id)
  select n.nspname as sch, c.relname as name, c.relkind::text as kind, coalesce(c.reloptions, '{}') as options
  from reads join pg_catalog.pg_class c on c.oid = reads.id join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('v', 'm') and exists (select 1 from pg_catalog.pg_roles r
    where r.rolname in ('anon', 'authenticated') and pg_catalog.has_any_column_privilege(r.oid, c.oid, 'select'))`;
// Functions that run with their owner's rights (which skips the policies), mention a payment
// table, and that students can call.
const PAY_DEFINERS = `select n.nspname as sch, p.proname as name,
    pg_catalog.format('%I.%I(%s)', n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid)) as sig
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where p.prosecdef and p.prokind = 'f' and n.nspname not in ('pg_catalog', 'information_schema')
    and p.prorettype <> 'pg_catalog.trigger'::regtype
    and p.prosrc ~* '\\m(${PAY_TABLES.join('|')})\\M'
    and not exists (select 1 from pg_catalog.pg_depend d where d.classid = 'pg_catalog.pg_proc'::regclass
      and d.objid = p.oid and d.deptype = 'e')
    and exists (select 1 from pg_catalog.pg_roles r where r.rolname in ('anon', 'authenticated')
      and pg_catalog.has_function_privilege(r.oid, p.oid, 'execute')
      and pg_catalog.has_schema_privilege(r.oid, n.oid, 'usage'))`;

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function query(sql) {
  const psqlUrl = argValue('--psql');
  if (psqlUrl) {
    const wrapped = `select coalesce(json_agg(q), '[]'::json) from (${sql}) q`;
    const r = spawnSync('psql', [psqlUrl, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', wrapped], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (r.status !== 0) throw new Error(`psql failed: ${(r.stderr || r.error?.message || '').trim()}`);
    return JSON.parse(r.stdout);
  }
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const ref = process.env.SUPABASE_PROJECT_REF;
  if (!token || !ref) throw new Error('Set SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF, or pass --psql <url>.');
  const api = (process.env.SUPABASE_API_URL || 'https://api.supabase.com').replace(/\/+$/, '');
  const ask = (readOnly) =>
    fetch(`${api}/v1/projects/${encodeURIComponent(ref)}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: sql, read_only: readOnly }),
      signal: AbortSignal.timeout(60_000),
    });
  let res = await ask(true);
  let text = await res.text();
  // Every query here is a plain select. If the read-only role isn't allowed to read a table,
  // ask once more as the project's own role rather than give up.
  if (!res.ok && /permission denied/i.test(text)) {
    res = await ask(false);
    text = await res.text();
  }
  if (!res.ok) throw new Error(`Management API answered ${res.status}: ${text.slice(0, 400)}`);
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error(`Management API answered with something other than rows: ${text.slice(0, 200)}`);
  return rows;
}

// ---------------------------------------------------------------------------------------------
// Reports

function describe(o) {
  const where = o.table ? `${o.schema}.${o.table}` : o.schema;
  return o.kind === 'relation' || o.kind === 'function' || o.kind === 'index'
    ? `${o.kind} ${o.schema}.${o.name}`
    : `${o.kind} ${o.name} on ${where}`;
}

async function inspect() {
  const planned = plan(loadFiles());
  const rows = await query(checkSql(planned));
  const present = new Set(rows.filter((r) => r.present === true || r.present === 't').map((r) => keyOf({
    kind: r.kind,
    schema: r.sch,
    table: r.tbl ?? undefined,
    name: r.obj,
  })));
  const [{ present: hasHistory }] = await query(HISTORY_EXISTS);
  const history = hasHistory === true || hasHistory === 't' ? (await query(HISTORY)).map((r) => String(r.version)) : [];
  const files = planned.map((f) => {
    const missing = f.expect.filter((o) => !present.has(keyOf(o)));
    const recorded = history.includes(f.version);
    const complete = f.expect.length > 0 && missing.length === 0;
    return { ...f, missing, recorded, complete, applied: complete || recorded };
  });
  const local = new Set(files.map((f) => f.version));
  return { files, history, unknown: history.filter((v) => !local.has(v)) };
}

function table(files) {
  const lines = ['| File | Objects found | In history | Result |', '| --- | --- | --- | --- |'];
  for (const f of files) {
    const found = `${f.expect.length - f.missing.length}/${f.expect.length}`;
    let result;
    if (f.recorded && f.complete) result = 'applied';
    else if (f.recorded) result = `in history, but ${f.missing.length} object(s) missing`;
    else if (f.complete) result = 'applied outside the CLI: record it in the history';
    else if (f.expect.length === 0) result = 'no objects to check: will run';
    else result = 'still to run';
    lines.push(`| \`${f.file}\` | ${found} | ${f.recorded ? 'yes' : 'no'} | ${result} |`);
  }
  return lines.join('\n');
}

function missingList(files, limit = 12) {
  const out = [];
  for (const f of files.filter((x) => x.missing.length > 0)) {
    const shown = f.missing.slice(0, limit).map(describe);
    const more = f.missing.length > limit ? `, and ${f.missing.length - limit} more` : '';
    out.push(`- \`${f.file}\` is missing ${f.missing.length}: ${shown.join('; ')}${more}`);
  }
  return out.join('\n');
}

const yes = (v) => v === true || v === 't';

/** A policy as one line: what it allows, for whom, and when. */
function describePolicy(p) {
  const parts = [`${yes(p.permissive) ? 'permissive' : 'restrictive'}, ${p.cmd} for ${p.roles.join(', ') || 'nobody'}`];
  if (p.using_expr) parts.push(`using ${p.using_expr}`);
  if (p.check_expr) parts.push(`with check ${p.check_expr}`);
  return parts.join(', ');
}

/**
 * Checks the payment tables. With `files` (from inspect()), each finding also says which file
 * still to run deals with it.
 */
async function payments(files = null) {
  const warnings = [];
  // Arrays (enum labels, policy roles, view options) as lists: the Management API can send an
  // array as Postgres text such as "{authenticated}", and psql's json_agg sends a list.
  const columns = (await query(PAY_COLUMNS)).map((c) => ({ ...c, labels: c.labels == null ? null : pgArray(c.labels) }));
  if (columns.length === 0) return { warnings, notes: [] };
  const checks = await query(PAY_CHECKS);
  const policies = (await query(PAY_POLICIES)).map((p) => ({ ...p, roles: pgArray(p.roles) }));
  const created = loadFiles()
    .flatMap((f) => statements(f.sql).flatMap(actions))
    .filter(([action]) => action === 'create')
    .map(([, o]) => o);
  const ours = new Set(created.filter((o) => o.kind === 'policy').map((o) => `${o.table}|${o.name}`));
  const ourFunctions = new Set(created.filter((o) => o.kind === 'function').map((o) => `${o.schema}.${o.name}`));
  /** The file still to run that creates this object, if any. */
  const pendingFile = (obj) => files?.find((f) => !f.applied && f.expect.some((o) => keyOf(o) === keyOf(obj)))?.file;
  const ownerOnlyFile = (tbl) => pendingFile({ kind: 'policy', schema: 'public', table: tbl, name: PAY_OWNER_ONLY[tbl] });
  const notes = [];

  for (const [tbl, needed] of Object.entries(PAY_STATUSES)) {
    const status = columns.find((c) => c.tbl === tbl && c.col === 'status');
    if (!status) continue;
    if (Array.isArray(status.labels)) {
      const lacking = needed.filter((v) => !status.labels.includes(v));
      if (lacking.length) warnings.push(`${tbl}.status is the type ${status.type}, which has no ${lacking.join(', ')}; the payment functions write those.`);
    }
    for (const check of checks.filter((k) => k.tbl === tbl && /\bstatus\b/.test(k.def))) {
      // Only a rule that lists the statuses it allows can be read this way; any other kind is
      // named for a person to check.
      if (!/\bstatus\s*(=\s*ANY\b|=\s*'|IN\s*\()/i.test(check.def)) {
        notes.push(`${tbl} has the check ${check.name} (${check.def}): make sure it allows ${needed.join(', ')}, which the payment functions write.`);
        continue;
      }
      const lacking = needed.filter((v) => !check.def.includes(`'${v}'`));
      if (!lacking.length) continue;
      const fix = pendingFile({ kind: 'constraint', schema: 'public', table: tbl, name: check.name });
      warnings.push(
        `${tbl} has the check ${check.name} (${check.def}), which refuses ${lacking.join(', ')}; the payment functions write those.${fix ? ` \`${fix}\`, still to run, replaces it.` : ''}`,
      );
    }
  }
  for (const [tbl, cols] of Object.entries(PAY_UUIDS)) {
    for (const col of cols) {
      const c = columns.find((x) => x.tbl === tbl && x.col === col);
      if (c && c.type !== 'uuid') warnings.push(`${tbl}.${col} is ${c.type}, not uuid; the migration compares it with the signed-in student's id.`);
    }
  }

  for (const p of policies.filter((x) => !ours.has(`${x.tbl}|${x.name}`))) {
    const ownerOnly = PAY_OWNER_ONLY[p.tbl];
    const lets = yes(p.permissive) && p.roles.some((r) => STUDENT_ROLES.includes(r));
    const fix = ownerOnlyFile(p.tbl);
    let tail;
    if (policies.some((x) => x.tbl === p.tbl && x.name === ownerOnly)) tail = `the owner-only policy "${ownerOnly}" still limits it to each student's own rows.`;
    else if (fix) tail = lets ? `\`${fix}\`, still to run, removes it and adds an owner-only policy.` : `\`${fix}\`, still to run, adds an owner-only policy that limits it to each student's own rows.`;
    else tail = "it applies alongside the app's own policies, so check it doesn't let students read other people's rows.";
    notes.push(`${p.tbl} has the policy "${p.name}" from before (${describePolicy(p)}); ${tail}`);
  }
  const isolation = ownerOnlyFile('payment_transactions');
  const fixed = isolation ? ` \`${isolation}\`, still to run, fixes this.` : '';
  // These two only add notes: if either can't run, say so rather than stop the deploy.
  const unchecked = (what) => (error) => {
    notes.push(`Couldn't check ${what}: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`);
    return [];
  };
  for (const v of await query(PAY_VIEWS).catch(unchecked('the views over the payment tables'))) {
    const invoker = pgArray(v.options).some((o) => /^security_invoker=(true|on|yes|1)$/i.test(o ?? ''));
    if (v.kind === 'v' && invoker) continue;
    notes.push(
      v.kind === 'm'
        ? `⚠️ The materialized view ${v.sch}.${v.name} copies rows from the payment tables and students can read it; it has no policies, so they see everyone's rows.${fixed}`
        : `⚠️ The view ${v.sch}.${v.name} reads the payment tables with its owner's rights and students can read it, so it skips the policies.${fixed}`,
    );
  }
  const definers = await query(PAY_DEFINERS).catch(unchecked('the functions that read the payment tables'));
  for (const fn of definers.filter((f) => !ourFunctions.has(`${f.sch}.${f.name}`))) {
    notes.push(
      `The function ${fn.sig} runs with its owner's rights, reads a payment table and students can call it: check it only returns or changes the caller's own rows, or take that right away (\`revoke execute on function ${fn.sig} from public, anon, authenticated\`).`,
    );
  }
  return { warnings, notes };
}

async function paymentReport(files = null) {
  const pay = await payments(files);
  const lines = [...pay.warnings.map((w) => `- ⚠️ ${w}`), ...pay.notes.map((n) => `- ${n}`)];
  if (lines.length) summary(`### Payment tables from before\n\n${lines.join('\n')}`);
  output('payments_ok', pay.warnings.length === 0 ? 'true' : 'false');
  return pay.warnings.length === 0;
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

function summary(markdown) {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n\n`);
}

async function status() {
  const { files, history, unknown } = await inspect();
  const repair = files.filter((f) => f.complete && !f.recorded).map((f) => f.version);
  const pending = files.filter((f) => !f.applied).map((f) => f.version);
  const newestApplied = files.filter((f) => f.applied).map((f) => f.version).sort().pop() ?? '';
  const outOfOrder = pending.filter((v) => v < newestApplied);

  summary(`### Migrations: what the database has\n\n${table(files)}`);
  if (history.length === 0) summary('The database has no CLI migration history yet: every file so far was applied another way.');
  const missing = missingList(files.filter((f) => !f.applied || (f.recorded && !f.complete)));
  if (missing) summary(`Objects not found:\n\n${missing}`);

  await paymentReport(files);
  output('repair', repair.join(' '));
  output('pending', pending.join(' '));

  let stop = false;
  if (outOfOrder.length) {
    summary(`**Stopped:** ${outOfOrder.join(', ')} ${outOfOrder.length === 1 ? 'is' : 'are'} still to run but older than ${newestApplied}, which the database already has. Running ${outOfOrder.length === 1 ? 'it' : 'them'} now could put older definitions back, so a person needs to look first.`);
    stop = true;
  }
  if (unknown.length) {
    summary(`**Stopped:** the history lists ${unknown.join(', ')}, which ${unknown.length === 1 ? "isn't" : "aren't"} in supabase/migrations. Add the file(s) back, or run \`supabase migration repair --status reverted <version>\` if they were never meant to be there.`);
    stop = true;
  }
  if (!stop) {
    summary(
      `Next: record ${repair.length ? repair.join(', ') : 'nothing'} as applied, then run ${pending.length ? pending.join(', ') : 'nothing (the database is up to date)'}.`,
    );
  }
  process.exitCode = stop ? 2 : 0;
}

async function verify() {
  const { files, unknown } = await inspect();
  const bad = files.filter((f) => !(f.complete && f.recorded) && !(f.expect.length === 0 && f.recorded));
  summary(`### Migrations after the run\n\n${table(files)}`);
  const tables = [...new Map(files.flatMap((f) => f.expect.filter((o) => o.kind === 'relation').map((o) => [o.name, f]))).entries()]
    .map(([name, f]) => `${f.missing.some((o) => o.kind === 'relation' && o.name === name) ? '❌' : '✅'} ${name}`);
  summary(`Tables and views: ${tables.join(' · ')}`);
  const room = await query(`select name from public.chat_rooms where id = 'suggestions'`).catch(() => []);
  summary(
    room.length
      ? `Suggestions room: ✅ "${room[0].name}" (suggestions and bug reports are messages in chat_messages with room_id 'suggestions'; there is no separate suggestions table).`
      : 'Suggestions room: ❌ not found in public.chat_rooms.',
  );
  if (unknown.length) summary(`The history also lists ${unknown.join(', ')}, which ${unknown.length === 1 ? "isn't" : "aren't"} in supabase/migrations.`);
  if (bad.length) {
    const missing = missingList(bad);
    summary(`**Not finished:** ${bad.map((f) => f.version).join(', ')}.${missing ? `\n\n${missing}` : ''}`);
    process.exitCode = 1;
  }
}

const command = process.argv[2];
try {
  if (command === 'status') await status();
  else if (command === 'verify') await verify();
  else if (command === 'payments') process.exitCode = (await paymentReport()) ? 0 : 1;
  else if (command === 'sql') console.log(checkSql(plan(loadFiles())));
  else {
    console.error('Usage: node scripts/supabase-migrations.mjs status|verify|payments [--psql <url>] | sql');
    process.exitCode = 64;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
