import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareReceiptRows } from '../demo/receipt-import.mjs';
import { createState, stockAt } from '../src/domain/inventory.mjs';
import { WarehouseStore } from '../src/application/store.mjs';

test('pasted and OCR text proposes exact catalog identities and verified units, preserving unrecognized rows',()=>{
  const catalog=[
    {id:'p',sourceCode:'521',name:'Pepsi 0,25',units:{db:1}},
    {id:'k',name:'Krumpli',units:{kg:1}},
    {id:'b1',sourceCode:'134',name:'Bazsalikom',units:{kg:1}},
    {id:'b2',sourceCode:'187',name:'Bazsalikom',units:{kg:1}}
  ];
  const rows=prepareReceiptRows('521\t6\tdarab\n 521 Pepsi 0,25  6 db\n134;Bazsalikom;0,25;kg\nBazsalikom;2;kg\n521;Sör;5;db\nKrumpli;12;rekesz\nKétes fejléc',catalog);
  assert.deepEqual(rows.map(r=>[r.productId,r.documentQuantity,r.unit]),[
    ['p','6','db'],['p','6','db'],['b1','0.25','kg'],['','2',''],['','5',''],['k','12',''],['','','']
  ]);
  assert.equal(rows.at(-1).raw,'Kétes fejléc');
});

test('supplier note is posted once, records short and missing quantities, and keeps destinations independent',t=>{
  const state=createState();
  // A document saved by the previous release has no separate document-quantity fields.
  state.receipts.push({id:'old-001',supplier:'Régi szállító',document:'R-01',lines:[{productId:'water',quantity:2,baseQuantity:2,unit:'db',destination:'Fő raktár'}]});
  const store=new WarehouseStore({filename:':memory:',initialState:state});
  t.after(()=>store.close());
  const manager=store.user('test-manager');
  const action={type:'RECEIPT',supplier:'Új Partner',document:'S-100',lines:[
    {productId:'water',documentQuantity:3,quantity:2,unit:'karton',destination:'Fő raktár',checked:true,entryMethod:'import-reviewed'},
    {productId:'water',documentQuantity:4,quantity:0,unit:'db',destination:'Saloon',checked:true},
    {productId:'water',documentQuantity:5,quantity:5,unit:'db',destination:'Konyha',checked:true}
  ]};
  const command={id:'receipt-check-001',expectedRevision:0,action};
  const send=(action,id='validation-0001',expectedRevision=0)=>store.command(manager,{id,expectedRevision,action});
  assert.throws(()=>send({...action,supplier:'  REGI   SZÁLLÍTÓ ',document:' r-01 '}),/már bevételezted/);
  for(const fields of [{checked:false},{documentQuantity:null},{documentQuantity:0},{quantity:-1},{unit:'láda'},{entryMethod:'auto-booked'}]){
    assert.throws(()=>send({...action,lines:[action.lines[0],{...action.lines[1],...fields}]}));
    assert.equal(store.snapshot(manager).revision,0);
  }
  assert.throws(()=>store.command(store.user('test-receiver-6'),command),/raktárfelelős/);
  const posted=store.command(manager,command);
  assert.deepEqual(posted.state.receipts.at(-1).lines.map(l=>[l.documentBaseQuantity,l.baseQuantity]),[[18,12],[4,0],[5,5]]);
  assert.deepEqual(posted.state.receipts.at(-1).lines.map(l=>l.entryMethod),['import-reviewed','manual','manual']);
  for(const [at,delta] of [['Fő raktár',12],['Saloon',0],['Konyha',5]]){
    assert.equal(stockAt(posted.state,at,'water'),stockAt(state,at,'water')+delta);
  }
  const event=posted.state.history.at(-1);
  assert.equal(event.receiptId,posted.state.receipts.at(-1).id);
  assert.match(event.summary,/2 sor mennyiségi eltéréssel/);
  assert.equal(event.changes.length,2);
  assert.equal(store.command(manager,command).replayed,true);
  assert.throws(()=>send({...action,document:'  s-100 ',supplier:'ÚJ PARTNER'},'different-retry',1),/már bevételezted/);
  assert.equal(store.snapshot(manager).revision,1);
  const missing=send({...action,supplier:'Másik partner',lines:[action.lines[1]]},'other-supplier1',1);
  assert.deepEqual(missing.state.history.at(-1).changes,[]);
});
