export type Point={x:number;y:number};
export type Rect=Point&{width:number;height:number};
export const cursorTip={x:11,y:7};

export function pointInRect(bounds:Rect,normalized:readonly number[]=[.5,.5]):Point{
 return {x:bounds.x+bounds.width*normalized[0],y:bounds.y+bounds.height*normalized[1]};
}

export function toDip(point:Point,convert:(physical:Point)=>Point):Point{
 return convert({x:Math.round(point.x),y:Math.round(point.y)});
}

export function pointAlongPath(points:readonly Point[],progress:number):Point{
 const position=Math.min(1,Math.max(0,progress))*(points.length-1);
 const index=Math.min(points.length-2,Math.floor(position));
 const from=points[index],to=points[index+1],fraction=position-index;
 return {x:from.x+(to.x-from.x)*fraction,y:from.y+(to.y-from.y)*fraction};
}

export function fitAround(points:readonly Point[],display:Rect,padX:number,padY:number):Rect{
 const x=Math.max(display.x,Math.floor(Math.min(...points.map(point=>point.x))-padX));
 const y=Math.max(display.y,Math.floor(Math.min(...points.map(point=>point.y))-padY));
 const right=Math.min(display.x+display.width,Math.ceil(Math.max(...points.map(point=>point.x))+padX));
 const bottom=Math.min(display.y+display.height,Math.ceil(Math.max(...points.map(point=>point.y))+padY));
 return {x,y,width:Math.max(1,right-x),height:Math.max(1,bottom-y)};
}

export function placeGuideBuddy(tip:Point,display:Rect,hasBubble:boolean){
 const width=Math.min(display.width,hasBubble?296:44);
 const height=Math.min(display.height,hasBubble?96:44);
 const origin={x:tip.x-cursorTip.x,y:tip.y-cursorTip.y};
 const flipLeft=hasBubble&&origin.x+width>display.x+display.width;
 const flipUp=hasBubble&&origin.y+height>display.y+display.height;
 const x=Math.round(Math.max(display.x,Math.min(origin.x-(flipLeft?width-44:0),display.x+display.width-width)));
 const y=Math.round(Math.max(display.y,Math.min(origin.y-(flipUp?height-44:0),display.y+display.height-height)));
 return {bounds:{x,y,width,height},flipLeft,flipUp,cursorX:origin.x-x,cursorY:origin.y-y};
}

// The watcher, animated cursor and dashed overlay must share the same endpoints.
// Native samples can end before mouse-up, particularly on long drags.
export function dragPath(bounds: Rect, motion: { start:number[]; end:number[]; points?:number[][] }): Point[] {
  const path = [pointInRect(bounds, motion.start)];
  for (const xy of [...(motion.points ?? []), motion.end]) {
    const point = pointInRect(bounds, xy);
    const last = path[path.length - 1];
    if (last.x !== point.x || last.y !== point.y) path.push(point);
  }
  if (path.length === 1) path.push(path[0]);
  return path;
}
