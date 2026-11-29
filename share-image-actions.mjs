const nativeBridge=()=>window.webkit?.messageHandlers?.native;
const readData=file=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('Could not prepare the image. Please try again.'));reader.readAsDataURL(file);});
export async function sendNativeImage(file,type){
 const data=await readData(file),requestId=crypto.randomUUID();
 return new Promise((resolve,reject)=>{
  const finish=()=>{clearTimeout(timer);window.removeEventListener('native-image-result',receive);};
  const receive=event=>{const result=event.detail;if(result?.requestId!==requestId)return;finish();if(result.success||result.cancelled)resolve(result);else reject(Error(result.message||'Image action failed. Try again.'));};
  const timer=setTimeout(()=>{finish();reject(Error('No response from the app. Close the share sheet and try again.'));},120000);
  window.addEventListener('native-image-result',receive);
  try{nativeBridge().postMessage({type,data,requestId});}catch(error){finish();reject(error);}
 });
}
export async function shareImageFile(file){
 if(nativeBridge()){
  // Older app builds do not acknowledge image actions; retain their share support.
  if(!window.nativeSavePhotosSupported){nativeBridge().postMessage({type:'shareImage',data:await readData(file)});return {};}
  return sendNativeImage(file,'shareImage');
 }
 await navigator.share({files:[file]});return {};
}
export function setupPhotoSave({download,status,getFile}){
 const button=document.createElement('button');button.type='button';button.className='button primary';button.textContent='Save to Photos';button.hidden=true;download.before(button);
 const hint=document.createElement('p');hint.className='photo-save-hint';hint.style.cssText='font-size:13px;line-height:1.5;flex-basis:100%;margin:8px 0 0;color:inherit';hint.hidden=true;download.parentElement.append(hint);
 let saving=false;
 function update(){const file=getFile(),native=Boolean(nativeBridge()&&window.nativeSavePhotosSupported);button.hidden=!(file&&native);if(native)download.hidden=true;hint.hidden=!file;hint.textContent=native?'Save directly to Photos, or share the image to another app.':'On iPhone, tap Share image, then Save Image to add it to Photos. Download PNG saves a file.';}
 async function save(){const file=getFile();if(!file||saving)return;saving=true;button.disabled=true;status.textContent='Saving to Photos…';try{const result=await sendNativeImage(file,'saveImage');if(file===getFile())status.textContent=result.message||'Saved to Photos.';}catch(error){if(file===getFile())status.textContent=error.message;}finally{saving=false;button.disabled=false;}}
 button.addEventListener('click',save);download.addEventListener('click',event=>{if(nativeBridge()&&window.nativeSavePhotosSupported){event.preventDefault();save();}});
 return {update};
}
