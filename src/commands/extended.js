const store = require('../store');
const { isOwner } = require('./general');
const { box } = require('../font');
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const send = (s,m,t,lines) => s.sendMessage(m.key.remoteJid,{text:box(t,lines)},{quoted:m});
function calculate(input){
  const source=String(input||'').replace(/\\s+/g,'');
  if(!source||source.length>200) throw new Error('Invalid expression');
  const tokens=source.match(/(?:\\d+(?:\\.\\d*)?|\\.\\d+)|[()+*/%\\-]/g)||[];
  if(tokens.join('')!==source) throw new Error('Invalid token');
  let i=0;
  function atom(){const t=tokens[i++];if(t==='+')return atom();if(t==='-')return -atom();if(t==='('){const v=expr();if(tokens[i++]!==')')throw new Error('Missing close parenthesis');return v;}if(t===undefined||! /^(?:\\d+(?:\\.\\d*)?|\\.\\d+)$/.test(t))throw new Error('Number expected');return Number(t);}
  function term(){let v=atom();while(['*','/','%'].includes(tokens[i])){const op=tokens[i++],n=atom();v=op==='*'?v*n:op==='/'?v/n:v%n;}return v;}
  function expr(){let v=term();while(['+','-'].includes(tokens[i])){const op=tokens[i++],n=term();v=op==='+'?v+n:v-n;}return v;}
  const result=expr();if(i!==tokens.length||!Number.isFinite(result))throw new Error('Invalid result');return result;
}

function register(reg) {
  const add = (name, category, description, handler) => reg(name,{category,description,handler});
  add('time','INFO','Show the current time',(s,m)=>send(s,m,'TIME',[new Date().toLocaleTimeString()]));
  add('date','INFO','Show the current date',(s,m)=>send(s,m,'DATE',[new Date().toLocaleDateString()]));
  add('day','INFO','Show the current weekday',(s,m)=>send(s,m,'DAY',[new Date().toLocaleDateString(undefined,{weekday:'long'})]));
  add('version','INFO','Show bot version',(s,m)=>send(s,m,'VERSION',[store.getSessionSettings(s.sessionId).version || '5.0.0']));
  add('systeminfo','INFO','Show runtime information',(s,m)=>send(s,m,'SYSTEM INFO',['Node: '+process.version,'Platform: '+process.platform,'Architecture: '+process.arch]));
  add('uptimeinfo','INFO','Show process uptime',(s,m)=>{const n=Math.floor(process.uptime());return send(s,m,'UPTIME',[Math.floor(n/3600)+'h '+Math.floor(n%3600/60)+'m '+n%60+'s']);});
  add('listcommands','INFO','List all registered commands',(s,m)=>{const all=require('./index').listCommands();return send(s,m,'COMMANDS',['Registered: '+all.length,all.map(c=>'.'+c.name).join('  ')]);});
  add('upper','TEXT','Convert text to uppercase',(s,m,a,t)=>send(s,m,'UPPER',[t?t.toUpperCase():'Usage: .upper <text>']));
  add('capitalizefirst','TEXT','Capitalize the first character',(s,m,a,t)=>send(s,m,'TEXT',[t?t.charAt(0).toUpperCase()+t.slice(1):'Usage: .capitalizefirst <text>']));
  add('uncapitalize','TEXT','Convert text to lowercase',(s,m,a,t)=>send(s,m,'TEXT',[t?t.toLowerCase():'Usage: .uncapitalize <text>']));
  add('reverse','TEXT','Reverse supplied text',(s,m,a,t)=>send(s,m,'REVERSED',[t?[...t].reverse().join(''):'Usage: .reverse <text>']));
  add('count','TEXT','Count characters and words',(s,m,a,t)=>send(s,m,'TEXT STATS',['Characters: '+t.length,'Words: '+(t.trim()?t.trim().split(/\s+/).length:0)]));
  add('coinflip','FUN','Flip a coin',(s,m)=>send(s,m,'COIN FLIP',[pick(['Heads 🪙','Tails 🪙'])]));
  add('dice','FUN','Roll a six-sided die',(s,m)=>send(s,m,'DICE',['You rolled: '+(1+Math.floor(Math.random()*6))]));
  add('eightball','FUN','Ask the magic eight ball',(s,m,a,t)=>send(s,m,'8 BALL',[t?pick(['Yes.','No.','Definitely.','Ask again later.','It is uncertain.']):'Ask a question after .eightball']));
  add('choose','FUN','Choose randomly from options',(s,m,a,t)=>send(s,m,'CHOICE',[t?pick(t.split('|').map(x=>x.trim()).filter(Boolean)):'Usage: .choose option 1 | option 2']));
  add('random','FUN','Generate a random number',(s,m,a)=>{const min=Number(a[0]||1),max=Number(a[1]||100);if(!Number.isInteger(min)||!Number.isInteger(max)||max<min||max-min>1000000)return send(s,m,'USAGE',['.random [min] [max]']);return send(s,m,'RANDOM',[String(Math.floor(Math.random()*(max-min+1))+min)]);});
  add('truth','FUN','Get a truth question',(s,m)=>send(s,m,'TRUTH',[pick(['What is one thing you have never told anyone?','What is your biggest fear?','What is your most embarrassing moment?'])]));
  add('dare','FUN','Get a harmless dare',(s,m)=>send(s,m,'DARE',[pick(['Do your best dance for 20 seconds.','Say three nice things about someone here.','Speak in a funny accent for one minute.'])]));
  add('joke','FUN','Tell a clean joke',(s,m)=>send(s,m,'JOKE',[pick(['Why did the computer get cold? It left its Windows open.','Why was the maths book sad? It had too many problems.','What do you call a sleeping bull? A bulldozer.'])]));
  add('motivate','FUN','Share a motivational message',(s,m)=>send(s,m,'MOTIVATION',[pick(['Small progress is still progress. Keep going.','Your next step matters more than yesterday’s setback.','Stay consistent; results take time.'])]));
  add('fact','FUN','Share a general knowledge fact',(s,m)=>send(s,m,'FACT',[pick(['Octopuses have three hearts.','A day on Venus is longer than its year.','Honey can remain stable for a very long time when properly stored.'])]));
  add('emoji','FUN','Send a random emoji',(s,m)=>send(s,m,'EMOJI',[pick(['😀','😂','🔥','💯','🌟','🚀','💙','🎉'])]));
  add('calc','TOOLS','Calculate basic arithmetic',(s,m,a,t)=>{try{return send(s,m,'CALCULATOR',[String(calculate(t))]);}catch(_){return send(s,m,'USAGE',['.calc <arithmetic expression>']);}});
  add('password','TOOLS','Generate a random password (owner only)',(s,m,a)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);const n=Math.max(12,Math.min(Number(a[0])||20,64)),chars='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*';let out='';for(let i=0;i<n;i++)out+=chars[Math.floor(Math.random()*chars.length)];return send(s,m,'PASSWORD',[out,'Keep it private and do not reuse it.']);});
  add('mode','OWNER','Set private or public mode (owner only)',(s,m,a)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);const mode=(a[0]||'').toLowerCase();if(!['public','private'].includes(mode))return send(s,m,'USAGE',['.mode public|private']);store.updateSessionSettings(s.sessionId,{mode});return send(s,m,'MODE',['Mode set to '+mode+'.']);});
  add('maintenance','OWNER','Toggle maintenance flag (owner only)',(s,m,a)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);const v=(a[0]||'').toLowerCase();if(!['on','off'].includes(v))return send(s,m,'USAGE',['.maintenance on|off']);store.updateSessionSettings(s.sessionId,{maintenance:v==='on'});return send(s,m,'MAINTENANCE',['Maintenance '+v+'.']);});
  add('disablecmd','OWNER','Disable a registered command (owner only)',(s,m,a)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);const n=(a[0]||'').toLowerCase();if(!require('./index').registry.has(n))return send(s,m,'ERROR',['Unknown command.']);store.setCommandEnabled(n,false);return send(s,m,'SUCCESS',['.'+n+' disabled.']);});
  add('enablecmd','OWNER','Enable a registered command (owner only)',(s,m,a)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);const n=(a[0]||'').toLowerCase();if(!require('./index').registry.has(n))return send(s,m,'ERROR',['Unknown command.']);store.setCommandEnabled(n,true);return send(s,m,'SUCCESS',['.'+n+' enabled.']);});
  add('afk','GENERAL','Set an away status',(s,m,a,t)=>{const st=store.getState();st.afk=st.afk||{};st.afk[m.key.participant||m.key.remoteJid]={text:t||'I am away right now.',since:Date.now()};store.save();return send(s,m,'AFK',['Away status enabled.']);});
  add('back','GENERAL','Clear your away status',(s,m)=>{const st=store.getState();if(st.afk)delete st.afk[m.key.participant||m.key.remoteJid];store.save();return send(s,m,'WELCOME BACK',['Your away status has been cleared.']);});
  add('tagme','INFO','Mention your WhatsApp account',(s,m)=>{const id=m.key.participant||m.key.remoteJid;return s.sendMessage(m.key.remoteJid,{text:'@'+id.split('@')[0],mentions:[id]},{quoted:m});});
  add('chatid','INFO','Show this chat identifier',(s,m)=>send(s,m,'CHAT ID',[m.key.remoteJid]));
  add('myjid','INFO','Show your WhatsApp identifier',(s,m)=>send(s,m,'MY JID',[m.key.participant||m.key.remoteJid]));
  add('msginfo','INFO','Show information about a replied message',(s,m)=>{const x=m.message?.extendedTextMessage?.contextInfo;if(!x?.stanzaId)return send(s,m,'USAGE',['Reply to a message with .msginfo']);return send(s,m,'MESSAGE INFO',['Message ID: '+x.stanzaId,'Sender: '+(x.participant||'not available')]);});
  add('botstats','INFO','Show bot usage statistics',(s,m)=>{const x=store.getState();return send(s,m,'BOT STATS',['Commands executed: '+x.stats.commandsExecuted,'Active sessions: '+store.listSessions().length,'Stored logs: '+x.logs.length]);});
  add('memoryinfo','INFO','Show process memory usage',(s,m)=>{const x=process.memoryUsage();return send(s,m,'MEMORY INFO',['RSS: '+Math.round(x.rss/1048576)+' MB','Heap used: '+Math.round(x.heapUsed/1048576)+' MB','Heap total: '+Math.round(x.heapTotal/1048576)+' MB']);});
  add('diskinfo','INFO','Show disk usage for the bot data volume',async(s,m)=>{const fs=require('fs');try{const x=await fs.promises.statfs(process.cwd());return send(s,m,'DISK INFO',['Total: '+Math.round(x.blocks*x.bsize/1073741824)+' GB','Free: '+Math.round(x.bavail*x.bsize/1073741824)+' GB']);}catch(_){return send(s,m,'DISK INFO',['Disk statistics are unavailable on this host.']);}});
  add('commandstats','INFO','Show total executed commands',(s,m)=>send(s,m,'COMMAND STATS',['Total executed: '+store.getState().stats.commandsExecuted]));
  add('topcmd','INFO','Show command usage summary',(s,m)=>send(s,m,'TOP COMMANDS',['Per-command ranking is not tracked yet.','Total commands executed: '+store.getState().stats.commandsExecuted]));
  add('readmore','TEXT','Append a read-more separator',(s,m,a,t)=>send(s,m,'READ MORE',[t?t+'\n\n'+String.fromCharCode(8206).repeat(4001)+'\nRead more': 'Usage: .readmore <text>']));
  add('quote','FUN','Share an inspirational quote',(s,m)=>send(s,m,'QUOTE',[pick(['“Great things are done by a series of small things brought together.” — Vincent van Gogh','“It always seems impossible until it is done.” — Nelson Mandela','“Well done is better than well said.” — Benjamin Franklin'])]));
  add('compliment','FUN','Send a friendly compliment',(s,m)=>send(s,m,'COMPLIMENT',[pick(['You make a positive difference. ✨','Your effort deserves recognition. 🌟','You have a great energy. 💛'])]));
  add('fortune','FUN','Generate a light-hearted fortune',(s,m)=>send(s,m,'FORTUNE',[pick(['A useful opportunity may appear when you least expect it.','Patience will help you make a good decision.','A small act of kindness can brighten your day.'])]));
  add('trivia','FUN','Ask a general knowledge trivia question',(s,m)=>send(s,m,'TRIVIA',[pick(['Which planet is known as the Red Planet? Answer: Mars.','What is the largest ocean? Answer: Pacific Ocean.','How many sides does a hexagon have? Answer: Six.'])]));
  add('ship','FUN','Calculate a playful compatibility score',(s,m,a,t)=>send(s,m,'SHIP',[t?'Compatibility: '+Math.floor(Math.random()*101)+'% 💞':'Usage: .ship name1 name2']));
  add('setbio','OWNER','Set the WhatsApp profile status (owner only)',async(s,m,a,t)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);if(!t)return send(s,m,'USAGE',['.setbio <status text>']);await s.updateProfileStatus(t.slice(0,139));return send(s,m,'SUCCESS',['WhatsApp profile status updated.']);});
  add('settagline','OWNER','Save a bot tagline for this session (owner only)',(s,m,a,t)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);if(!t)return send(s,m,'USAGE',['.settagline <tagline>']);store.updateSessionSettings(s.sessionId,{tagline:t.slice(0,120)});return send(s,m,'SUCCESS',['Session tagline saved.']);});
  add('resetstats','OWNER','Reset the command execution counter (owner only)',(s,m)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);const st=store.getState();st.stats.commandsExecuted=0;store.save();return send(s,m,'SUCCESS',['Command counter reset.']);});
  add('getpp','INFO','Show a WhatsApp profile picture',(s,m)=>{const id=m.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0]||m.key.participant||m.key.remoteJid;return s.profilePictureUrl(id,'image').then(url=>s.sendMessage(m.key.remoteJid,{image:{url},caption:'Profile picture'},{quoted:m})).catch(()=>send(s,m,'PROFILE PICTURE',['No profile picture is available.']));});
  add('myactivity','INFO','Show your bot command activity summary',(s,m)=>send(s,m,'MY ACTIVITY',['Bot-wide commands executed: '+store.getState().stats.commandsExecuted,'This build does not yet track per-user activity.']));
  add('privacy','INFO','Show privacy guidance',(s,m)=>send(s,m,'PRIVACY',['Messages are processed by the connected bot session.','Never share passwords or verification codes.','The dashboard owner can view bot activity logs.']));
}
module.exports={register};