/**
 * Interactive voxel-surface preview for editable RTSTRUCT masks.
 * Geometry is measured on the original CT pixel/slice grid; no resampling.
 */
export function buildVoxelSurface(masks, geometryRecords, color) {
  if (!(masks instanceof Map) || !Array.isArray(geometryRecords) || geometryRecords.length < 2) {
    throw new Error('A segmentation mask and original CT geometry are required.');
  }
  const first = geometryRecords[0];
  const rowSpacing = Number(first.pixelSpacing?.[0]);
  const columnSpacing = Number(first.pixelSpacing?.[1]);
  const rows = first.rows, columns = first.columns;
  const gaps = geometryRecords.slice(1).map((g,i)=>g.projection-geometryRecords[i].projection);
  const sortedGaps = [...gaps].sort((a,b)=>a-b);
  const sliceSpacing = sortedGaps[Math.floor(sortedGaps.length/2)];
  if (!Number.isFinite(rowSpacing)||rowSpacing<=0||!Number.isFinite(columnSpacing)||columnSpacing<=0||
      !Number.isFinite(sliceSpacing)||sliceSpacing<=0||
      geometryRecords.some((g,i)=>!g||g.rows!==rows||g.columns!==columns||
        !Array.isArray(g.orientation)||g.orientation.some((v,j)=>Math.abs(v-first.orientation[j])>1e-4)||
        g.pixelSpacing.some((v,j)=>Math.abs(v-first.pixelSpacing[j])>1e-4)||
        (i>0&&Math.abs(gaps[i-1]-sliceSpacing)>Math.max(.1,sliceSpacing*.01)))) {
    throw new Error('Inconsistent CT geometry; 3D preview was stopped.');
  }
  const occupied = new Set();
  for (const [slice,mask] of masks) {
    if (!Number.isInteger(slice)||slice<0||slice>=geometryRecords.length||
        !(mask instanceof Uint8Array)||mask.length!==rows*columns) {
      throw new Error('Mask does not match the original CT grid.');
    }
    for(let i=0;i<mask.length;i++) if(mask[i]===1) occupied.add(slice*rows*columns+i);
  }
  if(occupied.size>40000) throw new Error('3D preview is limited to 40,000 voxels at once.');
  const has=(s,r,c)=>s>=0&&s<geometryRecords.length&&r>=0&&r<rows&&c>=0&&c<columns&&occupied.has(s*rows*columns+r*columns+c);
  const sides=[
    {d:[0,0,-1],corners:[[0,0,0],[0,1,0],[1,1,0],[1,0,0]],shade:.72},
    {d:[0,0,1],corners:[[0,0,1],[1,0,1],[1,1,1],[0,1,1]],shade:1},
    {d:[0,-1,0],corners:[[0,0,0],[1,0,0],[1,0,1],[0,0,1]],shade:.82},
    {d:[0,1,0],corners:[[0,1,0],[0,1,1],[1,1,1],[1,1,0]],shade:.92},
    {d:[-1,0,0],corners:[[0,0,0],[0,0,1],[0,1,1],[0,1,0]],shade:.62},
    {d:[1,0,0],corners:[[1,0,0],[1,1,0],[1,1,1],[1,0,1]],shade:.88}
  ];
  const faces=[];
  const bounds={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};
  for(const key of occupied){
    const s=Math.floor(key/(rows*columns)),rem=key%(rows*columns),r=Math.floor(rem/columns),c=rem%columns;
    const x0=c*columnSpacing,x1=x0+columnSpacing,y0=r*rowSpacing,y1=y0+rowSpacing,z0=s*sliceSpacing,z1=z0+sliceSpacing;
    for(const side of sides){
      if(has(s+side.d[2],r+side.d[1],c+side.d[0])) continue;
      const points=side.corners.map(([ix,iy,iz])=>[ix?x1:x0,iy?y1:y0,iz?z1:z0]);
      for(const p of points) for(let axis=0;axis<3;axis++){bounds.min[axis]=Math.min(bounds.min[axis],p[axis]);bounds.max[axis]=Math.max(bounds.max[axis],p[axis]);}
      faces.push({points,shade:side.shade});
    }
  }
  return {faces,bounds,color,voxelCount:occupied.size};
}

export function createVoxelSurfaceRenderer(canvas) {
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('A canvas element is required.');
  const context=canvas.getContext('2d');
  let rotation={x:-.55,y:.7},zoom=1,drag=null,lastScene=null;
  function drawEmpty(message){
    const rect=canvas.getBoundingClientRect();
    context.clearRect(0,0,rect.width,rect.height);
    context.fillStyle='#f6f8fa';context.fillRect(0,0,rect.width,rect.height);
    context.fillStyle='#778691';context.font='12px Segoe UI, sans-serif';context.textAlign='center';
    context.fillText(message,rect.width/2,rect.height/2);
  }
  function draw(scene){
    lastScene=scene;
    const rect=canvas.getBoundingClientRect(),width=rect.width,height=rect.height;
    if(!width||!height)return;
    context.clearRect(0,0,width,height);context.fillStyle='#f6f8fa';context.fillRect(0,0,width,height);
    const {faces,bounds,color}=scene;
    if(!faces.length){drawEmpty('No voxels in the selected structure.');return;}
    const center=bounds.min.map((v,i)=>(v+bounds.max[i])/2);
    const [rx,ry]=[rotation.x,rotation.y],cx=Math.cos(rx),sx=Math.sin(rx),cy=Math.cos(ry),sy=Math.sin(ry);
    const rotate=([x,y,z])=>{
      x-=center[0];y-=center[1];z-=center[2];
      const x1=x*cy+z*sy,z1=-x*sy+z*cy;
      return [x1,y*cx-z1*sx,y*sx+z1*cx];
    };
    const sorted=faces.map(face=>{const points=face.points.map(rotate);return {points,depth:points.reduce((n,p)=>n+p[2],0)/4,shade:face.shade};}).sort((a,b)=>a.depth-b.depth);
    const extent=Math.max(...bounds.max.map((v,i)=>v-bounds.min[i]),1);
    const scale=Math.max(.1,Math.min((width-48)/extent,(height-48)/extent)*zoom);
    for(const face of sorted){
      const points=face.points.map(([x,y])=>[width/2+x*scale,height/2-y*scale]);
      context.beginPath();context.moveTo(...points[0]);for(let i=1;i<4;i++)context.lineTo(...points[i]);context.closePath();
      const rgb=color.match(/[0-9a-f]{2}/gi)?.map(v=>parseInt(v,16))||[220,80,80];
      context.fillStyle='rgb('+rgb.map(v=>Math.max(0,Math.min(255,Math.round(v*face.shade)))).join(',')+')';
      context.fill();context.strokeStyle='rgba(35,55,70,.22)';context.lineWidth=.55;context.stroke();
    }
    context.fillStyle='#73818b';context.font='10px Segoe UI, sans-serif';context.textAlign='left';
    context.fillText('Voxel surface preview Â· drag to rotate Â· wheel to zoom',12,height-12);
  }
  function resize(){
    const rect=canvas.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2);
    canvas.width=Math.max(1,Math.round(rect.width*dpr));canvas.height=Math.max(1,Math.round(rect.height*dpr));
    context.setTransform(dpr,0,0,dpr,0,0);
    if(lastScene)draw(lastScene);else drawEmpty('Select a structure and calculate its 3D preview.');
  }
  function update(masks,geometry,color){
    const scene=buildVoxelSurface(masks,geometry,color);draw(scene);
    return {voxelCount:scene.voxelCount,faceCount:scene.faces.length};
  }
  canvas.addEventListener('pointerdown',event=>{drag={x:event.clientX,y:event.clientY};canvas.setPointerCapture(event.pointerId);});
  canvas.addEventListener('pointermove',event=>{if(!drag)return;rotation.y+=(event.clientX-drag.x)*.012;rotation.x+=(event.clientY-drag.y)*.012;drag={x:event.clientX,y:event.clientY};if(lastScene)draw(lastScene);});
  const stop=()=>{drag=null;};canvas.addEventListener('pointerup',stop);canvas.addEventListener('pointercancel',stop);
  canvas.addEventListener('wheel',event=>{event.preventDefault();zoom=Math.max(.35,Math.min(3,zoom*(event.deltaY<0?1.1:.9)));if(lastScene)draw(lastScene);},{passive:false});
  function reset(){rotation={x:-.55,y:.7};zoom=1;if(lastScene)draw(lastScene);}
  resize();
  return {update,reset,resize,clear:()=>{lastScene=null;drawEmpty('Select a structure and calculate its 3D preview.');}};
}
