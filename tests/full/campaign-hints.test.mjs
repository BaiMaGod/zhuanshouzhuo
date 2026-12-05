import test from 'node:test';
import assert from 'node:assert/strict';
import {Core as C,GameModel} from '../../dist/js/model.js';
import {FORMAL_INDEX,FORMAL_COUNT} from '../../dist/js/levels.js';
import solutions from '../../dist/js/solutions.js';

for(let number=1;number<=FORMAL_COUNT;number++)test('第'+number+'关可按正式提示完整清盘',()=>{
 const index=FORMAL_INDEX+number-1,model=new GameModel(index);
 const maxTurns=solutions[index].length*2;
 for(let i=0;i<maxTurns&&!model.cleared;i++){
  const action=model.hints.next(model.state);
  const at='第'+number+'关第'+(i+1)+'次提示';
  assert.ok(action,at+'返回空');
  model.begin();
  let remaining=action.delta;
  while(Math.abs(remaining)>.001){
   const amount=Math.sign(remaining)*Math.min(2.4,Math.abs(remaining));
   const result=model.turn(action.id,amount);
   assert.equal(result.blocked,null,at+'遇到碰撞');
   assert.ok(Math.abs(result.done)>.001,at+'没有转动玉镯');
   remaining-=result.done;
   if(C.ring(model.state,action.id).life==='removed')break;
   if(result.bursts?.some(event=>event.targetIds.length))break;
   if(model.state.events.some(event=>event.kind==='link-chain'&&result.removed.includes(event.source)&&event.targetIds.length))break;
  }
 }
 assert.ok(model.cleared,'第'+number+'关仍有残留玉镯或锁扣');
});
