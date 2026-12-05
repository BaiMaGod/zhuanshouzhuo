import ImportedCore from './core.js';
import {hintReleases} from './generated/hint-releases.js';
import {FORMAL_INDEX} from './levels.js';
import solutions from './solutions.js';
import type {Action,CoreAPI,HintGraph,HintNode,HintStage,State} from './types.js';
const C=ImportedCore as unknown as CoreAPI;
const EPS=.6;
type Motion={id:string;from:number;done:number};
type VerifiedRoute={actions:readonly Action[];releases:Readonly<Record<number,readonly string[]>>};
// Immutable DAG metadata is stored on each level, never recomputed for a hint.
export class HintGraphRuntime {
 readonly graph:HintGraph;
 private nodes=new Map<string,HintNode>();
 private dependents=new Map<string,string[]>();
 private remaining=new Map<string,number>();
 private removed=new Set<string>();
 private rods=new Map<string,State['rods'][number]>();
 private stagesByRing=new Map<string,number[]>();
 private verified?:VerifiedRoute;
 private cursor=0;
 constructor(index:number,state:State,savedCursor=0){
  const graph=C.levels[index].hintGraph;
  if(!graph)throw Error('Missing level hint graph '+index);
  this.graph=graph;
  for(const ring of state.rings)if(ring.life==='removed')this.removed.add(ring.id);
  for(const rod of state.rods)this.rods.set(rod.id,rod);
  if(graph.kind==='dependency'){
   for(const n of graph.nodes){
    this.nodes.set(n.id,n);
    this.remaining.set(n.id,n.requires.filter(id=>!this.removed.has(id)).length);
    for(const req of n.requires){
     const list=this.dependents.get(req)||[];
     list.push(n.id);this.dependents.set(req,list);
    }
   }
   this.advance(state);
  }else{
   this.cursor=Number.isInteger(savedCursor)?Math.max(0,Math.min(savedCursor,graph.stages.length)):0;
   const releases=hintReleases[index-FORMAL_INDEX+1];
   if(releases){
    this.verified={actions:solutions[index] as Action[],releases};
    // Older saves may have crossed an alignment without the expected releases.
    for(let i=0;i<this.cursor;i++)if(this.missingReleases(i).length){this.cursor=i;break}
   }
   graph.stages.forEach((stage,i)=>{
    if(!stage.releaseId)return;
    const list=this.stagesByRing.get(stage.ringId)||[];list.push(i);this.stagesByRing.set(stage.ringId,list);
    // A checkpoint is only a hint. Live held constraints remain authoritative.
    if(i<this.cursor&&!this.satisfied(state,stage))this.cursor=i;
   });
   this.advance(state);
  }
 }
 get progress():number{return this.graph.kind==='stages'?this.cursor:0}
 private missingReleases(index=this.cursor):readonly string[]{
  return this.verified?.releases[index]?.filter(id=>!this.removed.has(id))||[];
 }
 private goal(state:State,stage:HintStage):number{
  const rod=stage.claspId?this.rods.get(stage.claspId):null,ring=C.ring(state,stage.ringId);
  const end=rod?C.endpoints(state,rod).find(e=>e.id===stage.ringId):null;
  return ring&&end?C.angle(ring,end.p):stage.targetAngle;
 }
 private satisfied(state:State,stage:HintStage):boolean{
  const ring=C.ring(state,stage.ringId);
  if(!ring||ring.life==='removed'||stage.releaseId&&C.ring(state,stage.releaseId)?.life==='removed')return true;
  const rod=stage.claspId?this.rods.get(stage.claspId):null;
  if(rod){
   if(!C.exists(state,rod))return true;
   const i=C.endpoints(state,rod).findIndex(e=>e.id===ring.id);
   return i>=0&&state.states[rod.id]?.[i]==='aligned';
  }
  return Math.abs(C.diff(ring.a,stage.targetAngle))<=EPS;
 }
 private advance(state:State):void{
  if(this.graph.kind==='dependency'){
   while(this.cursor<this.graph.order.length&&this.removed.has(this.graph.order[this.cursor]))this.cursor++;
  }else{
   while(this.cursor<this.graph.stages.length){
    const stage=this.graph.stages[this.cursor],ring=C.ring(state,stage.ringId);
    // Reaching the angle from the other side can leave a release pending.
    if(this.missingReleases().length)break;
    if(stage.releaseId?this.satisfied(state,stage):!ring||ring.life==='removed'||Math.abs(C.diff(ring.a,stage.targetAngle))<=EPS)this.cursor++;
    else break;
   }
  }
 }
 private crossed(from:number,done:number,target:number):boolean{
  if(Math.abs(done)<.001)return false;
  const along=done>0?C.norm(target-from):C.norm(from-target);
  return along<=Math.abs(done)+EPS;
 }
 observe(state:State,removed:string[]=[],motion?:Motion):void{
  for(const id of removed){
   if(this.removed.has(id))continue;
   this.removed.add(id);
   for(const dependent of this.dependents.get(id)||[])this.remaining.set(dependent,Math.max(0,(this.remaining.get(dependent)||0)-1));
  }
  if(this.graph.kind==='stages'&&motion&&this.stagesByRing.size){
   for(const i of this.stagesByRing.get(motion.id)||[]){
    if(i>=this.cursor)break;
    if(!this.satisfied(state,this.graph.stages[i])){this.cursor=i;break}
   }
  }else if(this.graph.kind==='stages'&&motion&&this.cursor<this.graph.stages.length){
   const current=this.graph.stages[this.cursor];
   // Manual reversal of the last completed stage invalidates that checkpoint.
   if(current.ringId!==motion.id)for(let i=this.cursor-1;i>=0;i--){
    const prev=this.graph.stages[i];
    if(prev.ringId!==motion.id)continue;
    const ring=C.ring(state,motion.id);
    // A later rotation can undo an alignment, but cannot undo a release.
    if(!this.verified?.releases[i]?.length&&ring?.life==='active'&&Math.abs(C.diff(ring.a,prev.targetAngle))>EPS)this.cursor=i;
    break;
   }
   const goal=this.graph.stages[this.cursor];
   if(goal?.ringId===motion.id&&!this.missingReleases().length&&this.crossed(motion.from,motion.done,goal.targetAngle))this.cursor++;
  }
  this.advance(state);
 }
 private chooseDelta(state:State,id:string,goal:number):number{
  const ring=C.ring(state,id);if(!ring)return 0;
  const short=C.diff(goal,ring.a);
  if(Math.abs(short)<.001)return 0;
  // Two collision steps per direction, never a full-board DFS or route replay.
  const probe=Math.sign(short)*Math.min(.5,Math.abs(short));
  const first=C.request(C.clone(state),id,probe);
  if(!first.blocked||Math.abs(first.done)>=Math.abs(probe)-.01)return short;
  const other=C.request(C.clone(state),id,-probe);
  return !other.blocked||Math.abs(other.done)>=Math.abs(probe)-.01?(short>0?short-360:short+360):0;
 }
 private verifiedHint(state:State,stage:HintStage,reference:Action):Action|null{
  const missing=this.missingReleases();
  const ring=C.ring(state,stage.ringId);
  if(ring?.life==='active'){
   const direction=Math.sign(reference.delta),short=C.diff(stage.targetAngle,ring.a);
   const along=direction*C.norm(direction*(stage.targetAngle-ring.a));
   const nearGoal=Math.abs(short)<=EPS;
   const action={id:ring.id,rod:stage.claspId||'',targetAngle:stage.targetAngle};
   if(Math.abs(short)>.001&&(!nearGoal||!missing.length)&&Math.abs(along)<=Math.abs(reference.delta)+EPS){
    const probe=direction*Math.min(.5,Math.abs(along));
    if(!C.request(C.clone(state),ring.id,probe).blocked)return {...action,delta:along};
   }
   // A partial or older run can place the ring beyond the waypoint. With
   // pending releases, try the full verified direction before the short arc.
   const directed=nearGoal&&Math.abs(along)<=EPS?along+direction*360:along;
   const attempts=missing.length&&!nearGoal?[directed,short]:[short,directed];
   for(const delta of new Set(attempts)){
    if(Math.abs(delta)<.001)continue;
    const result=C.request(C.clone(state),ring.id,delta);
    if(!result.blocked&&Math.abs(result.done)>.001&&
       (!missing.length||result.removed.some(id=>missing.includes(id))))return {...action,delta:result.done};
   }
  }
  return missing.length?this.releaseHint(state,missing):null;
 }
 private releaseHint(state:State,missing:readonly string[]):Action|null{
  const nearby=new Set(missing);
  for(const rod of state.rods){
   if(!C.exists(state,rod)||(!missing.includes(rod.owner||'')&&!rod.targets.some(id=>missing.includes(id))))continue;
   if(rod.owner)nearby.add(rod.owner);
   for(const id of rod.targets)nearby.add(id);
  }
  const candidates=C.candidates(state).filter(a=>nearby.has(a.id))
   .sort((a,b)=>Math.abs(a.delta)-Math.abs(b.delta));
  let release:Action|null=null;
  for(const action of candidates.slice(0,12)){
   const result=C.request(C.clone(state),action.id,action.delta);
   if(result.blocked||!result.removed.length||Math.abs(result.done)<.001)continue;
   const hint={...action,delta:result.done};
   if(result.removed.some(id=>missing.includes(id)))return hint;
   release??=hint;
  }
  return release;
 }
 next(state:State):Action|null{
  this.advance(state);
  if(this.graph.kind==='dependency'){
   const id=this.graph.order[this.cursor],n=id?this.nodes.get(id):null;
   if(!n||(this.remaining.get(id)||0)>0)return null;
   const ring=C.ring(state,id),rod=n.claspId?this.rods.get(n.claspId):null;
   if(!ring||ring.life!=='active'||!rod||!C.exists(state,rod))return null;
   const point=C.endpoints(state,rod).find(e=>e.id===id)?.p;
   if(!point)return null;
   const delta=this.chooseDelta(state,id,C.angle(ring,point));
   return Math.abs(delta)>.001?{id,delta,rod:rod.id}:null;
  }
  const stage=this.graph.stages[this.cursor];if(!stage)return null;
  if(this.verified)return this.verifiedHint(state,stage,this.verified.actions[this.cursor]);
  const ring=C.ring(state,stage.ringId);if(!ring||ring.life!=='active')return null;
  const goal=this.goal(state,stage),delta=this.chooseDelta(state,ring.id,goal);
  return Math.abs(delta)>.001?{id:ring.id,delta,rod:stage.claspId||'',targetAngle:goal}:null;
 }
}
