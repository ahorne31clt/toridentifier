import test from 'node:test';
import assert from 'node:assert/strict';
import {sendNativeImage,shareImageFile} from '../share-image-actions.mjs';
const events=new EventTarget();global.window=events;
global.FileReader=class{readAsDataURL(file){this.result='data:image/png;base64,iVBORw0KGgo=';queueMicrotask(()=>this.onload());}};
const file=new File(['PNG'],'result.png',{type:'image/png'});
test('Native image sharing sends only PNG data, waits for matching acknowledgement, and handles cancellation and denied Photos access',async()=>{
 window.nativeSavePhotosSupported=true;let received;
 window.webkit={messageHandlers:{native:{postMessage(body){received=body;queueMicrotask(()=>{window.dispatchEvent(new CustomEvent('native-image-result',{detail:{requestId:'other-request',success:true}}));window.dispatchEvent(new CustomEvent('native-image-result',{detail:{requestId:body.requestId,success:true,message:'Saved to Photos.'}}));});}}}};
 const result=await sendNativeImage(file,'saveImage');assert.equal(result.message,'Saved to Photos.');assert.equal(received.type,'saveImage');assert.equal(received.data,'iVBORw0KGgo=');assert.ok(!('text' in received));
 window.webkit.messageHandlers.native.postMessage=body=>queueMicrotask(()=>window.dispatchEvent(new CustomEvent('native-image-result',{detail:{requestId:body.requestId,success:false,cancelled:true}})));
 assert.equal((await shareImageFile(file)).cancelled,true);
 window.webkit.messageHandlers.native.postMessage=body=>queueMicrotask(()=>window.dispatchEvent(new CustomEvent('native-image-result',{detail:{requestId:body.requestId,success:false,message:'Photos access is off.'}})));
 await assert.rejects(sendNativeImage(file,'saveImage'),/Photos access is off/);
});
test('Mobile browser sharing passes a file without a text attachment',async()=>{
 delete window.webkit;let payload;Object.defineProperty(global,'navigator',{configurable:true,value:{share:async value=>{payload=value}}});
 await shareImageFile(file);assert.deepEqual(Object.keys(payload),['files']);assert.equal(payload.files[0],file);
});
