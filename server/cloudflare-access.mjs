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
  <html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Tordasi Raktár – belépés</title><style>
  *{box-sizing:border-box}body{font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f6f7f3;color:#202d26;margin:0}
  header{background:#173e30;color:white}header div{max-width:1144px;min-height:72px;margin:auto;padding:12px clamp(16px,3vw,36px);display:flex;align-items:center;gap:12px}
  header strong{font-size:21px;letter-spacing:-.025em}header span{border:1px solid #7f9c8c;border-radius:4px;padding:1px 7px;font-size:12px;color:#e2eadd}
  main{background:white;width:min(32rem,calc(100% - 32px));margin:clamp(32px,10vh,110px) auto;padding:clamp(22px,5vw,38px);border:1px solid #cdd7cc;border-radius:12px}
  h1{font-size:clamp(26px,4vw,32px);line-height:1.25;letter-spacing:-.035em;margin:0}p{color:#536458;margin:10px 0 24px}
  label{display:block;font-weight:600;margin-bottom:7px}input,button{width:100%;font:inherit;min-height:48px;border-radius:7px}input{padding:10px 12px;border:1px solid #78897b}button{background:#21553e;color:white;border:0;padding:10px 14px;margin-top:20px;cursor:pointer;font-weight:600}button:hover{background:#163f2c}
  :focus-visible{outline:3px solid #006e91;outline-offset:3px}.error{color:#9d2929;margin:8px 0 0}
  </style></head><body>
  <header><div><svg width="32" height="32" viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="#d8e8cc" stroke-width="1.8" stroke-linejoin="round"><path d="m4 14 16-9 16 9v20H4zM4 14h32M10 34V20h20v14M10 26h20M20 20v6M16 26v8M24 26v8"/></svg><strong>Tordasi Raktár</strong><span>Tesztüzem</span></div></header>
  <main><h1>Belépés a tesztraktárba</h1><p>Add meg a közös hozzáférési jelszót. A következő képernyőn választhatsz dolgozót.</p>
  <form method="post" action="/access"><label for="password">Hozzáférési jelszó</label>
  <input id="password" name="password" type="password" autocomplete="current-password" required${error?' aria-invalid="true" aria-describedby="password-error"':''}>
  ${error?'<p class="error" id="password-error" role="alert">Hibás jelszó. Írd be újra a közös hozzáférési jelszót.</p>':''}
  <button type="submit">Tovább a dolgozóválasztáshoz</button></form></main></body></html>`;
}
