import test from 'node:test';
import assert from 'node:assert/strict';
import {installHarness} from './scene-harness.mjs';
import {debugHintEnabled} from '../dist/js/web-shell.js';
import {FORMAL_INDEX} from '../dist/js/levels.js';
const h=installHarness();
await import('../dist/js/main.js');await new Promise(r=>setImmediate(r));
const normal=globalThis.jadeDebug.game,C=globalThis.jadeDebug.Core;
globalThis.location.search='?debug=1';
await import('../dist/js/main.js?auto-hint');await new Promise(r=>setImmediate(r));
const g=globalThis.jadeDebug.game;
g.audio.enabled=false;
const nextLevelButton=game=>game.scene.children.find(node=>node.name==='button:debug-next-level');
test('automatic hint requires explicit debug=1 and is safe without Web globals',()=>{
 for(const query of ['', '?debug=0', '?debug=false', '?debug', '?other=1']){
  globalThis.location.search=query;assert.equal(debugHintEnabled(),false,query);
 }
 globalThis.location.search='?level=2&debug=1';assert.equal(debugHintEnabled(),true);
 const location=globalThis.location;delete globalThis.location;
 assert.equal(debugHintEnabled(),false);globalThis.location=location;
 assert.equal(normal.debugMode,false);assert.equal(g.debugMode,true);
});
test('normal hint leaves angles, steps and lifecycle unchanged',async()=>{
 normal.load(10,true);const before=C.clone(normal.model.state);
 await normal.hint();for(let i=0;i<200;i++)h.tick();
 assert.deepEqual(normal.model.state,before);assert.ok(normal.guide?.action);
 normal.home();
});
test('debug hand follows legal frame-by-frame rotation and counts one action',async()=>{
 g.load(10,true);const action=g.model.hints.next(g.model.state);
 const expected=C.clone(g.model.state);C.request(expected,action.id,action.delta);
 const angles=[],hands=[],perform=g.perform.bind(g);
 g.perform=(id,delta)=>{const result=perform(id,delta);angles.push(C.ring(g.model.state,id).a);return result};
 const pending=g.hint(),guide=g.guide;
 assert.equal(g.busy,true);assert.equal(g.model.state.steps,1);
 assert.equal(guide.followRotation,true);assert.equal(g.hintLeft,1);
 const draw=guide.draw.bind(guide);
 guide.draw=(state,now,dragging)=>{draw(state,now,dragging);if(guide.hand.visible){
  const ring=C.ring(state,action.id),p=g.board.toScreen(C.point(ring,ring.a));
  hands.push([guide.hand.x-(p.x-g.board.rect.x),guide.hand.y-(p.y-g.board.rect.y)]);
 }};
 await g.hint();assert.equal(g.model.state.steps,1,'repeated click cannot start another turn');
 await pending;g.perform=perform;
 assert.ok(angles.length>2);assert.ok(hands.length>2);
 assert.ok(hands.every(([x,y])=>Math.abs(x)<1e-7&&Math.abs(y)<1e-7),'hand stays on the moving gap');
 assert.deepEqual(g.model.state.rings.map(r=>r.life),expected.rings.map(r=>r.life));
 assert.ok(g.model.state.rings.every((r,i)=>Math.abs(C.diff(r.a,expected.rings[i].a))<.3));
 assert.equal(g.model.state.steps,1);assert.equal(g.busy,false);assert.equal(g.guide,null);
 assert.equal(g.save.readRun(10).state.steps,1);
});
test('debug hint handles held alignment stages and teaching release',async()=>{
 const index=C.levels.findIndex((l,i)=>i>=11&&l.hintGraph?.kind==='stages');assert.ok(index>=11);
 g.load(index,true);const a=g.model.hints.next(g.model.state),expected=C.clone(g.model.state);
 C.request(expected,a.id,a.delta);await g.hint();
 assert.ok(g.model.state.rings.every((r,i)=>r.life===expected.rings[i].life&&Math.abs(C.diff(r.a,expected.rings[i].a))<.3));
 assert.equal(g.model.state.steps,1);
 g.load(0);await g.hint();h.tick();
 assert.equal(g.model.cleared,true);assert.equal(g.model.state.steps,1);assert.equal(g.guide,null);
});
test('第145关的普通提示保留第三步方向，旧盘面可用调试提示继续',async()=>{
 const index=FORMAL_INDEX+144;
 const remaining=()=>g.model.state.rings.filter(r=>r.life==='active').length;
 g.load(index,true);
 await g.hint();
 await g.hint();
 assert.equal(remaining(),144);
 const expected=g.model.hints.next(g.model.state);
 assert.equal(expected.id,'R113');
 assert.ok(expected.delta<0);
 // Restore a copy of the same position with a normal-mode hint available.
 normal.save.writeRun(index,g.model.state,1,0,g.model.hints.progress);
 normal.load(index);
 const before=C.clone(normal.model.state);
 await normal.hint();
 assert.deepEqual(normal.guide?.action,expected);
 assert.deepEqual(normal.model.state,before);
 normal.home();

 // Recreate the old third hint's clockwise half turn, then reload its save.
 g.model.begin();
 for(let delta=180;delta>.001;){
  const result=g.model.turn('R113',Math.min(delta,2.4));
  assert.equal(result.blocked,null);
  assert.ok(result.done>.001);
  delta-=result.done;
 }
 assert.equal(remaining(),144);
 const oldState=C.clone(g.model.state);
 g.save.writeRun(index,oldState,1,0,2);
 g.load(index);
 g.model.resetHint(g.model.hints.graph.stages.length);
 assert.equal(g.model.hints.progress,2);
 await g.hint();
 assert.equal(remaining(),140);
 assert.equal(g.model.hints.next(g.model.state)?.id,'R068');

 // Stopping slightly past the expected angle still requires the releases.
 g.home();
 g.save.writeRun(index,oldState,1,0,2);
 g.load(index);
 g.model.turn('R113',1.35);
 assert.equal(remaining(),144);
 assert.ok(g.model.hints.next(g.model.state).delta<-300);
 await g.hint();
 assert.equal(remaining(),140);
 g.home();
});
test('cancel and scene changes stop debug motion without changing the next board',async()=>{
 g.load(10,true);const pending=g.hint();assert.equal(g.busy,true);
 g.cancel();const before=C.clone(g.model.state);await pending;
 assert.deepEqual(g.model.state,before);assert.equal(g.busy,false);assert.equal(g.guide,null);
 g.load(10,true);const next=g.hint();g.load(11,true);
 const newState=C.clone(g.model.state);await next;
 assert.deepEqual(g.model.state,newState);assert.equal(g.model.state.steps,0);assert.equal(g.busy,false);
});
test('Debug 局内允许直接跳关，恢复下一关存档并结束旧关代转',async()=>{
 const first=FORMAL_INDEX;
 g.load(first+1,true);
 const action=g.model.hints.next(g.model.state);
 g.model.begin();
 g.model.turn(action.id,action.delta);
 g.persistRun();
 const nextState=C.clone(g.model.state);
 const records=C.clone(g.save.data.records);

 g.load(first,true);
 const next=nextLevelButton(g);
 assert.equal(next.label.text,'下一关');
 const pending=g.hint();
 assert.equal(g.busy,true);
 next.click();
 assert.equal(g.model.index,first+1);
 await pending;
 assert.deepEqual(g.model.state,nextState);
 assert.deepEqual(g.save.data.records,records);
 assert.equal(g.busy,false);
 g.home();
});
test('Debug 跳关可以从教学进入正式关，最后一关和普通局内隐藏按钮',()=>{
 g.load(FORMAL_INDEX-2);
 nextLevelButton(g).click();
 assert.equal(g.model.index,FORMAL_INDEX-1);
 nextLevelButton(g).click();
 assert.equal(g.model.index,FORMAL_INDEX);
 g.load(C.levels.length-1,true);
 assert.equal(nextLevelButton(g),undefined);
 normal.load(FORMAL_INDEX,true);
 assert.equal(nextLevelButton(normal),undefined);
 g.home();
 normal.home();
});
test('debug mode retains collision checks and stops a blocked action',async()=>{
 g.load(10,true);const a=g.model.hints.next(g.model.state),original=g.model.turn.bind(g.model);
 let calls=0;g.model.turn=()=>{calls++;return{done:0,removed:[],blocked:{kind:'ring',rod:a.rod,target:a.id,text:'blocked'}}};
 await g.hint();g.model.turn=original;
 assert.equal(calls,1);assert.equal(g.busy,false);assert.equal(g.guide,null);assert.equal(g.board.blockedRing,a.id);
});
test('debug tools are unlimited at positive or exhausted quotas and preserve normal quotas on reload',async()=>{
 for(const quota of [1,0]){
  g.load(11,true);g.hintLeft=quota;g.eraseLeft=0;if(quota)g.save.claim(11,'erase');g.sync();
  assert.equal(g.hintButton.label.text,'提示 ×'+quota);assert.equal(g.eraseButton.label.text,'消除 ×'+quota);
  assert.equal(g.hintButton.alpha,1);assert.equal(g.eraseButton.alpha,1);
  for(let i=0;i<2;i++){
   const steps=g.model.state.steps;await g.hint();
   assert.equal(g.model.state.steps,steps+1,'each debug hint still performs one real turn');
   assert.equal(g.hintLeft,quota);
  }
  for(let i=0;i<2;i++){
   g.toggleErase();assert.equal(g.eraseMode,true,'exhausted quotas must not block target selection');
   const id=g.model.state.rings.find(r=>r.life==='active').id;
   g.chooseEraseTarget(id);assert.equal(g.modalOpen,true);
   g.modalCard.children.find(n=>n.label?.text==='确认消除').click();
   assert.equal(C.ring(g.model.state,id).life,'removed');assert.equal(g.toolLeft('erase'),quota);
   for(let frame=0;frame<50;frame++)h.tick();
  }
  const saved=g.save.readRun(11);assert.equal(saved.hint,quota);assert.equal(saved.erase,0);
  g.home();g.load(11);assert.equal(g.hintLeft,quota);assert.equal(g.toolLeft('erase'),quota);
  assert.equal(g.hintButton.label.text,'提示 ×'+quota);assert.equal(g.eraseButton.label.text,'消除 ×'+quota);
  g.home();normal.save=new (g.save.constructor)();normal.load(11);
  assert.equal(normal.hintButton.label.text,'提示 ×'+quota);assert.equal(normal.eraseButton.label.text,'消除 ×'+quota);
  if(quota===0){
   const before=C.clone(normal.model.state);await normal.hint();normal.toggleErase();
   normal.eraseRing(normal.model.state.rings.find(r=>r.life==='active').id);
   assert.deepEqual(normal.model.state,before);assert.equal(normal.eraseMode,false);
  }
  normal.home();
 }
});
