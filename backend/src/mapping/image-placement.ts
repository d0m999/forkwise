import type { CanvasImage } from './image-contracts.js';

export function croppedPose(image:CanvasImage,crop:CanvasImage['content']['crop']) {
  const p = image.item.pose, previous = image.content.crop;
  const odd = p.rotation === 90 || p.rotation === 270;
  const sourceWidth = (odd ? p.height : p.width) / previous.width;
  const sourceHeight = (odd ? p.width : p.height) / previous.height;
  const dx = (crop.x + crop.width / 2 - previous.x - previous.width / 2) * sourceWidth;
  const dy = (crop.y + crop.height / 2 - previous.y - previous.height / 2) * sourceHeight;
  const offset = p.rotation === 90 ? [-dy, dx] : p.rotation === 180 ? [-dx, -dy] : p.rotation === 270 ? [dy, -dx] : [dx, dy];
  const width = odd ? sourceHeight * crop.height : sourceWidth * crop.width;
  const height = odd ? sourceWidth * crop.width : sourceHeight * crop.height;
  return {
    x: p.x + p.width / 2 + offset[0]! - width / 2,
    y: p.y + p.height / 2 + offset[1]! - height / 2,
    width, height, rotation:p.rotation,
  };
}

type Rect = {x:number;y:number;width:number;height:number};
export function centerMotion(itemId:string,before:Rect,after:Rect) {
  return {itemId,dx:(after.x+after.width/2)-(before.x+before.width/2),
    dy:(after.y+after.height/2)-(before.y+before.height/2)};
}

export function groupQuarterTurn(items:readonly {id:string;pose:Rect}[], direction:'left' | 'right') {
  const left = Math.min(...items.map(item => item.pose.x)), top = Math.min(...items.map(item => item.pose.y));
  const right = Math.max(...items.map(item => item.pose.x+item.pose.width)), bottom = Math.max(...items.map(item => item.pose.y+item.pose.height));
  const cx = (left+right)/2, cy = (top+bottom)/2, clockwise = direction === 'right';
  return new Map(items.map(({id,pose:p})=>{
    const dx = p.x+p.width/2-cx, dy = p.y+p.height/2-cy;
    return [id,{x:cx+(clockwise ? -dy : dy)-p.height/2,y:cy+(clockwise ? dx : -dx)-p.width/2,width:p.height,height:p.width}];
  }));
}
