// Run after node scripts/prepare-assets.mjs. Set PLAYWRIGHT_MODULE to the installed
// Playwright package path, and OCR_BROWSER_CHANNEL if using a Chrome channel other than chrome.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createWarehouseServer} from '../server/server.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const service=createWarehouseServer({database:':memory:'});
await new Promise(resolve=>service.server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${service.server.address().port}`;
let browser;
try {
  browser=await chromium.launch({channel:process.env.OCR_BROWSER_CHANNEL||'chrome',headless:true});
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const external=[],errors=[],assets=new Set(),workers=new Set(),writes=[];
  let pendingLibrary=null;
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(!['GET','HEAD'].includes(route.request().method()))writes.push(route.request().method()+' '+url.pathname);
    if(['http:','https:'].includes(url.protocol)&&url.origin!==origin){external.push(url.origin);await route.abort();return;}
    if(url.pathname.startsWith('/demo/ocr/'))assets.add(url.pathname.split('/').at(-1));
    if(pendingLibrary&&url.pathname.endsWith('/tesseract.min.js')){
      await pendingLibrary;await route.continue().catch(()=>{});return;
    }
    if(url.pathname==='/'&&process.env.OCR_WORKER_CSP==='1'){
      const response=await route.fetch(),headers=response.headers();
      headers['content-security-policy']=headers['content-security-policy'].replace("frame-ancestors 'self'","frame-ancestors 'none'");
      await route.fulfill({response,headers});return;
    }
    await route.continue();
  });
  const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
  page.on('worker',w=>workers.add(new URL(w.url()).pathname));
  await page.goto(origin);
  const login=page.locator('#login-form');await login.locator('[name="userId"]').selectOption('test-manager');await login.locator('[name="pin"]').fill('1234');await login.locator('button[type="submit"]').click();
  await login.waitFor({state:'detached'});
  const open=page.locator('#app [data-view="receipt"]').first();
  if(!await open.isVisible())await page.locator('#app details:has([data-view="receipt"]) > summary').first().click();
  await open.click();await page.locator('#receipt-import >summary').click();
  const photo=page.locator('#receipt-photo'),text=page.locator('#receipt-import-text'),status=page.locator('#receipt-photo-status');
  const receiptImage=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=850;c.height=220;
    const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
    ctx.fillStyle='black';ctx.font='72px Arial';ctx.fillText('521  6 db',80,140);
    return c.toDataURL('image/png').split(',')[1];
  });
  const png={name:'proba.png',mimeType:'image/png',buffer:Buffer.from(receiptImage,'base64')};
  const settled=async(expected)=>{
    await page.waitForFunction(pattern=>{
      const msg=document.querySelector('#receipt-photo-status')?.textContent||'';
      return new RegExp(pattern).test(msg)||/nem elérhető|nem találtunk|nem tudta megnyitni/.test(msg);
    },expected,{timeout:90000});
    assert.match(await status.textContent(),new RegExp(expected));
  };
  await photo.setInputFiles(png);await settled('szöveg beolvasva');
  const scanned=(await text.inputValue()).trim();assert.match(scanned,/521\s+6\s+db/i);
  assert.deepEqual(writes.filter(w=>w!=='POST /api/session'),[],'A photo alone must not create or change a draft');
  assert.ok(workers.has('/demo/ocr/worker.min.js'),'Dedicated browser worker was not observed');
  assert.equal(service.store.snapshot(service.store.user('test-manager')).state.receipts.length,0);
  await text.fill('Kézi tételsor');
  await photo.setInputFiles(png);await text.fill('Közben javított tételsor');await settled('A beírt sorok megmaradtak');
  assert.equal(await text.inputValue(),'Közben javított tételsor');
  assert.match(await page.locator('#recognized-photo-text').inputValue(),/521\s+6\s+db/i);
  await page.locator('#append-photo').click();assert.ok((await text.inputValue()).startsWith('Közben javított tételsor\n'));
  let release;
  pendingLibrary=new Promise(resolve=>{release=resolve;});
  await photo.setInputFiles(png);await page.locator('#cancel-photo').click();assert.match(await status.textContent(),/megszakítottad/);
  await photo.setInputFiles(png);await page.locator('#nav [data-view="stock"]').click();
  release();pendingLibrary=null;
  await page.locator('#stock-table').waitFor();assert.equal(await page.locator('#receipt-ocr-tools iframe').count(),0);
  await page.locator('#nav [data-view="home"]').click();
  if(!await open.isVisible())await page.locator('#app details:has([data-view="receipt"]) > summary').first().click();
  await open.click();await page.locator('#receipt-import >summary').click();
  assert.ok((await text.inputValue()).startsWith('Közben javított tételsor\n'));
  await photo.setInputFiles({name:'hibas.png',mimeType:'image/png',buffer:Buffer.from('invalid PNG')});await settled('nem tudta megnyitni');
  await photo.setInputFiles({name:'nagy.png',mimeType:'image/png',buffer:Buffer.alloc(20*1024*1024+1)});assert.match(await status.textContent(),/nagyobb 20 MB/);
  await text.fill(scanned);
  await page.locator('[data-action="import-receipt"]').click();
  const form=page.locator('#receipt-form'), row=form.locator('[data-line]').first();
  assert.equal(await row.locator('[name=product-0]').inputValue(),'source-521');
  assert.equal(await row.locator('[name=documentQuantity-0]').inputValue(),'6');
  assert.equal(await row.locator('[name=quantity-0]').inputValue(),'');
  assert.equal(await row.locator('[name=checked-0]').isChecked(),false);
  await form.locator('[name=supplier]').fill('Szintetikus OCR-próba');await form.locator('[name=document]').fill('HELYI-PROBA');
  await row.locator('[name=quantity-0]').fill('5');await row.locator('[name=destination-0]').selectOption('Fő raktár');await row.locator('[name=checked-0]').check();
  await form.locator('button[type=submit]').click();await page.locator('#review-panel').waitFor();
  assert.equal(service.store.snapshot(service.store.user('test-manager')).state.receipts.length,0);
  await page.locator('[data-action=confirm-review]').click();await page.locator('#stock-table').waitFor();
  const saved=service.store.snapshot(service.store.user('test-manager')).state.receipts.at(-1);
  assert.deepEqual([saved.lines[0].entryMethod,saved.lines[0].documentQuantity,saved.lines[0].quantity],['import-reviewed',6,5]);
  assert.ok(assets.has('tesseract.min.js')&&assets.has('worker.min.js')&&assets.has('hun.traineddata.gz')&&[...assets].some(s=>s.includes('lstm.wasm.js')),'All OCR assets must be local');
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  console.log('Real Hungarian OCR: printed 521 / 6 db, source-521 found, only 5 confirmed units booked. Concurrent edits, append and manual fallback passed. All model/worker assets local.');
}finally{
  if(browser)await browser.close();
  await new Promise(resolve=>service.server.close(resolve));service.store.close();
}
