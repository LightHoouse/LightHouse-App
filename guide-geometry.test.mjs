import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cursorTip,fitAround,placeGuideBuddy,pointAlongPath,pointInRect,toDip} from './dist/guide-geometry.js';

const projectMixedDesktop=({x,y})=>x<0?{x:Math.round(x/1.5),y:Math.round(y/1.5)}:{x,y};

test('a target inside a window straddling 150% and 100% monitors uses the target display scale',()=>{
 const bounds={x:-300,y:90,width:600,height:300};
 assert.deepEqual(toDip(pointInRect(bounds,[.25,.5]),projectMixedDesktop),{x:-100,y:160});
 assert.deepEqual(toDip(pointInRect(bounds,[.75,.5]),projectMixedDesktop),{x:150,y:240});
});

test('drag animation projects the physical path at each frame across the monitor seam',()=>{
 const points=[{x:-150,y:300},{x:150,y:300}];
 assert.deepEqual(toDip(pointAlongPath(points,.25),projectMixedDesktop),{x:-50,y:200});
 assert.deepEqual(toDip(pointAlongPath(points,.75),projectMixedDesktop),{x:75,y:300});
 assert.deepEqual(pointAlongPath(points,1),points[1]);
});

test('indicator tip keeps its target at every display edge',()=>{
 const display={x:-1280,y:0,width:1280,height:720};
 for(const point of [{x:-1280,y:0},{x:-1,y:0},{x:-1280,y:719},{x:-1,y:719}]){
  const {bounds,cursorX,cursorY}=placeGuideBuddy(point,display,true);
  assert.equal(bounds.x+cursorX+cursorTip.x,point.x);
  assert.equal(bounds.y+cursorY+cursorTip.y,point.y);
  assert.ok(bounds.x>=display.x&&bounds.x+bounds.width<=display.x+display.width);
  assert.ok(bounds.y>=display.y&&bounds.y+bounds.height<=display.y+display.height);
 }
 assert.deepEqual(fitAround([{x:-1,y:200}],display,60,42),{x:-61,y:158,width:61,height:84});
});
