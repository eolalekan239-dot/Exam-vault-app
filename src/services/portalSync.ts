/**
 * Portal sync: reads the student's details and registered courses from the portal page that's
 * open in the in-app browser, so Courses, the CGPA calculator and SchoolVault AI can use them
 * offline. Nothing is sent anywhere; the snapshot is saved on the phone with the rest of the
 * app's data.
 *
 * The script only reads the page. It looks for "Label: value" pairs (tables, definition lists,
 * label/input pairs) for the profile, and for a table with a course code column for the courses.
 * Portals differ, so every value is checked again in the app before it's kept.
 */
import type { PortalCourse, PortalField, PortalSnapshot } from '@/store/types';

export const SYNC_MESSAGE = 'examvault:sync:';

export const PORTAL_FIELD_LABEL: Record<PortalField, string> = {
  name: 'Name',
  matric: 'Matric / Reg. no',
  department: 'Department',
  faculty: 'Faculty',
  programme: 'Programme',
  level: 'Level',
  session: 'Session',
  semester: 'Semester',
  email: 'Email',
};

/** Order the details are shown in. */
export const PORTAL_FIELDS = Object.keys(PORTAL_FIELD_LABEL) as PortalField[];

/** Run in the page: collects label/value pairs and course rows, and posts them back to the app. */
export function buildSyncScript() {
  return `(function(){var PREFIX=${JSON.stringify(SYNC_MESSAGE)};${SYNC_BODY}})();true;`;
}

const SYNC_BODY = `
function clean(t){return (t||'').replace(/\\s+/g,' ').trim();}
function cellText(el){
  if(!el)return '';
  var input=el.querySelector&&el.querySelector('input,select,textarea');
  if(input){var v=input.tagName==='SELECT'?(input.options[input.selectedIndex]||{}).text:input.value;if(v)return clean(v);}
  return clean(el.innerText||el.textContent);
}
var pairs=[];
function add(label,value){label=clean(label).replace(/[:*]+$/,'').trim();value=clean(value);
  if(label&&value&&label.length<=40&&value.length<=160&&label.toLowerCase()!==value.toLowerCase())pairs.push([label,value]);}
var rows=document.querySelectorAll('tr');
for(var i=0;i<rows.length&&i<400;i++){var cells=rows[i].querySelectorAll('th,td');
  for(var j=0;j+1<cells.length;j+=2){if(cells[j].children.length<=2)add(cellText(cells[j]),cellText(cells[j+1]));}}
var dts=document.querySelectorAll('dt');
for(var k=0;k<dts.length&&k<100;k++){var dd=dts[k].nextElementSibling;if(dd&&dd.tagName==='DD')add(cellText(dts[k]),cellText(dd));}
var labels=document.querySelectorAll('label');
for(var l=0;l<labels.length&&l<150;l++){var lab=labels[l];var target=null;
  if(lab.htmlFor)target=document.getElementById(lab.htmlFor);
  if(!target)target=lab.querySelector('input,select,textarea');
  if(!target&&lab.nextElementSibling)target=lab.nextElementSibling;
  if(target)add(cellText(lab),cellText(target));}
var blocks=document.querySelectorAll('p,li,div,span,strong,b,h4,h5,h6');
for(var m=0;m<blocks.length&&m<3000;m++){var b=blocks[m];if(b.children.length>3)continue;
  var t=clean(b.innerText||b.textContent);if(t.length>200)continue;
  var mm=/^([A-Za-z][A-Za-z .'\\/()-]{1,38})\\s*[:\\-–]\\s+(.{1,150})$/.exec(t);if(mm)add(mm[1],mm[2]);}
var courses=[];
var tables=document.querySelectorAll('table');
for(var n=0;n<tables.length&&n<30;n++){var trs=tables[n].querySelectorAll('tr');if(trs.length<2)continue;
  var head=-1,code=-1,title=-1,unit=-1;
  for(var r=0;r<Math.min(trs.length,4)&&code<0;r++){var hs=trs[r].querySelectorAll('th,td');
    for(var c=0;c<hs.length;c++){var h=cellText(hs[c]).toLowerCase();
      if(code<0&&/^(course\\s*)?code|^course\\s*(no|id)$|^code$/.test(h))code=c;
      else if(title<0&&/title|course\\s*name|description|^course$|subject/.test(h))title=c;
      else if(unit<0&&/unit|credit|^c\\.?u\\.?$|^cu$|load|^units?$/.test(h))unit=c;}
    if(code>=0)head=r;}
  for(var q=head+1;q<trs.length&&courses.length<60;q++){var tds=trs[q].querySelectorAll('td,th');if(!tds.length)continue;
    var cc=code>=0?cellText(tds[code]):'',tt=title>=0?cellText(tds[title]):'',uu=unit>=0?cellText(tds[unit]):'';
    if(code<0){for(var z=0;z<tds.length&&z<4;z++){var v=cellText(tds[z]);if(/^[A-Za-z]{2,5}\\s?-?\\d{3}[A-Za-z]?$/.test(v)){cc=v;tt=cellText(tds[z+1]);uu=cellText(tds[z+2]);break;}}}
    if(cc)courses.push({code:cc,title:tt,units:uu});}
  }
var mainH=document.querySelector('h1,h2');
window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(PREFIX+JSON.stringify({host:location.hostname,title:clean(document.title),heading:clean(mainH&&mainH.textContent),pairs:pairs.slice(0,300),courses:courses}));
`;

/** Label patterns for each detail. The first field whose pattern matches a label gets its value. */
const FIELD_PATTERNS: [PortalField, RegExp][] = [
  ['matric', /matric|reg(istration)?\.?\s*(no|num|number)|regno|jamb\s*(reg|no)|student\s*(id|no|number)|admission\s*(no|number)|index\s*(no|number)/i],
  ['email', /e-?mail/i],
  ['department', /^dep(artmen)?t|department/i],
  ['faculty', /faculty|college|^school$/i],
  ['programme', /programme|program\b|course\s*of\s*study|discipline|degree/i],
  ['level', /^(current\s*)?level|year\s*of\s*study|^class$/i],
  ['session', /session/i],
  ['semester', /semester/i],
  ['name', /^(student'?s?\s*|full\s*|candidate'?s?\s*)?names?$|^surname|^other\s*names?/i],
];

/** Labels that look like a field but aren't the student's own detail. */
const IGNORE_LABEL = /user\s*name|login|password|father|mother|parent|guardian|sponsor|next\s*of\s*kin|course\s*(title|name|code)|hod|dean|lecturer|adviser|advisor|bank|account|payment|amount|fee|date/i;

const COURSE_CODE = /^([A-Za-z]{2,5})\s?-?(\d{3}[A-Za-z]?)$/;

type RawSync = { host?: unknown; title?: unknown; heading?: unknown; pairs?: unknown; courses?: unknown };

function text(value: unknown, max = 120) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** "csc 201" / "CSC-201" / "CSC201" → "CSC 201". Empty when it isn't a course code. */
export function normalizeCourseCode(value: string) {
  const match = COURSE_CODE.exec(value.trim());
  return match ? `${match[1].toUpperCase()} ${match[2].toUpperCase()}` : '';
}

export type SyncResult = { profile: PortalSnapshot['profile']; courses: PortalCourse[]; host: string };

/** Reads and checks what the page sent. Returns null for anything that isn't a sync message. */
export function parseSyncMessage(message: string): SyncResult | null {
  if (!message.startsWith(SYNC_MESSAGE)) return null;
  let raw: RawSync;
  try {
    raw = JSON.parse(message.slice(SYNC_MESSAGE.length)) as RawSync;
  } catch {
    return null;
  }
  const profile: PortalSnapshot['profile'] = {};
  if (Array.isArray(raw.pairs)) {
    for (const pair of raw.pairs.slice(0, 300)) {
      if (!Array.isArray(pair)) continue;
      const label = text(pair[0], 40);
      const value = text(pair[1], 120);
      if (!label || !value || IGNORE_LABEL.test(label)) continue;
      const field = FIELD_PATTERNS.find(([, pattern]) => pattern.test(label))?.[0];
      if (!field || profile[field]) continue;
      if (field === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) continue;
      if (field === 'level' && !/\d{3}|\b[1-7]\b|ND|HND|NCE|year/i.test(value)) continue;
      if (field === 'session' && !/\d{4}/.test(value)) continue;
      if (field === 'matric' && !/\d/.test(value)) continue;
      profile[field] = value;
    }
  }
  const courses: PortalCourse[] = [];
  if (Array.isArray(raw.courses)) {
    for (const row of raw.courses.slice(0, 60)) {
      if (!row || typeof row !== 'object') continue;
      const item = row as { code?: unknown; title?: unknown; units?: unknown };
      const code = normalizeCourseCode(text(item.code, 16));
      if (!code || courses.some((c) => c.code === code)) continue;
      const title = text(item.title, 100);
      const units = Number.parseInt(text(item.units, 6), 10);
      courses.push({
        code,
        title: /[a-z]{3}/i.test(title) && !COURSE_CODE.test(title) ? title : '',
        units: Number.isFinite(units) && units >= 0 && units <= 15 ? units : undefined,
      });
    }
  }
  return { profile, courses, host: text(raw.host, 100) };
}

/** Adds what one page showed to what earlier pages showed: a new course list replaces the old one. */
export function mergeSnapshot(schoolId: string, old: PortalSnapshot | undefined, result: SyncResult, now = Date.now()): PortalSnapshot {
  return {
    schoolId,
    profile: { ...old?.profile, ...result.profile },
    courses: result.courses.length ? result.courses : (old?.courses ?? []),
    sourceHost: result.host || old?.sourceHost || '',
    syncedAt: now,
  };
}

/** True when a page gave anything worth keeping. */
export function hasSyncData(result: SyncResult) {
  return result.courses.length > 0 || Object.keys(result.profile).length > 0;
}

/** "8 courses (21 units) and your profile" — what a sync found, for a short note. */
export function describeSync(result: SyncResult) {
  const parts: string[] = [];
  if (result.courses.length) {
    const units = result.courses.reduce((sum, c) => sum + (c.units ?? 0), 0);
    parts.push(`${result.courses.length} course${result.courses.length === 1 ? '' : 's'}${units ? ` (${units} units)` : ''}`);
  }
  const fields = Object.keys(result.profile).length;
  if (fields) parts.push(fields > 2 ? 'your profile' : `${fields} detail${fields === 1 ? '' : 's'}`);
  return parts.join(' and ');
}
