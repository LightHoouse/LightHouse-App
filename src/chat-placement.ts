type Point={x:number;y:number};
type Rect=Point&{width:number;height:number};

export function placeChat(pointer:Point,area:Rect,requested:{width:number;height:number}) {
 const margin=8,gap=12;
 const width=Math.min(requested.width,Math.max(1,area.width-margin*2));
 const height=Math.min(requested.height,Math.max(1,area.height-margin*2));
 const above=pointer.y+gap+height>area.y+area.height-margin && pointer.y-area.y>area.y+area.height-pointer.y;
 const left=pointer.x+gap+width>area.x+area.width-margin;
 const x=Math.max(area.x+margin,Math.min(left?pointer.x-gap-width:pointer.x+gap,area.x+area.width-width-margin));
 const y=Math.max(area.y+margin,Math.min(above?pointer.y-gap-height:pointer.y+gap,area.y+area.height-height-margin));
 return {bounds:{x:Math.round(x),y:Math.round(y),width:Math.round(width),height:Math.round(height)},above,left};
}

export function dockChatAway(area:Rect,requested:{width:number;height:number},avoid:Rect) {
 const margin=16,pad=48;
 const width=Math.min(requested.width,Math.max(1,area.width-margin*2));
 const height=Math.min(requested.height,Math.max(1,area.height-margin*2));
 const ax1=avoid.x-pad,ay1=avoid.y-pad,ax2=avoid.x+avoid.width+pad,ay2=avoid.y+avoid.height+pad;
 const acx=avoid.x+avoid.width/2,acy=avoid.y+avoid.height/2;
 const candidates=[
  {x:area.x+area.width-width-margin,y:area.y+area.height-height-margin,above:true,left:true,bias:80},
  {x:area.x+margin,y:area.y+area.height-height-margin,above:true,left:false,bias:60},
  {x:area.x+area.width-width-margin,y:area.y+margin,above:false,left:true,bias:20},
  {x:area.x+margin,y:area.y+margin,above:false,left:false,bias:0},
 ];
 let best=candidates[0],bestOverlap=Infinity,bestScore=-Infinity;
 for(let i=0;i<candidates.length;i++){
  const c=candidates[i];
  const ox=Math.max(0,Math.min(c.x+width,ax2)-Math.max(c.x,ax1));
  const oy=Math.max(0,Math.min(c.y+height,ay2)-Math.max(c.y,ay1));
  const overlap=ox*oy;
  if(i===0&&overlap===0){best=c;break;}
  const dist=Math.hypot(c.x+width/2-acx,c.y+height/2-acy)+c.bias;
  if(overlap<bestOverlap||(overlap===bestOverlap&&dist>bestScore)){best=c;bestOverlap=overlap;bestScore=dist;}
 }
 return {bounds:{x:Math.round(best.x),y:Math.round(best.y),width:Math.round(width),height:Math.round(height)},above:best.above,left:best.left};
}
