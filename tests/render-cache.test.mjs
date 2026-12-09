import test from 'node:test';
import assert from 'node:assert/strict';
import {installHarness,mountedOperations} from './scene-harness.mjs';
import {LEGACY_FORMAL_INDEX} from '../dist/js/levels.js';
import {GameModel} from '../dist/js/model.js';

const harness=installHarness();
await import('../dist/js/main.js');
await new Promise(resolve=>setImmediate(resolve));
const game=window.jadeDebug.game,C=window.jadeDebug.Core;
game.audio.enabled=false;

test('the final bracelet removal clears every fixed clasp before victory on every level',()=>{
 let checkedBackgroundRods=0;
 // Exercise the authoritative lifecycle for every configured level without
 // constructing 110 full Laya scenes.
 for(let index=0;index<C.levels.length;index++){
  const state=C.make(index),model=Object.create(GameModel.prototype),last=state.rings[state.rings.length-1];
  model.state=state;
  for(const ring of state.rings)if(ring.id!==last.id)ring.life='removed';
  last.life='active';C.update(state);
  assert.equal(model.cleared,false,'level '+(index+1)+' must not clear while its final bracelet remains');
  for(const rod of state.rods.filter(z=>z.kind==='b')){
   checkedBackgroundRods++;
   assert.equal(C.exists(state,rod),rod.targets.includes(last.id),'level '+(index+1)+' '+rod.id+' exists only while a target bracelet survives');
  }
  last.life='removed';C.update(state);
  assert.equal(model.cleared,true,'level '+(index+1)+' clears only after every rod is inactive');
  assert.ok(state.rods.every(rod=>!C.exists(state,rod)),'level '+(index+1)+' has no active clasp after the final bracelet is removed');
 }
 assert.ok(checkedBackgroundRods>0,'campaign must include background fixed clasps');

 // Verify the actual Laya render tree on a level that contains background clasps.
 const renderIndex=C.levels.findIndex(level=>level.links.some(link=>link[0]==='b'));
 assert.ok(renderIndex>=0,'a level with background fixed clasps must exist');
 const previousUnlocked=game.save.data.unlocked;
 game.save.data.unlocked=C.levels.length-1;
 try{
  game.load(renderIndex,true);
  const model=game.model,state=model.state,board=game.board;
  assert.equal(state.index,renderIndex,'renderer regression must load the intended level');
  const last=state.rings[state.rings.length-1];
  for(const ring of state.rings)if(ring.id!==last.id)ring.life='removed';
  last.life='active';C.update(state);board.draw(state);
  assert.equal(model.cleared,false,'renderer sample must not clear while its final bracelet remains');
  assert.equal(board.fixedRods.parent,board.space,'fixed clasps live in their own shared render batch');
  assert.equal(board.fixedRods.cacheAs,'none','fixed clasp batch is rendered directly by LayaAir 3.4');
  assert.equal(board.fixedRods.numChildren,0,'background clasps must not create one child Sprite per rod');
  assert.equal(board.rods.cacheAs,'none','moving-rod batch is rendered directly by LayaAir 3.4');
  assert.equal(board.rods.graphics.ops.length,0,'the mounted-clasp layer delegates drawing to its batches');
  const survivingBackground=state.rods.filter(rod=>rod.kind==='b'&&C.exists(state,rod));
  assert.equal(board.fixedRods.visible,survivingBackground.length>0,'shared background batch follows surviving endpoint lifecycles');
  assert.equal(board.fixedRods.graphics.ops.filter(op=>op[0]==='mesh').length,survivingBackground.length,
   'each surviving background clasp keeps its own central anchor');
  assert.equal(board.fixedRods.graphics.ops.filter(op=>op[0]==='poly').length,survivingBackground.length*6,
   'each surviving background clasp keeps both complete end sleeves');
  assert.equal(board.fixedRods.graphics.ops.filter(op=>op[0]==='line').length,survivingBackground.length*10,
   'each surviving background clasp keeps its shaft and anchor detailing');
  const beforeFinal=C.clone(state);
  last.life='removed';C.update(state);board.release(beforeFinal,state,[last.id]);board.draw(state);
  assert.equal(model.cleared,true,'renderer sample clears after its final bracelet is removed');
  assert.equal(board.fixedRods.visible,false,'no background clasp remains visible after the final bracelet is removed');
  assert.equal(board.fixedRods.graphics.ops.length,0,'the shared background clasp batch is fully cleared');
  assert.equal(board.hasVisibleFixedRods,false,'renderer has no visible background clasp');
  board.fixedRods.visible=true;game.modalOpen=false;game.win();
  assert.equal(game.modalOpen,false,'victory must wait while any fixed clasp remains visible');
  board.fixedRods.visible=false;
 }finally{
  game.save.data.unlocked=previousUnlocked;
  game.home();
 }
});
test('the last action clears mounted clasps whether it removes one, two or three bracelets',()=>{
 const index=C.levels.findIndex(level=>new Set(level.links.filter(link=>link[0]==='m').map(link=>link[1])).size>=3);
 assert.ok(index>=0,'a level with at least three distinct mounted clasp owners must exist');
 const previousUnlocked=game.save.data.unlocked;
 game.save.data.unlocked=C.levels.length-1;
 try{
 for(const lastCount of [1,2,3]){
  game.load(index,true);
  const model=game.model,state=model.state,board=game.board;
  const lastIds=[...new Set(state.rods.filter(rod=>rod.kind==='m').map(rod=>rod.owner))].slice(0,lastCount);
  assert.equal(lastIds.length,lastCount,'sample has '+lastCount+' mounted clasp owners');
  for(const ring of state.rings)ring.life=lastIds.includes(ring.id)?'active':'removed';
  C.update(state);board.draw(state);
  assert.equal(model.cleared,false);
  assert.equal(board.rods.visible,true,'mounted clasp batch must render before the last move');
  assert.ok(mountedOperations(board).length>0,'live mounted clasps must be drawn');
  const before=C.clone(state);
  for(const ring of state.rings)ring.life='removed';
  C.update(state);
  board.release(before,state,lastIds);
  board.draw(state);
  assert.equal(model.cleared,true,'the final '+lastCount+' bracelet removal clears the model');
  assert.equal(board.rods.visible,false,'mounted clasp batch must disappear immediately');
  assert.equal(board.rods.cacheAs,'none','no bitmap cache may survive victory');
  assert.equal(mountedOperations(board).length,0,'no mounted clasp drawing commands survive');
  assert.ok(board.rods.children.every(layer=>!layer.visible),'every empty batch hides its last WebGL mesh');
  assert.equal(board.hasVisibleClaspLayer,false,'no clasp layer is still visible');
  assert.equal(board.ghosts.length,lastCount,'each departing bracelet keeps its fading ghost');
  for(let frame=0;frame<80;frame++)harness.tick();
  assert.equal(board.ghosts.length,0,'all departing clasps finish fading');
  assert.equal(board.effects.numChildren,0,'no clasp ghost remains underneath victory');
  assert.equal(game.modalCard?.name,'victory-card','victory waits for the cleanup');
 }
 }finally{
  game.save.data.unlocked=previousUnlocked;
  game.home();
 }
});
test('54-ring board keeps its jade and clasp draw commands stable across unchanged frames',()=>{
 game.load(LEGACY_FORMAL_INDEX,true);
 const b=game.board,s=game.model.state;
 assert.equal(s.rings.length,54);
 assert.equal(b.rods.cacheAs,'none','static mounted-clasp batch is drawn directly');
 assert.equal(b.fixedRods.numChildren,0,'background clasps share one batch with no per-rod display objects');
 assert.ok([...b.rings.values()].every(x=>x.body.cacheAs==='none'));
 const snapshot=()=>b.rods.children.map(layer=>layer.graphics.ops);
 const rebuilt=before=>snapshot().filter((ops,i)=>ops!==before[i]).length;
 const rods=snapshot(),fx=b.effects;
 assert.ok(rods.length>2,'large boards have several mounted-clasp batches');
 for(let i=0;i<5;i++)b.draw(s);
 assert.equal(rebuilt(rods),0,'unchanged physics and camera must not rebuild rods');
 assert.equal(b.effects,fx,'effects root must survive every draw');
 assert.equal(fx.numChildren,0,'no leftover ghost sprites in a steady frame');
 b.zoomTo(b.fitZoom*2,{x:360,y:500});
 assert.ok(rebuilt(rods)>0,'camera change must re-cull and rebuild clasps');
 const afterZoom=snapshot();
 b.draw(s);assert.equal(rebuilt(afterZoom),0);
 C.request(s,'1A',.5);b.draw(s);
 assert.ok(rebuilt(afterZoom)>0&&rebuilt(afterZoom)<afterZoom.length,
  'rotating one ring only redraws affected clasp batches');
 // An active collision highlight must be fully cleared after expiration.
 b.blocked={kind:'captive',rod:'L3',target:'1C',text:'blocked'};
 b.blockedRing='1A';b.blockUntil=performance.now()+300;
 b.draw(s);assert.ok(b.rings.get('1A').halo.graphics.ops.length);
 const hot=snapshot();b.blockUntil=performance.now()-1;b.draw(s);
 assert.equal(rebuilt(hot),2,'expiration refreshes only the highlighted shaft and ornament batch');
 assert.equal(b.rings.get('1A').halo.visible,false);
 game.home();
});
test('receiver alignment refreshes the sleeve even when the receiver owns no mounted clasp',()=>{
 game.load(LEGACY_FORMAL_INDEX,true);
 const {board,model:{state}}=game;
 const rod=state.rods.find(z=>z.kind==='m'&&
  !state.rods.some(other=>other.kind==='m'&&(other.owner===z.targets[0]||
   other.targets[0]===z.targets[0]&&state.states[other.id][0]==='aligned')));
 assert.ok(rod,'the fixture has a latched receiver with a stationary clasp');
 const sleeveOutlineCount=()=>mountedOperations(board).filter(op=>op[0]==='poly'&&op[5]==='#3b8779').length;
 const count=sleeveOutlineCount(),receiver=C.ring(state,rod.targets[0]);
 receiver.a=C.angle(receiver,C.pose(state,rod).q);
 C.update(state);board.draw(state);
 assert.equal(state.states[rod.id][0],'aligned');
 assert.ok(sleeveOutlineCount()>count,'the stationary sleeve changes to its aligned color');
 game.home();
});
