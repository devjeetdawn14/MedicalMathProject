/**
 * Interactive voxel-surface preview for editable RTSTRUCT masks.
 * Uses the native CT pixel/slice spacing and does not resample the mask.
 * This is a visual review aid, not a closed-surface DICOM representation.
 */
export function createVoxelSurfaceRenderer(canvas) {
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('A canvas element is required.');
  const context = canvas.getContext('2d');
  let rotation = { x: -0.55, y: 0.7 };
  let zoom = 1;
  let drag = null;
  let lastScene = null;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (lastScene) draw(lastScene);
    else drawEmpty('Select a structure and calculate its 3D preview.');
  }

  function drawEmpty(message) {
    const rect = canvas.getBoundingClientRect();
    context.clearRect(0, 0, rect.width, rect.height);
    context.fillStyle = '#f6f8fa';
    context.fillRect(0, 0, rect.width, rect.height);
    context.fillStyle = '#778691';
    context.font = '12px Segoe UI, sans-serif';
    context.textAlign = 'center';
    context.fillText(message, rect.width / 2, rect.height / 2);
  }

  function draw(scene) {
    lastScene = scene;
    const rect = canvas.getBoundingClientRect();
    const width = rect.width, height = rect.height;
    if (!width || !height) return;
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#f6f8fa';
    context.fillRect(0, 0, width, height);
    const { faces, bounds, color } = scene;
    if (!faces.length) {
      drawEmpty('No voxels in the selected structure.');
      return;
    }
    const cx = (bounds.min[0] + bounds.max[0]) / 2;
    const cy = (bounds.min[1] + bounds.max[1]) / 2;
    const cz = (bounds.min[2] + bounds.max[2]) / 2;
    const rx = rotation.x, ry = rotation.y;
    const cosX = Math.cos(rx), sinX = Math.sin(rx);
    const cosY = Math.cos(ry), sinY = Math.sin(ry);
    const rotate = ([x,y,z]) => {
      x -= cx; y -= cy; z -= cz;
      const x1 = x * cosY + z * sinY;
      const z1 = -x * sinY + z * cosY;
      const y2 = y * cosX - z1 * sinX;
      const z2 = y * sinX + z1 * cosX;
      return [x1,y2,z2];
    };
    const projected = faces.map(face => {
      const points = face.points.map(rotate);
      return { points, depth: points.reduce((sum,p)=>sum+p[2],0)/points.length, shade: face.shade };
    }).sort((a,b)=>a.depth-b.depth);
    const extent = Math.max(bounds.max[0]-bounds.min[0],bounds.max[1]-bounds.min[1],bounds.max[2]-bounds.min[2],1);
    const scale = Math.min((width-48)/extent,(height-48)/extent)*zoom;
    const project = ([x,y]) => [width/2+x*scale,height/2-y*scale];
    for (const face of projected) {
      const points = face.points.map(p=>project(p));
      context.beginPath();
      context.moveTo(points[0][0],points[0][1]);
      for(let i=1;i<points.length;i++) context.lineTo(points[i][0],points[i][1]);
      context.closePath();
      context.fillStyle = shadeColor(color, face.shade);
      context.fill();
      context.strokeStyle = 'rgba(35,55,70,.22)';
      context.lineWidth = 0.55;
      context.stroke();
    }
    context.fillStyle = '#73818b';
    context.font = '10px Segoe UI, sans-serif';
    context.textAlign = 'left';
    context.fillText('Voxel surface preview · drag to rotate · wheel to zoom',12,height-12);
  }

  function shadeColor(hex, factor) {
    const value = hex.replace('#','');
    const channels = [0,2,4].map(i=>parseInt(value.slice(i,i+2),16));
    return 'rgb('+channels.map(v=>Math.max(0,Math.min(255,Math.round(v*factor))).join(',')+')';
  }

  function build(masks, geometryRecords, color) {
    if (!(masks instanceof Map) || !Array.isArray(geometryRecords) || geometryRecords.length < 2) {
      throw new Error('A segmentation mask and original CT geometry are required.');
    }
    const first = geometryRecords[0];
    const [rowSpacing,columnSpacing] = first.pixelSpacing.map(Number);
    const row = first.orientation.slice(0,3).map(Number);
    const column = first.orientation.slice(3,6).map(Number);
    const normal = [row[1]*column[2]-row[2]*column[1],row[2]*column[0]-row[0]*column[2],row[0]*column[1]-row[1]*column[0]];
    const gaps = geometryRecords.slice(1).map((g,i)=>g.projection-geometryRecords[i].projection);
    const sliceSpacing = gaps.slice().sort((a,b)=>a-b)[Math.floor(gaps.length/2)];
    if (!Number.isFinite(sliceSpacing) || sliceSpacing <= 0 ||
        geometryRecords.some(g=>g.rows!==first.rows||g.columns!==first.columns||
          g.orientation.some((v,i)=>Math.abs(v-first.orientation[i])>1e-4)||
          g.pixelSpacing.some((v,i)=>Math.abs(v-first.pixelSpacing[i])>1e-4))) {
      throw new Error('Inconsistent CT geometry; 3D preview was stopped.');
    }
    const rows=first.rows, columns=first.columns;
    const occupied = new Set();
    for (const [slice,mask] of masks) {
      if (!Number.isInteger(slice)||slice<0||slice>=geometryRecords.length||
          !(mask instanceof Uint8Array)||mask.length!==rows*columns) throw new Error('Mask does not match the original CT grid.');
      for(let i=0;i<mask.length;i++) if(mask[i]===1) occupied.add(slice*rows*columns+i);
    }
    if (occupied.size > 40000) throw new Error('3D preview is limited to 40,000 voxels at once. Hide/select a smaller structure or use the 2D views.');
    const has=(s,r,c)=>s>=0&&s<geometryRecords.length&&r>=0&&r<rows&&c>=0&&c<columns&&occupied.has(s*rows*columns+r*columns+c);
    const faces=[];
    const bounds={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};
    const dirs=[
      {d:[0,0,-1],corners:[[0,0,0],[0,1,0],[1,1,0],[1,0,0]],shade:.72},
      {d:[0,0,1],corners:[[0,0,1],[1,0,1],[1,1,1],[0,1,1]],shade:1.0},
      {d:[0,-1,0],corners:[[0,0,0],[1,0,0],[1,0,1],[0,0,1]],shade:.82},
      {d:[0,1,0],corners:[[0,1,0],[0,1,1],[1,1,1],[1,1,0]],shade:.92},
      {d:[-1,0,0],corners:[[0,0,0],[0,0,1],[0,1,1],[0,1,0]],shade:.62},
      {d:[1,0,0],corners:[[1,0,0],[1,1,0],[1,1,1],[1,0,1]],shade:.88}
    ];
    for(const key of occupied){
      const s=Math.floor(key/(rows*columns)), rem=key%(rows*columns), r=Math.floor(rem/columns), c=rem%columns;
      const x0=c*columnSpacing,x1=x0+columnSpacing;
      const y0=r*rowSpacing,y1=y0+rowSpacing;
      const z0=s*sliceSpacing,z1=z0+sliceSpacing;
      const xyz=[[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]];
      for(const side of dirs){
        if(has(s+side.d[2],r+side.d[1],c+side.d[0])) continue;
        const points=side.corners.map(([ix,iy,iz])=>xyz[ix+iy*3+iz*4] || [ix?x1:x0,iy?y1:y0,iz?z1:z0]);
        for(const p of points) for(let axis=0;axis<3;axis++){bounds.min[axis]=Math.min(bounds.min[axis],p[axis]);bounds.max[axis]=Math.max(bounds.max[axis],p[axis]);}
        faces.push({points,shade:side.shade});
      }
    }
    return {faces,bounds,color};
  }

  function update(masks, geometry, color) {
    const scene=build(masks,geometry,color);
    draw(scene);
    return {voxelCount:masks instanceof Map?[...masks.values()].reduce((n,m)=>n+m.reduce((a,v)=>a+(v===1),0),0):0,faceCount:scene.faces.length};
  }
  canvas.addEventListener('pointerdown',event=>{drag={x:event.clientX,y:event.clientY};canvas.setPointerCapture(event.pointerId);});
  canvas.addEventListener('pointermove',event=>{if(!drag)return;rotation.y+=(event.clientX-drag.x)*.012;rotation.x+=(event.clientY-drag.y)*.012;drag={x:event.clientX,y:event.clientY};if(lastScene)draw(lastScene);});
  const stop=()=>{drag=null;};
  canvas.addEventListener('pointerup',stop);canvas.addEventListener('pointercancel',stop);
  canvas.addEventListener('wheel',event=>{event.preventDefault();zoom=Math.max(.35,Math.min(3,zoom*(event.deltaY<0?1.1:.9)));if(lastScene)draw(lastScene);},{passive:false});
  function reset(){rotation={x:-.55,y:.7};zoom=1;if(lastScene)draw(lastScene);}
  resize();
  return {update,reset,resize,clear:()=>{lastScene=null;drawEmpty('Select a structure and calculate its 3D preview.');}};
}
