export function visibleLogoBounds(data,width,height){
  let left=width,top=height,right=-1,bottom=-1;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(data[(y*width+x)*4+3]){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);}
  return right<0?null:{left,top,width:right-left+1,height:bottom-top+1};
}

export function bindLogoImageTransfer({dropzone,onFiles,pasteTarget=dropzone.ownerDocument}){
  dropzone.addEventListener('click',event=>{if(!event?.target?.closest?.('button,input'))dropzone.focus();});
  const images=data=>{
    const files=data?.files?.length?Array.from(data.files):Array.from(data?.items||[]).filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter(Boolean);
    return files.filter(file=>file.type?.startsWith('image/')||!file.type&&/\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(file.name||''));
  };
  pasteTarget.addEventListener('paste',event=>{
    const editable=event.target?.closest?.('input,textarea,[contenteditable]:not([contenteditable="false"])');
    if(event.defaultPrevented||editable&&!(editable.tagName==='INPUT'&&editable.type==='file'))return;
    const files=images(event.clipboardData);if(!files.length)return;
    event.preventDefault();return onFiles(files);
  });
  const dragover=event=>{
    if(!Array.from(event.dataTransfer?.types||[]).includes('Files'))return;
    event.preventDefault();event.dataTransfer.dropEffect='copy';dropzone.classList.add('drag-over');
  };
  dropzone.addEventListener('dragenter',dragover);
  dropzone.addEventListener('dragover',dragover);
  dropzone.addEventListener('dragleave',event=>{if(!dropzone.contains(event.relatedTarget))dropzone.classList.remove('drag-over');});
  dropzone.addEventListener('drop',event=>{
    event.preventDefault();dropzone.classList.remove('drag-over');
    const files=images(event.dataTransfer);if(files.length)return onFiles(files);
  });
}

export function bindImageColorPicker(root){
  const find=id=>root.querySelector('#color-reference-'+id);
  const canvas=find('canvas'),context=canvas.getContext('2d',{willReadFrequently:true});
  const loupe=find('loupe'),zoom=loupe.querySelector('canvas').getContext('2d');
  const buttons=[...root.querySelectorAll('[data-color-eyedropper]')];
  const names={product:'产品颜色',carton:'彩盒颜色'};
  let target='product',loaded=false,revision=0,point={x:0,y:0};
  const input=()=>root.querySelector(`#custom-${target}-color`);
  function expand(open){
    find('body').hidden=!open;find('toggle').setAttribute('aria-expanded',String(open));
    find('toggle').lastElementChild.textContent=open?'收起 ⌃':'展开 ⌄';
  }
  function hint(){find('status').textContent=loaded?`点击图片，填入${names[target]}；可拖入或粘贴替换`:'点击取色区后可粘贴图片';}
  function showImage(show){
    loaded=show;find('empty').hidden=show;find('loaded').hidden=!show;
    find('error').hidden=true;find('pin').hidden=true;loupe.hidden=true;
    find('hex').textContent='—';find('swatch').style.backgroundColor='transparent';hint();
  }
  for(const button of buttons){
    const field=root.querySelector(`#custom-${button.dataset.colorEyedropper}-color`);
    const refresh=()=>{button.disabled=field.disabled;};
    new MutationObserver(refresh).observe(field,{attributes:true,attributeFilter:['disabled']});refresh();
    button.addEventListener('click',()=>{
      if(field.disabled)return;
      target=button.dataset.colorEyedropper;
      buttons.forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
      expand(true);hint();
    });
  }
  async function loadFile(file){
    if(!file)return;
    const request=++revision,url=URL.createObjectURL(file),image=new Image();
    try{
      image.src=url;await image.decode();
      if(request!==revision)return;
      canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
      context.drawImage(image,0,0);point={x:Math.floor(canvas.width/2),y:Math.floor(canvas.height/2)};
      find('name').textContent=file.name||'粘贴的图片';showImage(true);expand(true);
    }catch{
      if(request===revision){find('error').textContent='图片无法读取，请换一张图片';find('error').hidden=false;}
    }finally{URL.revokeObjectURL(url);}
  }
  function sample(x,y){
    point={x:Math.max(0,Math.min(canvas.width-1,Math.floor(x))),y:Math.max(0,Math.min(canvas.height-1,Math.floor(y)))};
    const rgba=context.getImageData(point.x,point.y,1,1).data;
    const hex=rgba[3]?'#'+[...rgba].slice(0,3).map(value=>value.toString(16).padStart(2,'0')).join('').toUpperCase():null;
    find('hex').textContent=hex||'透明像素';find('swatch').style.backgroundColor=hex||'transparent';
    zoom.imageSmoothingEnabled=false;zoom.clearRect(0,0,81,81);
    zoom.drawImage(canvas,point.x-4,point.y-4,9,9,0,0,81,81);
    return hex;
  }
  function pointer(event){
    const rect=canvas.getBoundingClientRect();
    return sample((event.clientX-rect.left)*canvas.width/rect.width,(event.clientY-rect.top)*canvas.height/rect.height);
  }
  function pin(){
    find('pin').hidden=false;find('pin').style.left=`${(point.x+.5)/canvas.width*100}%`;find('pin').style.top=`${(point.y+.5)/canvas.height*100}%`;
  }
  find('image').addEventListener('pointermove',event=>{
    if(!loaded)return;
    pointer(event);const rect=canvas.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top;
    loupe.style.left=Math.max(0,Math.min(rect.width-87,x+101>rect.width?x-101:x+14))+'px';
    loupe.style.top=Math.max(0,y-99)+'px';loupe.hidden=event.pointerType==='touch';
  });
  find('image').addEventListener('pointerleave',()=>{loupe.hidden=true;});
  find('image').addEventListener('click',event=>{
    if(!loaded||root.hidden)return;
    if(input().disabled){find('status').textContent='当前颜色暂不可编辑';return;}
    const hex=event.detail?pointer(event):sample(point.x,point.y);
    if(!hex){find('status').textContent='该像素完全透明，请选择有颜色的位置';return;}
    input().value=hex;input().dispatchEvent(new Event('input',{bubbles:true}));
    find('status').textContent=`已填入${names[target]} ${hex}`;pin();loupe.hidden=true;
  });
  find('image').addEventListener('keydown',event=>{
    const direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
    if(!loaded||!direction)return;
    event.preventDefault();sample(point.x+direction[0],point.y+direction[1]);pin();
  });
  find('toggle').addEventListener('click',()=>expand(find('body').hidden));
  for(const id of ['choose','replace'])find(id).addEventListener('click',()=>find('file').click());
  find('file').addEventListener('change',event=>{loadFile(event.target.files[0]);event.target.value='';});
  find('remove').addEventListener('click',()=>{revision++;canvas.width=canvas.height=1;showImage(false);find('dropzone').focus();});
  bindLogoImageTransfer({dropzone:find('dropzone'),pasteTarget:root,onFiles:files=>loadFile(files[0])});
}
