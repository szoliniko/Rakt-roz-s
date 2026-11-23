class UnreadablePhoto extends Error {}

async function imageBytes(file) {
  let image;
  try{image=await createImageBitmap(file,{imageOrientation:'from-image'});}
  catch{throw new UnreadablePhoto();}
  try {
    const scale=Math.min(1,4000/Math.max(image.width,image.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.width*scale));
    canvas.height=Math.max(1,Math.round(image.height*scale));
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!png)throw new Error('Image decoding failed');
    return new Uint8Array(await png.arrayBuffer());
  }finally{image.close();}
}

async function recognizePhoto(container,file,signal,onProgress) {
  const base=new URL('/demo/ocr/',window.location.origin).href;
  // Removing the dedicated document also ends a worker that has not finished
  // starting up. Tesseract only exposes its worker handle after initialization.
  const frame=document.createElement('iframe');
  frame.hidden=true;frame.title='Helyi szövegfelismerés';container.append(frame);
  let worker,abort;
  const stopped=new Promise((_,reject)=>{abort=()=>reject(new DOMException('Cancelled','AbortError'));signal.addEventListener('abort',abort,{once:true});});
  const work=async()=>{
    const win=frame.contentWindow,doc=frame.contentDocument;
    await new Promise((resolve,reject)=>{
      const script=doc.createElement('script');script.src=base+'tesseract.min.js';
      script.onload=resolve;script.onerror=()=>reject(new Error('OCR library unavailable'));doc.head.append(script);
    });
    signal.throwIfAborted();
    const pixels=await imageBytes(file);
    signal.throwIfAborted();
    let engineFailed;
    const failure=new Promise((_,reject)=>{engineFailed=()=>reject(new Error('Recognition engine failed'));});
    worker=await Promise.race([win.Tesseract.createWorker('hun',1,{
      workerPath:base+'worker.min.js',corePath:base,langPath:base,workerBlobURL:false,
      logger:message=>{if(!signal.aborted&&message.status==='recognizing text')onProgress(message.progress);},
      errorHandler:engineFailed
    }),failure]);
    signal.throwIfAborted();
    const result=await Promise.race([worker.recognize(pixels),failure]);
    return String(result.data.text||'').trim();
  };
  try{return await Promise.race([work(),stopped]);}
  finally{
    signal.removeEventListener('abort',abort);
    try{if(worker)await worker.terminate();}finally{frame.remove();}
  }
}

export function attachReceiptOcr(container,textArea,hosted) {
  if(!container||!textArea)return ()=>{};
  if(!hosted||!window.Worker||!window.WebAssembly||!window.createImageBitmap){
    container.textContent=hosted?'Ezen az eszközön a fotó nem olvasható be. Illeszd be vagy írd be a tételsorokat.':'Fotóról a webcímen megnyitott alkalmazásban olvashatsz be. Itt a tételsorokat beillesztheted vagy kézzel beírhatod.';
    return ()=>{};
  }
  container.innerHTML=`<div class="field"><label for="receipt-photo">Szállítólevél fotója</label><input id="receipt-photo" type="file" accept="image/*"><small>A felismerés ezen az eszközön fut. A beolvasott szöveget javíthatod.</small></div>
    <p id="receipt-photo-status" class="small" role="status" aria-live="polite" hidden></p>
    <button id="cancel-photo" type="button" class="button secondary" hidden>Felismerés megszakítása</button>
    <div id="pending-photo-text" class="field" hidden><label for="recognized-photo-text">Újonnan felismert sorok</label><textarea id="recognized-photo-text" rows="4" readonly></textarea>
    <button id="append-photo" type="button" class="button secondary">Hozzáfűzés a beírt sorokhoz</button></div>`;
  const chooser=container.querySelector('#receipt-photo'),status=container.querySelector('#receipt-photo-status');
  const cancel=container.querySelector('#cancel-photo'),pending=container.querySelector('#pending-photo-text');
  const preview=container.querySelector('#recognized-photo-text');
  let operation,edits=0;
  const changed=()=>{edits++;};
  textArea.addEventListener('input',changed);
  function show(message){status.textContent=message;status.hidden=!message;}
  function stop(){operation?.abort();operation=null;cancel.hidden=true;chooser.disabled=false;}
  function dispose(){stop();textArea.removeEventListener('input',changed);window.removeEventListener('pagehide',dispose);}
  window.addEventListener('pagehide',dispose);
  cancel.addEventListener('click',()=>{stop();show('A felismerést megszakítottad. A tételsorokat tovább szerkesztheted.');});
  container.querySelector('#append-photo').addEventListener('click',()=>{
    textArea.value+=`${textArea.value&&!textArea.value.endsWith('\n')?'\n':''}${preview.value}`;
    textArea.dispatchEvent(new Event('input',{bubbles:true}));
    preview.value='';pending.hidden=true;show('A felismert sorokat hozzáfűztük. Ellenőrizd őket az előkészítés előtt.');textArea.focus();
  });
  chooser.addEventListener('change',async()=>{
    const file=chooser.files?.[0];if(!file)return;
    stop();
    chooser.value='';
    if(!file.size || (file.type&&!file.type.startsWith('image/'))){
      show('Ez a fájl nem olvasható képként. Válassz JPG- vagy PNG-fotót, vagy írd be a sorokat.');return;
    }
    if(file.size>20*1024*1024){show('A fotó nagyobb 20 MB-nál. Válassz kisebb képet, vagy írd be a sorokat.');return;}
    const controller=new AbortController();
    operation=controller;
    const initial=textArea.value,version=edits;
    chooser.disabled=true;cancel.hidden=false;
    show('A magyar szövegfelismerő indul…');
    try{
      let percent=-1;
      const text=await recognizePhoto(container,file,controller.signal,value=>{
        const next=Math.floor(value*10)*10;
        if(next!==percent&&operation===controller){percent=next;show(`Szövegfelismerés · ${percent}%`);}
      });
      if(operation!==controller)return;
      if(!text){show('A fotón nem találtunk olvasható szöveget. Válassz élesebb képet, vagy írd be a sorokat.');return;}
      if(!initial&&!textArea.value&&edits===version&&pending.hidden){
        textArea.value=text;textArea.dispatchEvent(new Event('input',{bubbles:true}));
        show('A szöveg beolvasva. Javítsd a sorokat, majd válaszd a „Sorok előkészítése” gombot.');
      }else{
        preview.value+=(preview.value?'\n':'')+text;pending.hidden=false;
        show('A beírt sorok megmaradtak. Ellenőrizd az új szöveget, és ha kell, fűzd hozzá.');
      }
    }catch(error){
      if(operation===controller)show(error instanceof UnreadablePhoto?'Ezt a képformátumot a böngésző nem tudta megnyitni. Válassz JPG- vagy PNG-fotót, vagy írd be a sorokat.':'A szövegfelismerő nem elérhető. Próbáld újra, vagy írd be a tételsorokat.');
    }finally{if(operation===controller)stop();}
  });
  return dispose;
}
