/**
 * Auto-fill for school portal sign-in pages, run inside the in-app browser.
 *
 * The app types the student's saved login into the page with `injectJavaScript`, never with a
 * script that runs on every page. Before it touches anything, the script itself checks that the
 * page is https and on the school's own domain (or the one extra sign-in host the student
 * confirmed), so a redirect to another site can't receive the login.
 *
 * It finds the password box and the matric/registration/username/email box before it, sets
 * their values the way a person typing would (so React, Vue and Angular forms notice), and,
 * when the student allows it, presses Sign in once: only on a simple form (just those two
 * boxes) with no captcha, and never twice for the same page. Portals that ask for the
 * username and password on separate steps get each step filled in turn, and the student
 * presses Next.
 */
import type { Institution } from '@/data/institutions';

export const AUTOFILL_MESSAGE = 'examvault:autofill:';

export type AllowedHost = { host: string; exact: boolean };

export type AutofillResult = {
  status: 'filled' | 'submitted' | 'nofields' | 'blocked' | 'error';
  fields?: ('username' | 'password')[];
  /** Why the form was filled but not submitted. */
  held?: 'captcha' | 'extra-fields' | 'already' | 'off';
};

/** Where this school's login may be typed: its domain and subdomains, plus a host the student confirmed. */
export function allowedHostsFor(school: Institution, extraHost?: string): AllowedHost[] {
  const hosts: AllowedHost[] = [];
  if (school.baseDomain) hosts.push({ host: school.baseDomain.toLowerCase(), exact: false });
  if (extraHost) hosts.push({ host: extraHost.toLowerCase(), exact: true });
  return hosts;
}

/** The same test the injected script makes, for the app to decide whether to offer auto-fill at all. */
export function isAllowedUrl(url: string, hosts: AllowedHost[]) {
  const match = /^https:\/\/([^/?#:]+)/i.exec(url);
  if (!match) return false;
  const host = match[1].toLowerCase();
  return hosts.some((h) => (h.exact ? host === h.host : host === h.host || host.endsWith(`.${h.host}`)));
}

/**
 * The script that fills (and maybe submits) the sign-in form. Values are embedded with
 * JSON.stringify, so a password with quotes or backslashes can't break out of its string.
 */
export function buildFillScript(options: {
  username: string;
  password: string;
  hosts: AllowedHost[];
  submit: boolean;
  /** Retry for a few seconds when the form isn't on the page yet (pages that draw it with JavaScript). */
  wait?: boolean;
}) {
  const config = JSON.stringify({
    u: options.username,
    p: options.password,
    hosts: options.hosts,
    submit: options.submit,
    wait: !!options.wait,
    prefix: AUTOFILL_MESSAGE,
  });
  return `(function(){var C=${config};${FILL_BODY}})();true;`;
}

/**
 * Plain ES5 helpers both page scripts share: whether a box is on screen, and what a box is for
 * (matric, registration, username, email, phone…).
 */
const FIELD_HELPERS = `function visible(el){
  if(!el||el.disabled||el.readOnly)return false;
  var r=el.getBoundingClientRect();var s=window.getComputedStyle(el);
  return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&s.opacity!=='0';
}
function labelOf(el){
  var t='';
  try{if(el.labels&&el.labels.length)t=el.labels[0].textContent||'';}catch(e){}
  if(!t&&el.id){var l=document.querySelector('label[for="'+el.id.replace(/"/g,'')+'"]');if(l)t=l.textContent||'';}
  return t;
}
function describe(el){
  return [el.name,el.id,el.placeholder,el.getAttribute('aria-label'),el.getAttribute('autocomplete'),el.className,labelOf(el)].join(' ').toLowerCase();
}
var USER_WORDS=/matric|reg(istration)?[\\s._-]*(no|num)|regno|jamb|student[\\s._-]*(id|no|number)|user[\\s._-]*(name|id)|username|login|e-?mail|admission|app(lication)?[\\s._-]*(no|num|id)|portal[\\s._-]*id|staff[\\s._-]*id|phone/;
var NOT_USER=/search|captcha|otp|token|verif|security[\\s._-]*code|pin\\b|amount|newsletter|subscribe/;
function userScore(el){var d=describe(el);if(NOT_USER.test(d))return -10;return USER_WORDS.test(d)?5:0;}
function textLike(el){var t=(el.getAttribute('type')||'text').toLowerCase();return t==='text'||t==='email'||t==='tel'||t==='number'||t==='';}
`;

/**
 * Plain ES5 so it runs on old Android web views. Kept as one string: it runs in the page,
 * not in the app.
 */
const FILL_BODY = `
function post(m){try{window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(C.prefix+JSON.stringify(m));}catch(e){}}
function hostOk(){
  if(location.protocol!=='https:')return false;
  var h=location.hostname.toLowerCase();
  for(var i=0;i<C.hosts.length;i++){var a=C.hosts[i];
    if(a.exact?h===a.host:(h===a.host||h.slice(-(a.host.length+1))==='.'+a.host))return true;}
  return false;
}
if(!hostOk()){post({status:'blocked'});return;}
${FIELD_HELPERS}function setValue(el,value){
  try{el.focus();}catch(e){}
  var proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
  var d=Object.getOwnPropertyDescriptor(proto,'value');
  if(d&&d.set)d.set.call(el,value);else el.value=value;
  el.dispatchEvent(new Event('input',{bubbles:true}));
  el.dispatchEvent(new Event('change',{bubbles:true}));
  try{el.blur();}catch(e){}
}
var CAPTCHA=/captcha|recaptcha|hcaptcha|turnstile|security[\\s._-]*code|verification[\\s._-]*code/i;
function hasCaptcha(root){
  var els=root.querySelectorAll('iframe,img,div,input,canvas');
  for(var i=0;i<els.length;i++){var e=els[i];
    var s=(e.id||'')+' '+(typeof e.className==='string'?e.className:'')+' '+(e.getAttribute('name')||'')+' '+(e.getAttribute('src')||'')+' '+(e.getAttribute('alt')||'');
    if(CAPTCHA.test(s))return true;}
  return false;
}
function controls(root){
  var out=[];var els=root.querySelectorAll('input,select,textarea');
  for(var i=0;i<els.length;i++){var e=els[i];var t=(e.getAttribute('type')||'text').toLowerCase();
    if(t==='hidden'||t==='submit'||t==='button'||t==='reset'||t==='checkbox'||t==='radio'||t==='image')continue;
    if(visible(e))out.push(e);}
  return out;
}
function submitButton(root){
  var b=root.querySelector('button[type=submit],input[type=submit],input[type=image]');
  if(b&&visible(b))return b;
  var all=root.querySelectorAll('button,a,input[type=button],[role=button]');
  for(var i=0;i<all.length;i++){var e=all[i];var t=((e.textContent||'')+' '+(e.value||'')).toLowerCase();
    if(visible(e)&&/log\\s*in|sign\\s*in|submit|continue|proceed|next|enter/.test(t))return e;}
  var plain=root.querySelector('button:not([type])');
  return plain&&visible(plain)?plain:null;
}
function attempt(){
  var inputs=document.querySelectorAll('input');
  var pw=null;
  for(var i=0;i<inputs.length;i++){if((inputs[i].getAttribute('type')||'').toLowerCase()==='password'&&visible(inputs[i])&&!/confirm|repeat|retype|new/.test(describe(inputs[i]))){pw=inputs[i];break;}}
  var root=(pw&&pw.form)||document;
  var user=null;var best=-1;
  var cands=root.querySelectorAll('input');
  for(var j=0;j<cands.length;j++){var c=cands[j];
    if(c===pw)break;
    if(!textLike(c)||!visible(c))continue;
    var s=userScore(c);
    if(s<0)continue;
    if(s>=best){best=s;user=c;}
  }
  if(!pw){
    if(!user||best<5)return null;
    root=user.form||document;
  }
  var fields=[];
  if(user&&C.u){setValue(user,C.u);fields.push('username');}
  if(pw&&C.p){setValue(pw,C.p);fields.push('password');}
  if(!fields.length)return null;
  var result={status:'filled',fields:fields};
  if(!C.submit){result.held='off';return result;}
  if(!(user&&pw)){result.held='extra-fields';return result;}
  var key='examvault-autofill:'+location.host+location.pathname;
  try{if(sessionStorage.getItem(key)==='1'){result.held='already';return result;}}catch(e){}
  if(hasCaptcha(root)||hasCaptcha(document)){result.held='captcha';return result;}
  var cs=controls(root);
  for(var k=0;k<cs.length;k++){if(cs[k]!==user&&cs[k]!==pw){result.held='extra-fields';return result;}}
  try{sessionStorage.setItem(key,'1');}catch(e){}
  var btn=submitButton(root);
  setTimeout(function(){try{if(btn)btn.click();else if(root.requestSubmit)root.requestSubmit();else if(root.submit)root.submit();}catch(e){}},350);
  result.status='submitted';
  return result;
}
try{
  var r=attempt();
  if(r){post(r);C=null;return;}
  if(!C.wait){post({status:'nofields'});C=null;return;}
  var tries=0;
  var timer=setInterval(function(){
    tries++;
    var r2=null;try{r2=attempt();}catch(e){}
    if(r2||tries>=16){clearInterval(timer);post(r2||{status:'nofields'});C=null;}
  },500);
}catch(e){post({status:'error'});C=null;}
`;

/** Messages from the sign-in box watcher start with this. */
export const LOGIN_FIELDS_MESSAGE = 'examvault:login-fields:';

/**
 * Watches the page for sign-in boxes that are on screen and still empty: a password box, or a
 * matric/registration/username box (an email or phone box only when its form also has a password
 * box). It posts only whether there are any, never what's typed, each time that changes, so
 * Auto-Fill shows only where it can help: FUL's two-step sign-in shows it for the matric box, then
 * again when the password box appears. Running it again on the same page reports straight away.
 */
export const LOGIN_FIELDS_JS = `(function(){
var P=${JSON.stringify(LOGIN_FIELDS_MESSAGE)};
if(window.__svLoginFields){window.__svLoginFields(true);return;}
${FIELD_HELPERS}
var STRONG=/matric|jamb|reg(istration)?[\\s._-]*(no|num)|regno|user[\\s._-]*(name|id)|username|login|portal[\\s._-]*id|student[\\s._-]*(id|no|number)|staff[\\s._-]*id|admission|app(lication)?[\\s._-]*(no|num|id)/;
function hasPassword(form){try{return !!(form&&form.querySelector('input[type=password]'));}catch(e){return false;}}
function openFields(){
  var inputs=document.querySelectorAll('input'),keys=[];
  for(var i=0;i<inputs.length;i++){var el=inputs[i];
    if(el.value||!visible(el))continue;
    if((el.getAttribute('type')||'').toLowerCase()==='password'){if(!/confirm|repeat|retype|new/.test(describe(el)))keys.push('p'+i);continue;}
    if(!textLike(el))continue;
    var d=describe(el);
    if(NOT_USER.test(d)||!USER_WORDS.test(d))continue;
    if(STRONG.test(d)||hasPassword(el.form))keys.push('u'+i);
  }
  return keys.join(',');
}
var last=null,timer=null;
function report(force){
  var now='';try{now=openFields();}catch(e){}
  if(!force&&now===last)return;
  last=now;
  try{window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(P+JSON.stringify({open:!!now}));}catch(e){}
}
function soon(){if(timer)return;timer=setTimeout(function(){timer=null;report(false);},350);}
window.__svLoginFields=report;
function start(){
  report(true);
  try{new MutationObserver(soon).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['class','style','hidden','type','disabled','readonly']});}catch(e){}
  document.addEventListener('input',soon,true);
  document.addEventListener('change',soon,true);
  document.addEventListener('transitionend',soon,true);
  var n=0,tick=setInterval(function(){n++;soon();if(n>=10)clearInterval(tick);},1000);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();true;`;

/** Whether the page has empty sign-in boxes on screen, or null if the message isn't the watcher's. */
export function parseLoginFieldsMessage(message: string): boolean | null {
  if (!message.startsWith(LOGIN_FIELDS_MESSAGE)) return null;
  try {
    const value = JSON.parse(message.slice(LOGIN_FIELDS_MESSAGE.length)) as { open?: unknown };
    return typeof value?.open === 'boolean' ? value.open : null;
  } catch {
    return null;
  }
}

export function parseAutofillMessage(message: string): AutofillResult | null {
  if (!message.startsWith(AUTOFILL_MESSAGE)) return null;
  try {
    const value = JSON.parse(message.slice(AUTOFILL_MESSAGE.length)) as AutofillResult;
    const statuses: AutofillResult['status'][] = ['filled', 'submitted', 'nofields', 'blocked', 'error'];
    return statuses.includes(value.status) ? value : null;
  } catch {
    return null;
  }
}

/** A short note for the student about what auto-fill did. */
export function describeAutofill(result: AutofillResult, acronym: string): string | null {
  switch (result.status) {
    case 'submitted':
      return `Signed in to ${acronym} with your saved login.`;
    case 'filled':
      if (result.held === 'captcha') return 'Login filled in. Type the captcha, then sign in.';
      if (result.fields?.length === 1) return result.fields[0] === 'username' ? 'Matric/username filled in. Tap Next.' : 'Password filled in.';
      return 'Login filled in. Tap Sign in.';
    case 'nofields':
      return "No sign-in form on this page. Open the portal's login page, then tap Auto-Fill.";
    case 'blocked':
      return `Auto-fill only works on ${acronym}'s own website.`;
    case 'error':
      return "This page's form couldn't be filled. Type your login instead.";
  }
}
