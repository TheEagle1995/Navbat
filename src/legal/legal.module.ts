import { Controller, Get, Header, Headers, Module, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { DELETE_TEXT, LegalCtx, LegalLang, privacy, terms } from './legal.content';

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

export function pickLang(q?: string, accept?: string): LegalLang {
  const v = (q || accept || '').toLowerCase();
  if (v.startsWith('ru')) return 'ru';
  if (v.startsWith('en')) return 'en';
  return 'uz';
}

const CSS = `:root{color-scheme:light dark;--ink:#1d2a2a;--soft:#5b6b6a;--bg:#f6f8f7;--card:#fff;--acc:#0f766e}
@media(prefers-color-scheme:dark){:root{--ink:#e6eeec;--soft:#9fb0ad;--bg:#0f1514;--card:#162020;--acc:#5eead4}}
*{box-sizing:border-box}body{margin:0;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:720px;margin:0 auto;padding:28px 20px 60px}h1{font-size:1.6rem;line-height:1.25;margin:0 0 6px}h2{font-size:1.1rem;margin:28px 0 6px}
p,li{color:var(--ink)}a{color:var(--acc)}nav{display:flex;gap:14px;font-size:.9rem;margin-bottom:22px}nav a{color:var(--soft)}
form{background:var(--card);padding:18px;border-radius:14px;margin-top:18px;display:grid;gap:10px}
label{font-size:.9rem;color:var(--soft)}input{font:inherit;padding:12px;border-radius:10px;border:1px solid #9aa9a7;background:transparent;color:var(--ink)}
button{font:inherit;font-weight:600;padding:12px;border:0;border-radius:10px;background:var(--acc);color:#fff;cursor:pointer}button.danger{background:#b42318}
button:disabled{opacity:.5}#msg{min-height:1.4em;color:var(--soft)}[hidden]{display:none!important}`;

function page(lang: LegalLang, title: string, body: string, path: string, script = '') {
  const langs = (['uz', 'ru', 'en'] as const).map((l) => `<a href="${path}?lang=${l}"${l === lang ? ' aria-current="page"' : ''}>${{ uz: "O'zbekcha", ru: 'Русский', en: 'English' }[l]}</a>`).join('');
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="robots" content="index,follow"><style>${CSS}</style></head>
<body><main><nav>${langs}</nav><h1>${esc(title)}</h1>${body}</main>${script}</body></html>`;
}

/** Served without the api/v1 prefix: /privacy, /terms, /delete-account. */
@SkipThrottle()
@Controller()
export class LegalController {
  constructor(private readonly config: ConfigService) {}

  private ctx(): LegalCtx {
    return {
      owner: esc(this.config.get<string>('LEGAL_OWNER') || 'Navbat'),
      email: esc(this.config.get<string>('SUPPORT_EMAIL') || 'support@navbat.uz'),
      bot: this.config.get<string>('TELEGRAM_BOT_USERNAME')?.replace(/[^A-Za-z0-9_]/g, '') || null,
    };
  }

  private doc(lang: LegalLang, d: { title: string; sections: { h: string; p: string[] }[] }, path: string) {
    // Section text is our own constant markup (links); only config values are escaped above.
    const body = d.sections.map((s) => `<h2>${esc(s.h)}</h2>${s.p.map((p) => `<p>${p}</p>`).join('')}`).join('');
    return page(lang, d.title, body, path);
  }

  @Get('privacy')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'public, max-age=3600')
  privacy(@Query('lang') q?: string, @Headers('accept-language') a?: string) {
    const lang = pickLang(q, a);
    return this.doc(lang, privacy(lang, this.ctx()), '/privacy');
  }

  @Get('terms')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'public, max-age=3600')
  terms(@Query('lang') q?: string, @Headers('accept-language') a?: string) {
    const lang = pickLang(q, a);
    return this.doc(lang, terms(lang, this.ctx()), '/terms');
  }

  @Get('delete-account')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-store')
  deletePage(@Query('lang') q?: string, @Headers('accept-language') a?: string) {
    const lang = pickLang(q, a);
    const t = DELETE_TEXT[lang];
    const body = `<p>${t.intro}</p>
<form id="f" novalidate data-sure="${esc(t.sure)}" data-fail="${esc(t.fail)}" data-done="${esc(t.done)}" data-sent="${esc(t.sent)}" data-lang="${lang}">
<label for="phone">${esc(t.phone)}</label><input id="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+998 90 123 45 67" required>
<button id="send" type="button">${esc(t.send)}</button>
<div id="step2" hidden><label for="code">${esc(t.code)}</label><input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}">
<button id="del" class="danger" type="button" style="margin-top:10px;width:100%">${esc(t.confirm)}</button></div>
<div id="msg" role="status" aria-live="polite"></div></form>`;
    // External script: helmet's CSP forbids inline scripts.
    return page(lang, t.title, body, '/delete-account', '<script src="/delete-account.js" defer></script>');
  }

  @Get('delete-account.js')
  @Header('content-type', 'text/javascript; charset=utf-8')
  @Header('cache-control', 'public, max-age=3600')
  deleteScript() {
    return DELETE_JS;
  }
}

const DELETE_JS = `(function(){
var f=document.getElementById('f'),msg=document.getElementById('msg'),d=f.dataset;
var api='/api/v1';
function norm(p){var x=p.replace(/[^0-9]/g,'');if(x.length===9)x='998'+x;return '+'+x;}
function say(t){msg.textContent=t;}
async function call(method,path,body,token){
  var h={'content-type':'application/json','accept-language':d.lang};if(token)h.authorization='Bearer '+token;
  var r=await fetch(api+path,{method:method,headers:h,body:body?JSON.stringify(body):undefined});
  var j=null;try{j=await r.json();}catch(e){}
  if(!r.ok)throw new Error((j&&(Array.isArray(j.message)?j.message[0]:j.message))||d.fail);
  return j;
}
var send=document.getElementById('send'),del=document.getElementById('del');
send.onclick=async function(){send.disabled=true;say('');
  try{await call('POST','/auth/otp/send',{phone:norm(document.getElementById('phone').value),purpose:'login'});
    document.getElementById('step2').hidden=false;say(d.sent);document.getElementById('code').focus();}
  catch(e){say(e.message);send.disabled=false;}};
del.onclick=async function(){if(!confirm(d.sure))return;del.disabled=true;say('');
  try{var phone=norm(document.getElementById('phone').value);
    var auth=await call('POST','/auth/otp/verify',{phone:phone,code:document.getElementById('code').value.trim()});
    await call('DELETE','/me',null,auth.token);
    f.innerHTML='<p><strong></strong></p>';f.querySelector('strong').textContent=d.done;}
  catch(e){say(e.message);del.disabled=false;}};
})();`;

@Module({ controllers: [LegalController] })
export class LegalModule {}
