import C0 from './core.js';
import type {CoreAPI,State,Point,Ring,Block,FlameBurst} from './types.js';
import {JADE_NAMES,drawJade} from './jade.js';
import type {JadeName} from './jade.js';
import {JadePetals,FLAME_FLIGHT_MS} from './jade-petals.js';
import {BurstFire,BURST_FIRE_EXTENT} from './burst-fire.js';
import {trayFit} from './tray-layout.js';
import {TEACHING_COUNT} from './levels.js';
import {THEME} from './ui.js';
import {FEEDBACK,reducedMotion,easeOut,glint} from './feedback.js';
import {HeartLinks,CHAIN_MS} from './heart-links.js';
import {silkWrapPaths} from './silk-wrap.js';
const C=C0 as unknown as CoreAPI;
export interface Ghost {r:Ring;start:number;glow:Laya.Sprite|null;fiery:boolean}
interface FlameHit {id:string;at:number;point?:Point;burst?:FlameBurst}
interface SilkRelease {center:Point;at:number;phase:number}
interface RingView {material:JadeName;root:Laya.Sprite;body:Laya.Sprite;halo:Laya.Sprite;focus:Laya.Sprite;label:Laya.Text;shadow:Laya.Sprite;silk:Laya.Sprite|null;silkLayers:number;fire:BurstFire|null}
interface MountedBatch {indices:number[];shafts:Laya.Sprite;jewels:Laya.Sprite;key:string}
const MOUNTED_BATCH_SIZE=8;
const RELEASE_GLOW:Record<JadeName,string> = {
 amber:'252,210,72', peach:'253,179,158', celadon:'174,221,164',
 ice:'166,231,219', ivory:'255,244,207'
};
const HALF_GAP = Math.asin(C.GAP/(2*(C.R-C.BAND/2)))/C.D;
const SHADOW_SIZE=110;
function silkCommands(points:Point[],dx=0,dy=0):unknown[]{
 const commands:unknown[]=[];
 points.forEach((p,i)=>commands.push([i===0?'moveTo':'lineTo',p.x+dx,p.y+dy]));
 return commands;
}
function drawSilkWrap(g:Laya.Graphics,layers:number):void{
 g.clear();
 for(const points of silkWrapPaths(layers,C.R,C.BAND,C.GAP)){
  // Soft shadow, satin body and narrow specular line give the thread a raised
  // textile surface while leaving most of the original jade visible.
  g.drawPath(0,0,silkCommands(points,0,.8),undefined,{strokeStyle:'rgba(108,77,67,0.36)',lineWidth:5.0});
  g.drawPath(0,0,silkCommands(points),undefined,{strokeStyle:'rgba(230,201,181,0.98)',lineWidth:3.8});
  g.drawPath(0,0,silkCommands(points,-.2,-.4),undefined,{strokeStyle:'rgba(255,251,245,0.96)',lineWidth:1.1});
  g.drawPath(0,0,silkCommands(points,0,.55),undefined,{strokeStyle:'rgba(186,137,122,0.48)',lineWidth:.65});
  // Fine cross-grain glints make the satin read as woven silk at close zoom.
  const grain:unknown[]=[];
  for(let i=7;i<points.length-7;i+=8){
   const a=points[i-1],b=points[i+1],p=points[i],length=Math.max(.001,Math.hypot(b.x-a.x,b.y-a.y));
   const nx=-(b.y-a.y)/length,ny=(b.x-a.x)/length;
   grain.push(['moveTo',p.x-nx*1.05,p.y-ny*1.05],['lineTo',p.x+nx*1.05,p.y+ny*1.05]);
  }
  if(grain.length)g.drawPath(0,0,grain,undefined,{strokeStyle:'rgba(255,255,255,0.30)',lineWidth:.45});
  for(const end of [points[0],points[points.length-1]]){
   g.drawCircle(end.x,end.y,1.45,'rgba(194,157,132,0.82)');
   g.drawCircle(end.x-.25,end.y-.3,.55,'rgba(255,252,241,0.95)');
  }
 }
}
// The shadow texture has a transparent center and corners. Keep enough padding
// for linear sampling and draw only the annulus containing the soft shadow.
const shadowMesh=(()=>{
 const segments=24,vertices:number[]=[],uvs:number[]=[],indices:number[]=[];
 for(let i=0;i<segments;i++){
  for(const radius of [28,52]){
   const p=C.point({x:0,y:0},i*360/segments,radius);
   vertices.push(p.x,p.y);
   uvs.push(.5+p.x/SHADOW_SIZE,.5+p.y/SHADOW_SIZE);
  }
  const inner=i*2,next=(inner+2)%(segments*2);
  indices.push(inner,inner+1,next+1,inner,next+1,next);
 }
 return {vertices:new Float32Array(vertices),uvs:new Float32Array(uvs),indices:new Uint16Array(indices)};
})();

export class Board {
 viewport=new Laya.Sprite();root=new Laya.Sprite();space=new Laya.Sprite();rods=new Laya.Sprite();fixedRods=new Laya.Sprite();effects=new Laya.Sprite();
 private petals=new JadePetals(this.effects);
 private heartLinks=new HeartLinks();
 private flameHits:FlameHit[]=[];
 private silkReleases:SilkRelease[]=[];
 private flameClaspUntil=new Map<string,number>();
 private flameFlashes:{point:Point;at:number}[]=[];
 private flameBefore:State|null=null;
 private flameView:State|null=null;
 backdrop:Laya.Sprite|null=null;
 rings=new Map<string,RingView>();
 center:Point={x:0,y:0}; screen:Point;zoom=1;fitZoom=1;bounds={w:1,h:1};turn=0;selected:string|null=null;
 lastState:State|null=null;
 showLabels=true;
 private mountedBatches:MountedBatch[]=[];
 private highlightedRing:string|null=null;
 // Background double-ended clasps share one Graphics batch; rebuild only when
 // clasp state or the camera changes, instead of maintaining one Sprite per rod.
 private fixedRodsDrawKey='';
 private focusId:string|null=null;
 private traySize:{w:number;h:number}|undefined;
 hint:Point|null=null;blocked:Block|null=null;blockUntil=0;blockedRing:string|null=null;
 ghosts:Ghost[]=[];sparks:{x:number;y:number;start:number;seed:number;strength:number}[]=[];
 private flashes:{x:number;y:number;start:number}[]=[];
 private clearAt=-Infinity;private releaseAt=-Infinity;private streak=0;
 private quiet=reducedMotion();
 constructor(private parent:Laya.Sprite,public rect:{x:number;y:number;w:number;h:number}){
  this.screen={x:rect.x+rect.w/2,y:rect.y+rect.h/2};
  this.viewport.pos(rect.x,rect.y);this.viewport.size(rect.w,rect.h);this.viewport.scrollRect=new Laya.Rectangle(0,0,rect.w,rect.h);this.viewport.mouseEnabled=false;
  parent.addChild(this.viewport);this.viewport.addChild(this.root);this.root.addChild(this.space);
  this.rods.name='board-rods';this.rods.cacheAs='none';
  // Background fixed clasps use one independent Graphics batch. Their shared
  // batch is rebuilt only when endpoint lifecycle, clasp state or camera changes.
  this.fixedRods.name='board-fixed-rods';this.fixedRods.cacheAs='none';
  this.effects.name='board-effects';
  this.space.addChild(this.rods);this.space.addChild(this.fixedRods);this.space.addChild(this.effects);this.space.addChild(this.heartLinks);
  this.rods.zOrder=10;this.fixedRods.zOrder=11;this.effects.zOrder=20;this.root.mouseEnabled=false;
 }
 load(s:State,traySize?:{w:number;h:number}):void{
  if(traySize)this.traySize=traySize;
  this.lastState=null;this.highlightedRing=null;this.focusId=null;
  this.rods.visible=false;
  for(let i=this.rods.numChildren-1;i>=0;i--)this.rods.getChildAt(i).destroy(true);
  this.mountedBatches=[];
  const mounted=s.rods.flatMap((rod,i)=>rod.kind==='m'?[i]:[]);
  for(let i=0;i<mounted.length;i+=MOUNTED_BATCH_SIZE){
   const shafts=new Laya.Sprite(),jewels=new Laya.Sprite();
   shafts.visible=jewels.visible=false;
   shafts.mouseEnabled=jewels.mouseEnabled=false;
   this.mountedBatches.push({indices:mounted.slice(i,i+MOUNTED_BATCH_SIZE),shafts,jewels,key:''});
   this.rods.addChild(shafts);
  }
  // Mount ornaments stay above all shafts and sleeves, in original clasp order.
  for(const batch of this.mountedBatches)this.rods.addChild(batch.jewels);
  this.fixedRods.visible=false;this.fixedRods.graphics.clear();this.fixedRodsDrawKey='';
  // The bundled LayaAir 3.4 runtime accepts only 'bitmap' and 'none' for cacheAs.
  // Keep this scene live-rendered; the legacy 'normal' value does not enable caching.
  for(const v of this.rings.values())v.root.destroy(true);this.rings.clear();
  this.ghosts=[];this.sparks=[];this.flashes=[];this.silkReleases=[];this.clearAt=-Infinity;this.releaseAt=-Infinity;this.streak=0;
  this.flameHits=[];this.flameClaspUntil.clear();this.flameFlashes=[];this.flameBefore=null;this.flameView=null;
  this.quiet=reducedMotion();this.hint=null;this.blocked=null;this.blockedRing=null;this.blockUntil=0;
  this.effects.graphics.clear();
  this.petals.reset();
  for(let i=this.effects.numChildren-1;i>=0;i--)this.effects.getChildAt(i).destroy(true);
  const xs=s.rings.map(r=>r.x),ys=s.rings.map(r=>r.y);
  const dx=Math.max(...xs)-Math.min(...xs),dy=Math.max(...ys)-Math.min(...ys);
  this.center={x:(Math.min(...xs)+Math.max(...xs))/2,y:(Math.min(...ys)+Math.max(...ys))/2};
  this.turn=s.index>=TEACHING_COUNT?0:(dx+110)/(dy+110)>1.7&&this.rect.h/this.rect.w>1.3?90:0;
  const w=(this.turn?dy:dx)+116,h=(this.turn?dx:dy)+116;
  this.bounds={w,h};this.fitZoom=Math.min(this.rect.w/w,this.rect.h/h,3.4);
  if(s.index>=TEACHING_COUNT){
   if(!this.traySize)throw new Error('Formal layout requires the actual tray dimensions');
   this.fitZoom=Math.min(this.fitZoom,trayFit(s.rings,this.center,this.traySize.w,this.traySize.h));
  }
  this.heartLinks.load(s,this.center);
  this.resetView();
  this.space.pos(-this.center.x,-this.center.y);
  s.rings.forEach((r,i)=>{
   const root=new Laya.Sprite();root.pos(r.x,r.y);this.space.addChild(root);
   const shadow=new Laya.Sprite();
   const shadowTexture=Laya.loader.getRes('assets/shadow.png');
   const {vertices,uvs,indices}=shadowMesh;
   // The texture includes the contact shadow. Draw its visible annulus once.
   shadow.graphics.drawTriangles(shadowTexture,0,0,vertices,uvs,indices);
   const offset=C.rot({x:1.7,y:3.6},-this.turn);shadow.pos(offset.x,offset.y);root.addChild(shadow);
   const halo=new Laya.Sprite();halo.visible=false;root.addChild(halo);
   const material=JADE_NAMES[i%JADE_NAMES.length];
   const body=new Laya.Sprite();drawJade(body.graphics,material);
   // A body never changes its local mesh; only its sprite rotation changes.
   // Use no bitmap cache: LayaAir 3.4 does not support the legacy 'normal' mode.
   const fire=r.burst?new BurstFire(i%8):null;
   if(fire){root.addChild(fire);body.addChild(fire.surface);}
   body.cacheAs='none';root.addChild(body);
   const focus=new Laya.Sprite();focus.name='ring-focus:'+r.id;focus.visible=false;focus.mouseEnabled=false;
   // Two small polished tips identify the actual held ring, without outlining
   // the ring or drawing across the authoritative gap.
   const half=Math.asin(C.GAP/(2*(C.R-C.BAND/2)))/C.D;
   for(const sign of [-1,1]){
    const p=C.point({x:0,y:0},sign*(half+5),C.R);
    focus.graphics.drawCircle(p.x,p.y,4,'rgba(42,104,79,0.34)');
    glint(focus.graphics,p.x,p.y,2.8,'#fff8d8');
   }
   focus.cacheAs='none';root.addChild(focus);
   const label=new Laya.Text();label.name='ring-id:'+r.id;label.text=s.index>=TEACHING_COUNT||!this.showLabels?'':r.id;label.fontSize=12;label.color=THEME.ink;label.font='serif';label.align='center';label.valign='middle';label.size(36,28);label.pivot(18,14);label.rotation=-this.turn;root.addChild(label);
   const silkLayers=r.silkRemaining||0,silk=silkLayers>0?new Laya.Sprite():null;
   if(silk){
    silk.name='silk-wrap:'+r.id;silk.mouseEnabled=false;
    drawSilkWrap(silk.graphics,silkLayers);
    // The wrap belongs to the jade surface, so it follows the bangle's rotation.
    body.addChild(silk);
   }
   this.rings.set(r.id,{material,root,body,halo,focus,label,shadow,silk,silkLayers,fire});
  });
 }
 focus(id:string|null):void{
  if(id===this.focusId)return;
  const previous=this.focusId&&this.rings.get(this.focusId);
  if(previous){previous.focus.visible=false;previous.shadow.scale(1,1)}
  this.focusId=id;
  const current=id&&this.rings.get(id);
  if(current){current.focus.visible=true;current.shadow.scale(1.045,1.045)}
 }
 contains(p:Point):boolean{return p.x>=this.rect.x&&p.x<=this.rect.x+this.rect.w&&p.y>=this.rect.y&&p.y<=this.rect.y+this.rect.h}
 attachBackdrop(images:Laya.Sprite[]):void{
  this.backdrop?.destroy(true);this.backdrop=new Laya.Sprite();this.backdrop.name='board-backdrop';this.backdrop.zOrder=-1;this.backdrop.mouseEnabled=false;
  this.parent.addChild(this.backdrop);
  // Register the original artwork in board coordinates once. Both roots use the
  // same camera matrix; only the ring layer has the smaller gameplay clip.
  for(const image of images){
   const p=this.toWorld({x:image.x,y:image.y});
   this.backdrop.addChild(image);image.pos(p.x-this.center.x,p.y-this.center.y);
   image.scale(1/this.fitZoom,1/this.fitZoom);image.rotation=-this.turn;
  }
  this.applyView();
 }
 applyView():void{
  this.root.pos(this.screen.x-this.rect.x,this.screen.y-this.rect.y);this.root.scale(this.zoom,this.zoom);this.root.rotation=this.turn;
  if(this.backdrop){
   this.backdrop.pos(this.screen.x,this.screen.y);this.backdrop.scale(this.zoom,this.zoom);this.backdrop.rotation=this.turn;
  }
  if(this.lastState)this.draw(this.lastState);
 }
 resetView():void{this.zoom=this.fitZoom;this.screen={x:this.rect.x+this.rect.w/2,y:this.rect.y+this.rect.h/2};this.applyView()}
 clampView():void{
  const mid={x:this.rect.x+this.rect.w/2,y:this.rect.y+this.rect.h/2},extra=this.zoom>this.fitZoom*1.01?.2:0;
  let dx=Math.max(0,(this.bounds.w*this.zoom-this.rect.w)/2)+this.rect.w*extra;
  let dy=Math.max(0,(this.bounds.h*this.zoom-this.rect.h)/2)+this.rect.h*extra;
  if(this.traySize){
   // Do not expose the rectangular tray edge at extreme zoom and pan.
   const scale=this.zoom/this.fitZoom;
   dx=Math.min(dx,Math.max(0,(this.traySize.w*scale-this.rect.w)/2));
   dy=Math.min(dy,Math.max(0,(this.traySize.h*scale-this.rect.h)/2));
  }
  this.screen={x:Math.max(mid.x-dx,Math.min(mid.x+dx,this.screen.x)),y:Math.max(mid.y-dy,Math.min(mid.y+dy,this.screen.y))};this.applyView();
 }
 zoomTo(value:number,anchor:Point,world=this.toWorld(anchor)):void{
  this.zoom=Math.max(this.fitZoom,Math.min(Math.min(this.fitZoom*8,3.4),value));
  const delta=C.rot({x:world.x-this.center.x,y:world.y-this.center.y},this.turn);
  this.screen={x:anchor.x-delta.x*this.zoom,y:anchor.y-delta.y*this.zoom};this.clampView();
 }
 panTo(p:Point):void{this.screen={...p};this.clampView()}
 toWorld(p:Point):Point{
  const r=C.rot({x:(p.x-this.screen.x)/this.zoom,y:(p.y-this.screen.y)/this.zoom},-this.turn);
  return{x:r.x+this.center.x,y:r.y+this.center.y};
 }
 toScreen(p:Point):Point{
  const r=C.rot({x:p.x-this.center.x,y:p.y-this.center.y},this.turn);
  return{x:this.screen.x+r.x*this.zoom,y:this.screen.y+r.y*this.zoom};
 }
 pick(p:Point,s:State):Ring|undefined{
  if(!this.contains(p))return;const q=this.toWorld(p);
  const hits=s.rings.filter(r=>r.life==='active').map(r=>({r,d:Math.abs(C.dist(r,q)-C.R)})).filter(h=>h.d<15).sort((a,b)=>a.d-b.d);
  return hits[0]?.r||s.rings.find(r=>r.life==='active'&&C.dist(r,q)<23);
 }
 release(before:State,after:State,ids:string[],bursts:FlameBurst[]=[]):void{
  const now=performance.now();this.quiet=reducedMotion();
  this.streak=now-this.releaseAt<1800?Math.min(3,this.streak+1):1;this.releaseAt=now;
  const bySource=new Map(bursts.map(event=>[event.source,event]));
  const sourceOf=new Map<string,string>();
  const times=new Map<string,number>();
  const chains=after.events.filter((e):e is {kind:string;source:string;targetIds:string[]}=>{
   const event=e as {kind?:string;source?:string};
   return event.kind==='link-chain'&&!!event.source&&ids.includes(event.source)&&C.ring(before,event.source)?.life==='active';
  });
  const linkSource=new Map<string,string>(),linkOrder=new Map<string,number>();
  for(const event of chains)event.targetIds.forEach((id,i)=>{linkSource.set(id,event.source);linkOrder.set(id,i+1);});
  if(!this.quiet&&(bursts.length||chains.length)){
   for(const event of bursts)for(const id of event.targetIds)sourceOf.set(id,event.source);
   // An indirectly unlocked bracelet follows the wave that broke its clasp.
   let latestHit=now;
   for(const id of ids){
    const linked=linkSource.get(id),source=sourceOf.get(id)||linked;
    const at=source?(times.get(source)??now)+(linked?CHAIN_MS*(linkOrder.get(id)||1):FLAME_FLIGHT_MS):latestHit;
    latestHit=Math.max(latestHit,at);
    if(at===now)continue;
    times.set(id,at);
    if(linked)this.heartLinks.send(C.ring(after,linked)!,C.ring(after,id)!,at-CHAIN_MS);
    const point=source&&!linked?this.flameContact(C.ring(after,source)!,C.ring(after,id)!):undefined;
    this.flameHits.push({id,at,point,burst:bySource.get(id)});
   }
   for(const event of bursts){
    const at=(times.get(event.source)??now)+FLAME_FLIGHT_MS;
    for(const id of event.brokenRodIds)this.flameClaspUntil.set(id,at);
   }
  }
  if(this.flameHits.length){this.flameBefore=before;this.flameView=null;}
  this.showRelease(before,after,ids.filter(id=>!times.has(id)),now);
  for(const event of bursts)if(!this.quiet&&!times.has(event.source))this.sendFlame(after,event,now);
  if(after.rings.every(r=>r.life!=='active')&&this.clearAt===-Infinity)this.clearAt=Math.max(now,...times.values());
 }
 private showRelease(before:State,after:State,ids:string[],now:number,hit=false):void{
  const departing=ids.slice(0,FEEDBACK.maxGhosts);
  const petalCount=this.quiet||!departing.length?0:this.petals.countFor(departing.length);
  for(const id of departing){
   const r=C.ring(after,id)!;
   // An owner's mounted clasps cease to exist in the SAME frame as its ring.
   // Never redraw them as independent effect ghosts: those detached clasps
   // can outlive the disappearing jade ring and look like permanent leftovers.
   // Only the jade body, petal particles and light bloom animate after removal.
   const material=this.rings.get(id)!.material;
   const fiery=!!r.burst;
   const glow=this.quiet?null:this.releaseGlow(r,material,fiery||hit);
   this.ghosts.push({r:{...r},start:now,glow,fiery});
   for(const z of before.rods)for(const e of C.endpoints(before,z))if(e.id===id)this.flash(e.p,now);
   if(petalCount)this.petals.emit(r,r.a,HALF_GAP,C.R,material,now,petalCount,fiery);
   if(!this.quiet)for(let k=0;k<2+this.streak;k++){
    const p=C.point(r,k*137.5,34+(k%3)*5);
    this.sparks.push({...p,start:now,seed:k,strength:this.streak});
   }
  }
  while(this.ghosts.length>FEEDBACK.maxGhosts)this.disposeGhost(this.ghosts.shift()!);
  this.sparks=this.sparks.slice(-FEEDBACK.maxParticles);
 }
 private sendFlame(s:State,event:FlameBurst,now:number):void{
  const source=C.ring(s,event.source)!,material=this.rings.get(source.id)!.material;
  for(const id of event.targetIds){
   const target=C.ring(s,id)!;
   this.petals.emitFlameFlight(source,this.flameContact(source,target),C.R,material,now);
  }
 }
 private flameContact(source:Ring,target:Ring):Point{
  const angle=C.angle(target,source),gap=C.diff(angle,target.a);
  return C.point(target,Math.abs(gap)<14?target.a+(gap<0?-14:14):angle,C.R-3);
 }
 get pendingFlameHits():number{return this.flameHits.length}
 advanceFlame(s:State,now:number):boolean{
  const arrivals=this.flameHits.filter(hit=>hit.at<=now);
  if(!arrivals.length)return false;
  this.flameHits=this.flameHits.filter(hit=>hit.at>now);
  this.flameView=null;
  for(const [id,at] of this.flameClaspUntil)if(at<=now)this.flameClaspUntil.delete(id);
  const waves=new Map<number,{hits:string[];releases:string[]}>();
  for(const hit of arrivals){
   const wave=waves.get(hit.at)??{hits:[],releases:[]};
   (hit.point?wave.hits:wave.releases).push(hit.id);waves.set(hit.at,wave);
   if(hit.point)this.flameFlashes.push({point:hit.point,at:hit.at});
  }
  for(const [at,{hits,releases}] of waves){
   if(releases.length)this.showRelease(this.flameBefore!,s,releases,at);
   if(hits.length)this.showRelease(this.flameBefore!,s,hits,at,true);
  }
  for(const hit of arrivals)if(hit.burst)this.sendFlame(s,hit.burst,hit.at);
  if(!this.flameHits.length)this.flameBefore=null;
  return true;
 }
 private visibleState(s:State):State{
  if(!this.flameHits.length)return s;
  if(!this.flameView){
   const held=new Set(this.flameHits.map(hit=>hit.id));
   const view={...s,rings:s.rings.map(r=>held.has(r.id)?{...r,life:'active' as const}:r),
    rods:s.rods.map(z=>this.flameClaspUntil.has(z.id)?{...z,broken:false}:z)};
   C.update(view);
   this.flameView=view;
  }
  return this.flameView;
 }
 private releaseGlow(r:Ring,material:JadeName,fire:boolean):Laya.Sprite{
  const glow=new Laya.Sprite(),arc:unknown[]=[];
  glow.mouseEnabled=false;
  for(let i=0;i<=32;i++){
   const angle=r.a+HALF_GAP+(360-2*HALF_GAP)*i/32;
   const point=C.point(r,angle,C.R);
   arc.push([i===0?'moveTo':'lineTo',point.x,point.y]);
  }
  const color=fire?'255,143,43':RELEASE_GLOW[material];
  glow.graphics.drawPath(0,0,arc,undefined,{strokeStyle:'rgba('+color+',0.22)',lineWidth:C.BAND+5});
  glow.graphics.drawPath(0,0,arc,undefined,{strokeStyle:'rgba('+color+',0.5)',lineWidth:C.BAND-2});
  this.effects.addChild(glow);
  return glow;
 }
 private disposeGhost(ghost:Ghost):void{
  ghost.glow?.destroy(true);
 }
 private flash(p:Point,now:number):void{
  this.flashes.push({...p,start:now});this.flashes=this.flashes.slice(-32);
 }
 alignment(before:State,after:State,id:string):void{
  const now=performance.now();
  for(const z of after.rods)if(C.exists(after,z))C.endpoints(after,z).forEach((e,j)=>{
   if(e.id===id&&after.states[z.id][j]==='aligned'&&before.states[z.id]?.[j]!=='aligned')this.flash(e.p,now);
  });
 }
 get hasVisibleFixedRods():boolean{return this.fixedRods.visible}
 get hasVisibleClaspLayer():boolean{return this.rods.visible||this.hasVisibleFixedRods}
 get animating():boolean {return this.pendingFlameHits>0||this.ghosts.length>0||performance.now()-this.clearAt<(this.quiet?180:FEEDBACK.clear)}
 get hasFeedback():boolean{return (!this.quiet&&this.heartLinks.animating)||this.animating||this.petals.count>0||this.sparks.length>0||this.flashes.length>0||this.flameFlashes.length>0||this.silkReleases.length>0}
 private line(g:Laya.Graphics,p:Point,q:Point,c:string,w:number):void{g.drawLine(p.x,p.y,q.x,q.y,c,w)}
 private sleeve(g:Laya.Graphics,p:Point,a:number,state:string):void{
  // Rounded silver sleeve retains its hollow opening, pose and complete outline.
  const points:number[]=[];
  for(const [x,y,start]of [[6,-.5,-90],[6,.5,0],[-6,.5,90],[-6,-.5,180]])
   for(let step=0;step<=4;step++){
    const t=(start+step*22.5)*C.D,q=C.rot({x:x+3*Math.cos(t),y:y+3*Math.sin(t)},a);
    points.push(q.x+p.x,q.y+p.y);
   }
  const shade=C.rot({x:1,y:1.3},-this.turn);
  g.drawPoly(shade.x,shade.y,points,null,'rgba(45,58,48,0.23)',2.1);
  g.drawPoly(0,0,points,null,state==='aligned'?'#3b8779':'#55766a',2.2);
  g.drawPoly(0,0,points,null,'#dbece5',.95);
  const u=C.rot({x:1,y:0},a),v={x:-u.y,y:u.x};
  for(const sign of[-1,1])this.line(g,{x:p.x-u.x*5.8+v.x*sign*2.8,y:p.y-u.y*5.8+v.y*sign*2.8},{x:p.x+u.x*5.8+v.x*sign*2.8,y:p.y+u.y*5.8+v.y*sign*2.8},sign<0?'#fffef4':'#b3cec5',.75);
 }
 private jewel(g:Laya.Graphics,p:Point,a:number):void{
  const vertices=new Float32Array([[-11,-4.4],[11,-4.4],[11,4.4],[-11,4.4]].flatMap(([x,y])=>{
   const q=C.rot({x,y},a);return[p.x+q.x,p.y+q.y];
  }));
  g.drawTriangles(Laya.loader.getRes('assets/art-v3/clasp.png'),0,0,vertices,new Float32Array([0,0,1,0,1,1,0,1]),new Uint16Array([0,1,2,0,2,3]));
 }
  private drawBackgroundRod(s:State,z:State['rods'][number],g:Laya.Graphics):void{
  const p=C.pose(s,z),a=C.angle(p.p,p.q),hot=this.blocked?.rod===z.id&&performance.now()<this.blockUntil;
  if(z.headPoints&&z.paths&&z.anchor){
   // A multihead background piece is a fixed junction with independent sleeves.
   const shadow=C.rot({x:1.1,y:1.8},-this.turn);
   for(const path of z.paths)for(let j=1;j<path.length;j++){
    const p=path[j-1],q=path[j];
    this.line(g,{x:p.x+shadow.x,y:p.y+shadow.y},{x:q.x+shadow.x,y:q.y+shadow.y},'rgba(46,63,51,0.25)',5.3);
    this.line(g,p,q,hot?'#c27051':'#537b6e',4.8);
    this.line(g,p,q,hot?'#e4aa7b':'#d5e9e3',2.9);
   }
   C.endpoints(s,z).forEach((e,i)=>this.sleeve(g,e.p,C.angle(z.anchor!,e.p),s.states[z.id][i]));
   this.jewel(g,z.anchor,0);
   return;
  }
  const shadow=C.rot({x:1.1,y:1.8},-this.turn);
  this.line(g,{x:p.p.x+shadow.x,y:p.p.y+shadow.y},{x:p.q.x+shadow.x,y:p.q.y+shadow.y},'rgba(46,63,51,0.25)',5.3);
  this.line(g,p.p,p.q,hot?'#c27051':'#537b6e',4.8);
  this.line(g,p.p,p.q,hot?'#e4aa7b':'#d5e9e3',2.9);
  const v=C.rot({x:0,y:-.8},a);
  this.line(g,{x:p.p.x+v.x,y:p.p.y+v.y},{x:p.q.x+v.x,y:p.q.y+v.y},'#fff9e5',.65);
  // All fittings and the shaft are one physical background clasp. The clasp
  // survives until BOTH linked rings disappear. Never hide one end independently;
  // collision detection also keeps the entire clasp while it exists.
  C.endpoints(s,z).forEach((e,i)=>this.sleeve(g,e.p,a,s.states[z.id][i]));
  const mid={x:(p.p.x+p.q.x)/2,y:(p.p.y+p.q.y)/2};
  this.jewel(g,mid,a);
  this.line(g,{x:mid.x-1.1,y:mid.y-1.1},{x:mid.x+1.1,y:mid.y+1.1},'#fffef2',.7);
  this.line(g,{x:mid.x+1.1,y:mid.y-1.1},{x:mid.x-1.1,y:mid.y+1.1},'#fffef2',.7);
 }
 private syncBackgroundRods(s:State,now:number):void{
  // A single Graphics batch avoids one render node per background clasp.
  // Keep the complete physical clasp while either endpoint ring survives,
  // and cull rods outside the board viewport without changing their lifecycle.
  const active=new Set(s.rings.filter(r=>r.life==='active').map(r=>r.id));
  const rods=s.rods.filter(z=>z.kind==='b');
  const hotId=this.blocked&&now<this.blockUntil?this.blocked.rod:'';
  const key=[this.zoom,this.screen.x,this.screen.y,this.turn,this.rect.x,this.rect.y,this.rect.w,this.rect.h,hotId,
   ...rods.map(z=>z.id+':'+(z.broken?'1':'0')+':'+(s.states[z.id]||[]).join(',')+':'+z.targets.map(id=>active.has(id)?'1':'0').join(''))].join('|');
  if(this.fixedRodsDrawKey===key)return;
  const g=this.fixedRods.graphics;g.clear();let visibleCount=0;
  for(const z of rods){
   if(!C.exists(s,z))continue;
   const pose=C.pose(s,z);
   const points=(z.paths?.flat()??[pose.p,pose.q]).map(p=>this.toScreen(p));
   const xs=points.map(p=>p.x),ys=points.map(p=>p.y),margin=30*this.zoom;
   if(Math.max(...xs)+margin<this.rect.x||Math.min(...xs)-margin>this.rect.x+this.rect.w||
      Math.max(...ys)+margin<this.rect.y||Math.min(...ys)-margin>this.rect.y+this.rect.h)continue;
   this.drawBackgroundRod(s,z,g);visibleCount++;
  }
  this.fixedRods.visible=visibleCount>0;
  this.fixedRodsDrawKey=key;
 }
 private syncMountedRods(s:State,now:number):void{
  const hotId=now<this.blockUntil?this.blocked?.rod||'':'';
  const camera=[this.zoom,this.screen.x,this.screen.y,this.turn,this.rect.x,this.rect.y,this.rect.w,this.rect.h].join('|');
  let visible=false;
  for(const batch of this.mountedBatches){
   // Only the owner's pose determines the shaft geometry. A receiver can
   // change the sleeve's alignment tint while the full fitting stays in place.
   let key=camera;
   for(const index of batch.indices){
    const rod=s.rods[index];
    if(!C.exists(s,rod)){key+='|-';continue;}
    const owner=C.ring(s,rod.owner!)!;
    const aligned=s.states[rod.id][0]==='aligned';
    key+='|'+owner.x+','+owner.y+','+owner.a+','+Number(aligned)+','+Number(rod.id===hotId);
   }
   if(key!==batch.key){
    this.drawRods(s,batch,hotId);
    batch.key=key;
   }
   visible=visible||batch.shafts.visible;
  }
  this.rods.visible=visible;
 }
 private drawRods(s:State,batch:MountedBatch,hotId:string):void{
  const g=batch.shafts.graphics,jewels=batch.jewels.graphics;
  g.clear();jewels.clear();
  const shadow=C.rot({x:1.1,y:1.8},-this.turn),margin=12*this.zoom;
  let visible=false;
  for(const index of batch.indices){
   const z=s.rods[index];
   if(!C.exists(s,z))continue;
   const p=C.pose(s,z),sp=this.toScreen(p.p),sq=this.toScreen(p.q);
   if(Math.max(sp.x,sq.x)+margin<this.rect.x||Math.min(sp.x,sq.x)-margin>this.rect.x+this.rect.w||Math.max(sp.y,sq.y)+margin<this.rect.y||Math.min(sp.y,sq.y)-margin>this.rect.y+this.rect.h)continue;
   const a=C.angle(p.p,p.q),hot=z.id===hotId;
   this.line(g,{x:p.p.x+shadow.x,y:p.p.y+shadow.y},{x:p.q.x+shadow.x,y:p.q.y+shadow.y},'rgba(46,63,51,0.25)',5.3);
   this.line(g,p.p,p.q,hot?'#c27051':'#537b6e',4.8);
   this.line(g,p.p,p.q,hot?'#e4aa7b':'#d5e9e3',2.9);
   const v=C.rot({x:0,y:-.8},a);
   this.line(g,{x:p.p.x+v.x,y:p.p.y+v.y},{x:p.q.x+v.x,y:p.q.y+v.y},'#fff9e5',.65);
   // Owner-mounted clasp must remain COMPLETE while its owner ring is alive.
   // Receiver removal disables latching, not the physical receiver-end fitting.
   // Keep rendering congruent with the full rod used for collision checks.
   this.sleeve(g,p.q,a,s.states[z.id][0]);
   this.jewel(jewels,p.p,a);
   visible=true;
  }
  // An emptied Graphics batch can retain its old mesh in Laya until hidden.
  batch.shafts.visible=batch.jewels.visible=visible;
 }
 animateIdleFire(now:number):void{
  if(this.quiet)return;
  if(this.lastState)this.heartLinks.draw(this.lastState,now,false,this.zoom);
  for(const view of this.rings.values()){
   if(view.fire&&view.root.visible)view.fire.update(now,false,0);
  }
 }
 draw(s:State,now=performance.now()):void{
  this.lastState=s;
  s=this.visibleState(s);
  this.heartLinks.draw(s,now,this.quiet,this.zoom);
  const releaseMs=this.quiet?150:FEEDBACK.release;
  this.ghosts=this.ghosts.filter(g=>{if(now-g.start<releaseMs)return true;this.disposeGhost(g);return false});
  this.sparks=this.sparks.filter(p=>now-p.start<FEEDBACK.particles);
  this.flashes=this.flashes.filter(p=>now-p.start<(this.quiet?140:FEEDBACK.alignment));
  this.flameFlashes=this.flameFlashes.filter(f=>now-f.at<240);
  this.silkReleases=this.silkReleases.filter(f=>now-f.at<520);
  this.petals.draw(now,C.rot({x:0,y:-1},-this.turn));
  const ghosts=new Map(this.ghosts.map(g=>[g.r.id,g]));
  for(const r of s.rings){
   const v=this.rings.get(r.id)!;const ghost=ghosts.get(r.id);
   // Covers the outer shadow, its offset and the held-ring scale.
   const screen=this.toScreen(r),margin=(v.fire?BURST_FIRE_EXTENT+5:60)*this.zoom;
   v.root.visible=(r.life==='active'||!!ghost)&&screen.x+margin>=this.rect.x&&screen.x-margin<=this.rect.x+this.rect.w&&screen.y+margin>=this.rect.y&&screen.y-margin<=this.rect.y+this.rect.h;
   const t=ghost?Math.min(1,(now-ghost.start)/releaseMs):0;
   // Cross-fade in place so the petal arc follows the original jade silhouette.
   const dissolve=this.quiet?t:ghost?.fiery?Math.min(1,t*1.55):Math.max(0,(t-.28)/.72);
   v.root.alpha=ghost?1-dissolve*dissolve*(3-2*dissolve):1;
   v.root.pos(r.x,r.y);
   if(v.body.rotation!==r.a)v.body.rotation=r.a;
   if(v.shadow.rotation!==r.a)v.shadow.rotation=r.a;
   if(v.focus.rotation!==r.a)v.focus.rotation=r.a;
   v.label.alpha=r.id===this.selected?1:.55;
   if(v.fire&&v.root.visible){
    v.fire.rotation=r.a;
    v.fire.update(now,this.quiet,t);
   }
   const silkLayers=r.silkRemaining||0;
   if(v.silk&&silkLayers!==v.silkLayers){
    if(silkLayers<v.silkLayers&&!this.quiet){
     const ringNumber=Number(r.id.slice(1))||1;
     this.silkReleases.push({center:{x:r.x,y:r.y},at:now,phase:ringNumber*137.5*C.D});
    }
    v.silkLayers=silkLayers;
    v.silk.visible=silkLayers>0;
    drawSilkWrap(v.silk.graphics,silkLayers);
   }
   if(r.id===this.blockedRing&&now<this.blockUntil){
    if(!v.halo.name){
     v.halo.name='blocked-edge:'+r.id;
     // Local immutable paths replace ~356 line commands rebuilt every frame.
     // Rotation belongs to the sprite; the opening remains visible.
     for(const radius of [C.R+C.BAND/2+1,C.R-C.BAND/2-1]){
      const path:unknown[]=[];
      for(let a=8;a<=352;a+=4){const p=C.point({x:0,y:0},a,radius);path.push([a===8?'moveTo':'lineTo',p.x,p.y])}
      v.halo.graphics.drawPath(0,0,path,undefined,{strokeStyle:'rgba(234,79,88,0.22)',lineWidth:6});
      v.halo.graphics.drawPath(0,0,path,undefined,{strokeStyle:'#ed6670',lineWidth:1.8});
     }
     v.halo.cacheAs='none';
    }
    v.halo.visible=true;v.halo.rotation=r.a;
    const fade=Math.min(1,(this.blockUntil-now)/180);
    v.halo.alpha=fade;
   }else if(this.highlightedRing===r.id)v.halo.visible=false;
   // Keep every jade opaque when selecting; release fading stays on the root.
   v.body.alpha=1;
  }
  this.highlightedRing=now<this.blockUntil?this.blockedRing:null;
  this.syncBackgroundRods(s,now);
  this.syncMountedRods(s,now);
  this.effects.graphics.clear();
  for(const {point,at} of this.flameFlashes){
   const t=(now-at)/240,alpha=(1-t)**2,g=this.effects.graphics;
   g.drawCircle(point.x,point.y,5+easeOut(t)*13,null,'rgba(239,109,30,'+(alpha*.7)+')',1.8);
   glint(g,point.x,point.y,7*(1-t),'rgba(255,231,154,'+alpha+')');
   for(let k=0;k<6;k++){
    const q=C.point(point,k*137.5,3+easeOut(t)*(9+k%3*4));
    g.drawCircle(q.x,q.y,(1-t)*(k%2?1.3:2.2),'rgba(255,155,40,'+alpha+')');
   }
  }
  for(const release of this.silkReleases){
   const t=Math.min(1,(now-release.at)/520),progress=easeOut(t),alpha=(1-t)**1.25;
   const path:unknown[]=[];
   const steps=Math.max(2,Math.ceil(28*progress));
   for(let i=0;i<=steps;i++){
    const u=i/28,angle=release.phase+u*Math.PI*2*1.2;
    const radius=C.R+C.BAND/2+1.2+u*(2+progress*18);
    const x=release.center.x+Math.cos(angle)*radius,y=release.center.y+Math.sin(angle)*radius;
    path.push([i===0?'moveTo':'lineTo',x,y]);
   }
   const g=this.effects.graphics;
   g.drawPath(0,0,path,undefined,{strokeStyle:'rgba(108,77,67,'+(alpha*.30)+')',lineWidth:4.4});
   g.drawPath(0,0,path,undefined,{strokeStyle:'rgba(221,196,171,'+(alpha*.95)+')',lineWidth:3});
   g.drawPath(0,0,path,undefined,{strokeStyle:'rgba(255,250,239,'+(alpha*.9)+')',lineWidth:.85});
   const tip=release.center;
   glint(g,tip.x+Math.cos(release.phase)*(C.R+C.BAND/2+1.2),tip.y+Math.sin(release.phase)*(C.R+C.BAND/2+1.2),2.2*alpha,'rgba(255,249,232,'+alpha+')');
  }
  for(const ghost of this.ghosts){
   const age=now-ghost.start;
   if(ghost.glow)ghost.glow.alpha=Math.sin(Math.PI*Math.min(1,(age+20)/210));
  }
  for(const p of this.sparks){
   const age=now-p.start;
   if(age<380)continue;
   const t=(age-380)/(FEEDBACK.particles-380),a=p.seed*137.5;
   const q=C.point(p,a,(8+p.strength*4)*easeOut(t));q.y-=12*t;
   const alpha=Math.sin(Math.PI*t)**2*.65,r=(1-t)*(p.seed%3===0?3.2:1.8);
   glint(this.effects.graphics,q.x,q.y,r,'rgba(206,164,97,'+alpha+')');
  }
  for(const p of this.flashes){
   const t=(now-p.start)/(this.quiet?140:FEEDBACK.alignment),alpha=Math.sin(Math.PI*t);
   this.effects.graphics.drawCircle(p.x,p.y,5+t*4,'rgba(105,201,155,'+(alpha*.25)+')');
   glint(this.effects.graphics,p.x,p.y,3+alpha*3,'rgba(71,164,119,'+alpha+')');
  }
  if(!this.quiet&&now-this.clearAt<FEEDBACK.clear)this.drawClear(now);
  if(this.hint){const d=8*(1+Math.sin(now/170)*.09),p=this.hint;this.effects.graphics.drawPoly(p.x,p.y,[0,-d,d,0,0,d,-d,0],null,THEME.pressed,1.1)}
 }
 private drawClear(now:number):void{
  const age=now-this.clearAt;
  if(age<FEEDBACK.clearBloom)return;
  const u=(age-FEEDBACK.clearBloom)/(FEEDBACK.clear-FEEDBACK.clearBloom),g=this.effects.graphics,c=this.center,alpha=Math.sin(u*Math.PI);
  // Local celebration follows the jade tray camera, without a screen flash.
  for(let k=0;k<3;k++)g.drawCircle(c.x,c.y,(45+easeOut(u)*100+k*14),null,'rgba(174,203,172,'+(alpha*(.24-k*.055))+')',1.6-k*.3);
  for(let k=0;k<18;k++){
   const a=k*137.5,p=C.point(c,a,48+(1-easeOut(u))*85),r=(k%3+2)*alpha;
   if(k%3)glint(g,p.x,p.y,r,'rgba(203,161,95,'+(alpha*.8)+')');
   else g.drawPoly(p.x,p.y,[0,-r*1.5,r*.8,0,0,r*1.5,-r*.8,0],'rgba(213,151,170,'+(alpha*.6)+')');
  }
 }
 destroy():void{this.petals.destroy();this.backdrop?.destroy(true);this.backdrop=null;this.viewport.destroy(true)}
}


