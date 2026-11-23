import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createState, transition, bottleReferences, bottleTrial, bottleCountQuantity } from '../src/domain/inventory.mjs';
import { WarehouseStore } from '../src/application/store.mjs';

const manager = {id:'test-manager',name:'Tesztfelelős',role:'manager',location:'Fő raktár'};
const receiver = {id:'test-receiver-6',name:'Tesztátvevő',role:'receiver',location:'Saloon'};
// Deliberately synthetic figures, never used to populate an operational reference.
const trial = {bottleType:'Próbapalack A',emptyGrams:250,fullGrams:890,volumeMl:800,knownMl:300,trialGrams:494,toleranceMl:5};
const action = {type:'BOTTLE_CALIBRATE',productId:'wine',trial};
const now = '2026-11-23T10:00:00.000Z';
const wine = state => state.products.find(p=>p.id==='wine');

test('only a valid partial-volume trial within the operator tolerance can authorize a bottle reference',()=>{
  const state=createState(), p=wine(state);
  const valid=bottleTrial(p,trial);
  assert.equal(valid.calculatedMl,305);
  assert.equal(valid.errorMl,5);
  assert.equal(valid.passes,true);
  assert.equal(bottleReferences(p)[0].example,true);
  for(const fields of [{knownMl:0},{knownMl:800},{trialGrams:890},{trialGrams:250},{toleranceMl:undefined},{toleranceMl:-1},{toleranceMl:800},{emptyGrams:0},{emptyGrams:891},{volumeMl:0},{bottleType:' '}]) {
    assert.throws(()=>transition(state,{...action,trial:{...trial,...fields}},manager,now));
  }
  assert.throws(()=>transition(state,{...action,trial:{...trial,toleranceMl:4.99,passes:true,calculatedMl:300}},manager,now),/meghaladja/);
  assert.throws(()=>transition(state,action,receiver,now),/raktárfelelős/);
  assert.throws(()=>transition(state,{...action,productId:'cola'},manager,now),/literben/);
  assert.equal(bottleTrial(p,{...trial,trialGrams:490,toleranceMl:0}).passes,true);
  assert.equal(wine(state).bottleCalibrations,undefined);
  assert.deepEqual(state.history,[]);
});

test('bottle selection stays product-specific, labelled examples cannot displace accepted trials, counts use base volume',()=>{
  const original=createState(), first=transition(original,action,manager,now);
  const reference=bottleReferences(wine(first))[0];
  assert.equal(reference.verifiedAt,now);
  assert.equal(reference.verifiedBy.id,manager.id);
  assert.equal(bottleCountQuantity(wine(first),reference.id,2,[494,250]),1.905);
  assert.throws(()=>bottleCountQuantity(wine(first),'example',1,[494]),/palacktípus/);
  assert.throws(()=>bottleCountQuantity(first.products.find(p=>p.id==='spirit'),reference.id,1,[]));
  const second=transition(first,{...action,trial:{...trial,bottleType:'Próbapalack B'}},manager,now);
  assert.equal(bottleReferences(wine(second)).length,2);
  const third=transition(second,{...action,trial:{...trial,bottleType:'  PRÓBAPALACK A  '}},manager,now);
  assert.equal(bottleReferences(wine(third)).length,2);
  assert.throws(()=>bottleCountQuantity(wine(third),reference.id,1,[494]));
  assert.equal(third.history[0].bottleCalibration.id,reference.id);
  assert.deepEqual(third.stocks,original.stocks);
  assert.deepEqual(third.history.map(h=>h.changes),[[],[],[]]);
  const decilitres={...wine(first),baseUnit:'dl',units:{dl:1}};
  assert.equal(bottleCountQuantity(decilitres,reference.id,2,[494]),19.05);
  assert.throws(()=>bottleCountQuantity({...decilitres,baseUnit:'db',units:{db:1}},reference.id,1,[]));
  for(const [closed,weights] of [[-1,[]],[1.5,[]],[1,[249]],[1,[891]],[1,[NaN]]]) {
    assert.throws(()=>bottleCountQuantity(wine(first),reference.id,closed,weights));
  }
});

test('accepted reference and measured trial survive SQLite reopen and idempotent replay without stock changes',()=>{
  const dir=mkdtempSync(join(tmpdir(),'raktar-bottle-')), filename=join(dir,'trial.sqlite');
  let store;
  try {
    store=new WarehouseStore({filename});
    const actor=store.user('test-manager'), before=store.snapshot(actor);
    const command={id:'calibrate-bottle-test-01',expectedRevision:before.revision,action};
    const first=store.command(actor,command);
    store.close();store=undefined;
    store=new WarehouseStore({filename});
    const replay=store.command(store.user('test-manager'),command);
    assert.equal(replay.replayed,true);
    assert.equal(replay.revision,first.revision);
    assert.equal(replay.state.history.length,before.state.history.length+1);
    assert.deepEqual(replay.state.stocks,before.state.stocks);
    assert.deepEqual(wine(replay.state).bottleCalibrations,wine(first.state).bottleCalibrations);
    assert.equal(wine(replay.state).bottleCalibrations[0].trialGrams,494);
  } finally {
    store?.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
