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
import {dragPath} from './dist/guide-geometry.js';
import {pickerMotion} from './dist/figma-guide.js';

test('cursor and polyline retain bends and the final mouse-up even for a short sampled path',()=>{
 const box={x:10,y:50,width:100,height:200};
 const points=dragPath(box,{start:[0,0],points:[[0,0],[.5,.55],[.9,.9]],end:[1,1]});
 assert.deepEqual(points.map(p=>[Math.round(p.x),Math.round(p.y)]),[[10,50],[60,160],[100,230],[110,250]]);
 assert.deepEqual(pointAlongPath(points,1/3),points[1]);
 assert.deepEqual(pointAlongPath(points,1),points.at(-1));
});

test('picker motion follows the Hue slider when the panel moves and the viewport changes',()=>{
 const state=boundsNorm=>({elements:[{name:'Color picker reticle'},{role:'Slider',name:'Hue',boundsNorm}]});
 const step={window:{process:'Figma'},event:'dragDrop',
   capture:{preState:state([.5,.75,.25,.125]),details:{bboxNorm:[.5,.25,.25,.5]}},
   motion:{start:[0,0],points:[[.5,.75]],end:[1,1]}};
 const view=state([.25,.5,.125,.0625]);
 assert.deepEqual(pickerMotion(step,view),{start:[.25,.25],points:[[.3125,.4375]],end:[.375,.5]});
 assert.equal(pickerMotion(step,{elements:[]}),null);
 assert.equal(pickerMotion({...step,event:'click'},view),undefined);
});

import {shapeMotion} from './dist/figma-guide.js';
test('Figma shape dimensions survive viewport and DPI changes at a fixed zoom',()=>{
 const toolbar=(w,h,d)=>({elements:[{role:'Button',name:'Shape tools',boundsNorm:[.4,.9,16*d/w,32*d/h]}]});
 const step={motion:{start:[.3,.4],end:[.55,.6],points:[[.45,.45]]},capture:{preState:toolbar(1600,900,1),details:{bboxNorm:[0,0,1,1]}}};
 for(const [width,height,scale] of [[1366,768,1],[1920,1080,1.25],[2560,1440,1.5],[3840,2160,2]]){
   const path=dragPath({x:0,y:0,width,height},shapeMotion(step,toolbar(width,height,scale)));
   assert.ok(Math.abs((path.at(-1).x-path[0].x)/scale-400)<.001);
   assert.ok(Math.abs((path.at(-1).y-path[0].y)/scale-180)<.001);
 }
 assert.equal(shapeMotion(step,{}),undefined);
 assert.equal(shapeMotion(step,toolbar(350,300,1)),null);
});
