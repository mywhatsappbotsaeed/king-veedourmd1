const { isOwner } = require('./general');
const { box } = require('../font');
const groupOnly = (jid) => typeof jid === 'string' && jid.endsWith('@g.us');
const normalizeJid=id=>String(id||'').replace(/:\\d+(?=@)/,'');
async function admin(sock,jid,who){const m=await sock.groupMetadata(jid),target=normalizeJid(who);const p=m.participants.find(x=>normalizeJid(x.id)===target);return !!p&&(p.admin==='admin'||p.admin==='superadmin');}
async function botAdmin(sock,jid){
  const metadata=await sock.groupMetadata(jid);
  const user=sock.user||{};
  const identities=[user.id,user.lid,user.phoneNumber].filter(Boolean).map(normalizeJid);
  const phone=user.phoneNumber||(String(user.id||'').endsWith('@s.whatsapp.net')?user.id:null);
  if(phone&&sock.signalRepository?.lidMapping?.getLIDForPN){
    try{const lid=await sock.signalRepository.lidMapping.getLIDForPN(normalizeJid(phone));if(lid)identities.push(normalizeJid(lid));}catch(_){}
  }
  return metadata.participants.some(p=>
    [p.id,p.lid,p.phoneNumber].filter(Boolean).some(id=>identities.includes(normalizeJid(id)))&&
    (p.admin==='admin'||p.admin==='superadmin')
  );
}
const reply=(s,m,t,a)=>s.sendMessage(m.key.remoteJid,{text:box(t,a)},{quoted:m});
const target=(m)=>m.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0]||m.message?.extendedTextMessage?.contextInfo?.participant;
async function allowed(s,m){const j=m.key.remoteJid;if(!groupOnly(j)){await reply(s,m,'ERROR',['GROUPS ONLY']);return false;}if(!(await admin(s,j,m.key.participant||m.key.remoteJid).catch(()=>false))&&!isOwner(m,s)){await reply(s,m,'DENIED',['GROUP ADMIN ONLY']);return false;}if(!(await botAdmin(s,j).catch(()=>false))){await reply(s,m,'ERROR',['Make the bot a group admin first.']);return false;}return true;}
function register(reg){
  reg('delete',{category:'GROUP',description:'Delete a replied message (group admin only)',handler:async(s,m)=>{if(!await allowed(s,m))return;const ctx=m.message?.extendedTextMessage?.contextInfo;if(!ctx?.stanzaId)return reply(s,m,'USAGE',['Reply to a message with .delete']);await s.sendMessage(m.key.remoteJid,{delete:{remoteJid:m.key.remoteJid,id:ctx.stanzaId,participant:ctx.participant||m.key.participant,fromMe:false}});}});
  reg('kick',{category:'GROUP',description:'Remove a mentioned or replied member (group admin only)',handler:async(s,m)=>{if(!await allowed(s,m))return;const who=target(m);if(!who)return reply(s,m,'USAGE',['Mention or reply to a member: .kick']);const r=await s.groupParticipantsUpdate(m.key.remoteJid,[who],'remove');return reply(s,m,'KICK',[`Result: ${r?.[0]?.status||'requested'}`]);}});
  reg('add',{category:'GROUP',description:'Add a phone number to the group (group admin only)',handler:async(s,m,a)=>{if(!await allowed(s,m))return;const n=(a[0]||'').replace(/\D/g,'');if(n.length<8||n.length>15)return reply(s,m,'USAGE',['.add <international number>']);const r=await s.groupParticipantsUpdate(m.key.remoteJid,[n+'@s.whatsapp.net'],'add');return reply(s,m,'ADD',[`Result: ${r?.[0]?.status||'requested'}`]);}});
  reg('mute',{category:'GROUP',description:'Restrict group messaging to admins (group admin only)',handler:async(s,m)=>{if(!await allowed(s,m))return;await s.groupSettingUpdate(m.key.remoteJid,'announcement');return reply(s,m,'GROUP',['Group muted: only admins can send messages.']);}});
  reg('unmute',{category:'GROUP',description:'Allow all members to send messages (group admin only)',handler:async(s,m)=>{if(!await allowed(s,m))return;await s.groupSettingUpdate(m.key.remoteJid,'not_announcement');return reply(s,m,'GROUP',['Group unmuted: all members can send messages.']);}});
  reg('membercount',{category:'GROUP',description:'Show the group member count',handler:async(s,m)=>{if(!groupOnly(m.key.remoteJid))return reply(s,m,'ERROR',['GROUPS ONLY']);const x=await s.groupMetadata(m.key.remoteJid);return reply(s,m,'MEMBERS',[String(x.participants.length)]);}});
  reg('tagadmins',{category:'GROUP',description:'Mention all group admins',handler:async(s,m)=>{if(!groupOnly(m.key.remoteJid))return reply(s,m,'ERROR',['GROUPS ONLY']);const x=await s.groupMetadata(m.key.remoteJid),a=x.participants.filter(p=>p.admin),ids=a.map(p=>p.id);return s.sendMessage(m.key.remoteJid,{text:box('GROUP ADMINS',ids.map(id=>'@'+id.split('@')[0])),mentions:ids},{quoted:m});}});
  reg('groupname',{category:'GROUP',description:'Change the group name (group admin only)',handler:async(s,m,a,t)=>{if(!await allowed(s,m))return;if(!t)return reply(s,m,'USAGE',['.groupname <new name>']);await s.groupUpdateSubject(m.key.remoteJid,t.slice(0,100));return reply(s,m,'SUCCESS',['Group name updated.']);}});
  reg('groupdesc',{category:'GROUP',description:'Change the group description (group admin only)',handler:async(s,m,a,t)=>{if(!await allowed(s,m))return;if(!t)return reply(s,m,'USAGE',['.groupdesc <new description>']);await s.groupUpdateDescription(m.key.remoteJid,t.slice(0,2048));return reply(s,m,'SUCCESS',['Group description updated.']);}});
  reg('lock',{category:'GROUP',description:'Allow only admins to edit group info (group admin only)',handler:async(s,m)=>{if(!await allowed(s,m))return;await s.groupSettingUpdate(m.key.remoteJid,'locked');return reply(s,m,'GROUP',['Group info editing restricted to admins.']);}});
  reg('unlock',{category:'GROUP',description:'Allow all members to edit group info (group admin only)',handler:async(s,m)=>{if(!await allowed(s,m))return;await s.groupSettingUpdate(m.key.remoteJid,'unlocked');return reply(s,m,'GROUP',['Group info editing opened to members.']);}});
}
module.exports={register};