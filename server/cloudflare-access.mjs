import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
const COOKIE='__Host-raktar_access';
const MAX_AGE=8*60*60;
const hash=value=>createHash('sha256').update(String(value)).digest();
export const secretEquals=(a,b)=>typeof a==='string'&&typeof b==='string'&&timingSafeEqual(hash(a),hash(b));
export const cookieValue=(request,name)=>request.headers.get('Cookie')?.split(';').map(v=>v.trim()).find(v=>v.startsWith(name+'='))?.slice(name.length+1);
const sign=(value,password)=>createHmac('sha256',password).update('raktar-access-v1:'+value).digest('base64url');
export function authenticated(request,password){
  if(!password||password.length<24)return false;
  const auth=request.headers.get('Authorization');
  if(auth?.startsWith('Basic ')){
    try{if(secretEquals(atob(auth.slice(6)),'raktar:'+password))return true;}catch{}
  }
  const token=cookieValue(request,COOKIE);
  if(!token)return false;
  const [expires,nonce,signature,...extra]=token.split('.');
  if(extra.length||!expires||!nonce||!signature)return false;
  const ttl=Number(expires)-Math.floor(Date.now()/1000);
  return ttl>0&&ttl<=MAX_AGE&&secretEquals(signature,sign(expires+'.'+nonce,password));
}
export function accessCookie(password){
  const value=(Math.floor(Date.now()/1000)+MAX_AGE)+'.'+randomBytes(24).toString('base64url');
  return `${COOKIE}=${value}.${sign(value,password)}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${MAX_AGE}`;
}
export function loginPage(error=false){
  return `<!doctype html>
<html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light">
<title>Belépés · Tordasi Raktár</title>
<style>
@font-face { font-family:"Barlow Condensed"; font-style:normal; font-weight:600; font-display:swap; src:url("/demo/visual/barlow-condensed-latin-ext-600-normal.woff2") format("woff2"); unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF; }
@font-face { font-family:"Barlow Condensed"; font-style:normal; font-weight:600; font-display:swap; src:url("/demo/visual/barlow-condensed-latin-600-normal.woff2") format("woff2"); unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }
@font-face { font-family:"DM Sans"; font-style:normal; font-weight:100 1000; font-display:swap; src:url("/demo/visual/dm-sans-latin-ext-wght-normal.woff2") format("woff2"); unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF; }
@font-face { font-family:"DM Sans"; font-style:normal; font-weight:100 1000; font-display:swap; src:url("/demo/visual/dm-sans-latin-wght-normal.woff2") format("woff2"); unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }
*{box-sizing:border-box}body{margin:0;background:#f7f5ef;color:#252c25;font:17px/1.5 "DM Sans","Segoe UI",sans-serif}header{background:#202c27;color:#fff8e9}
.top{max-width:1280px;margin:auto;display:flex;gap:12px;align-items:center;padding:16px clamp(18px,5vw,76px)}.brand-mark{color:#e9ac7f;width:42px;height:42px}
.name{line-height:1;font-size:11px;letter-spacing:.16em;font-weight:650}.name strong{display:block;letter-spacing:0;font:600 30px/.96 "Barlow Condensed",sans-serif}
.mode{margin-left:auto;border:1px solid #788274;padding:3px 10px;border-radius:4px;font-size:14px;color:#eee9d8}
main{margin:clamp(25px,8vh,92px) auto;width:min(1080px,calc(100% - 40px));display:grid;grid-template-columns:minmax(0,1.08fr) minmax(0,1fr);background:#fffefa;border:1px solid #d4cebf;border-radius:12px;overflow:hidden}
figure{position:relative;margin:0;min-height:460px;background:#453725 url('/demo/visual/pult.webp') center/cover}
figcaption{position:absolute;inset:auto 0 0;padding:62px 28px 22px;background:linear-gradient(transparent,rgba(20,24,19,.88));color:white;font:600 28px/1.15 "Barlow Condensed",sans-serif}
.content{padding:clamp(25px,4.3vw,64px);align-self:center}
h1{font:600 clamp(36px,4.4vw,62px)/1.04 "Barlow Condensed","Arial Narrow",sans-serif;letter-spacing:-.018em;margin:0}
p{color:#53594e;margin:14px 0 25px}label{display:block;font-weight:650;margin-bottom:8px}input,button{width:100%;font:inherit;min-height:51px;border-radius:6px}
input{padding:10px 12px;border:1px solid #838a7d;background:#fffefa;color:#222a23}button{margin-top:20px;padding:12px 15px;background:#884120;border:0;color:white;font-weight:650;cursor:pointer}button:hover{background:#6e3318}
:focus-visible{outline:3px solid #005d87;outline-offset:3px}.error{color:#91281d;margin:9px 0}
@media(max-width:650px){main{grid-template-columns:1fr;width:min(480px,calc(100% - 28px));margin:22px auto}figure{min-height:145px;background-position:center 46%}figcaption{font-size:22px;padding:30px 18px 12px}.content{padding:25px 20px 30px}.top{padding:11px 18px}}
</style></head><body><header><div class="top"><svg class="brand-mark" width="51" height="51" viewBox="0 0 54 54" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M5 19 27 6l22 13v25l-22 6L5 44z"/><path d="m12 23 15-8 15 8M15 26h24M20 29v10m7-10v12m7-12v10"/></svg><span class="name">TORDASI<strong>Raktár</strong></span><span class="mode">Tesztüzem</span></div></header>
<main><figure><figcaption>Tordasi Élményfalu</figcaption></figure><div class="content"><h1>Belépés a tesztraktárba</h1><p>Írd be a közös hozzáférési jelszót. Ezután kiválaszthatod a saját nevedet.</p>
<form method="post" action="/access"><label for="password">Hozzáférési jelszó</label>
<input id="password" name="password" type="password" autocomplete="current-password" required${error?' aria-invalid="true" aria-describedby="password-error"':''}>
${error?'<p class="error" id="password-error" role="alert">Hibás jelszó. Írd be újra a közös hozzáférési jelszót.</p>':''}
<button type="submit">Tovább a dolgozóválasztáshoz</button></form></div></main></body></html>`;
}
