const sharp=require('sharp');
const {downloadMediaMessage}=require('@whiskeysockets/baileys');
const {box}=require('../font');
function quoted(m){const c=m.message?.extendedTextMessage?.contextInfo;if(!c?.quotedMessage)return null;return {key:{remoteJid:m.key.remoteJid,id:c.stanzaId,participant:c.participant,fromMe:false},message:c.quotedMessage};}
function register(reg){
 const imageTarget=m=>{const q=quoted(m);if(m.message?.imageMessage)return m;if(q?.message?.imageMessage)return q;return null;};
 const transform=(name,fn,description)=>reg(name,{category:'MEDIA',description,handler:async(s,m)=>{const t=imageTarget(m);if(!t)return s.sendMessage(m.key.remoteJid,{text:box('USAGE',['Attach or reply to an image, then use .'+name])},{quoted:m});const b=await downloadMediaMessage(t,'buffer',{});const image=await fn(sharp(b));const out=await image.png().toBuffer();await s.sendMessage(m.key.remoteJid,{image:out,caption:name.toUpperCase()+' complete.'},{quoted:m});}});
 transform('blur',x=>x.blur(8),'Blur an attached or replied image');
 transform('rotate',x=>x.rotate(90),'Rotate an image 90 degrees');
 transform('flip',x=>x.flip(),'Flip an image vertically');
 transform('mirror',x=>x.flop(),'Mirror an image horizontally');
 transform('pixelate',x=>x.metadata().then(m=>x.resize({width:Math.max(1,Math.floor((m.width||512)/24)),height:Math.max(1,Math.floor((m.height||512)/24)),fit:'inside'}).resize(m.width||512,m.height||512,{fit:'fill',kernel:'nearest'})),'Pixelate an image');
 transform('enhance',x=>x.normalize().modulate({saturation:1.15}).sharpen(),'Improve image contrast and sharpness');
 transform('colorize',x=>x.modulate({saturation:1.5,brightness:1.05}),'Boost image colour saturation');
 transform('crop',x=>x.metadata().then(m=>{const w=Math.min(m.width||512,m.height||512);return x.extract({left:Math.floor(((m.width||w)-w)/2),top:Math.floor(((m.height||w)-w)/2),width:w,height:w});}),'Crop an image to a centered square');
 reg('caption',{category:'MEDIA',description:'Add a caption to an attached or replied image',handler:async(s,m,a,t)=>{const q=quoted(m),target=m.message?.imageMessage?m:q?.message?.imageMessage?q:null;if(!target)return s.sendMessage(m.key.remoteJid,{text:box('USAGE',['Attach or reply to an image: .caption <text>'])},{quoted:m});const b=await downloadMediaMessage(target,'buffer',{});await s.sendMessage(m.key.remoteJid,{image:b,caption:t.slice(0,1000)},{quoted:m});}});
 reg('palette',{category:'MEDIA',description:'Show dominant colours in an attached image',handler:async(s,m)=>{const q=quoted(m),target=m.message?.imageMessage?m:q?.message?.imageMessage?q:null;if(!target)return s.sendMessage(m.key.remoteJid,{text:box('USAGE',['Attach or reply to an image: .palette'])},{quoted:m});const b=await downloadMediaMessage(target,'buffer',{}),{dominant}=await sharp(b).stats();const rgb=[dominant.r,dominant.g,dominant.b].map(v=>Math.round(v).toString(16).padStart(2,'0')).join('').toUpperCase();return s.sendMessage(m.key.remoteJid,{text:box('IMAGE PALETTE',['Dominant colour: #'+rgb])},{quoted:m});}});
 reg('qr',{category:'TOOLS',description:'Generate a QR code from text or URL',handler:async(s,m,a,t)=>{if(!t)return s.sendMessage(m.key.remoteJid,{text:box('USAGE',['.qr <text or URL>'])},{quoted:m});const qr=require('qrcode'),b=await qr.toBuffer(t,{width:512,margin:2});await s.sendMessage(m.key.remoteJid,{image:b,caption:'QR code generated.'},{quoted:m});}});
}
module.exports={register};