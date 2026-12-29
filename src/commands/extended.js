const store = require('../store');
const { isOwner } = require('./general');
const { box, toMonospace } = require('../font');
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const send = (s,m,t,lines) => s.sendMessage(m.key.remoteJid,{text:box(t,lines)},{quoted:m});
function calculate(input){
  const source=String(input||'').replace(/\s+/g,'');
  if(!source||source.length>200) throw new Error('Invalid expression');
  const tokens=source.match(/(?:\d+(?:\.\d*)?|\.\d+)|[()+*/%\-]/g)||[];
  if(tokens.join('')!==source) throw new Error('Invalid token');
  let i=0;
  function atom(){const t=tokens[i++];if(t==='+')return atom();if(t==='-')return -atom();if(t==='('){const v=expr();if(tokens[i++]!==')')throw new Error('Missing close parenthesis');return v;}if(t===undefined||! /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(t))throw new Error('Number expected');return Number(t);}
  function term(){let v=atom();while(['*','/','%'].includes(tokens[i])){const op=tokens[i++],n=atom();v=op==='*'?v*n:op==='/'?v/n:v%n;}return v;}
  function expr(){let v=term();while(['+','-'].includes(tokens[i])){const op=tokens[i++],n=term();v=op==='+'?v+n:v-n;}return v;}
  const result=expr();if(i!==tokens.length||!Number.isFinite(result))throw new Error('Invalid result');return result;
}

function register(reg) {
  const add = (name, category, description, handler) => reg(name,{category,description,handler});
  const support=(kind,s,m,t)=>{if(!t)return send(s,m,'USAGE',['.'+kind.replace(/\s/g,'')+' <message>']);store.log(kind,`From ${m.key.participant||m.key.remoteJid}: ${t.slice(0,2000)}`);const owner=String(store.getSessionSettings(s.sessionId).ownerNumber||store.getState().settings.ownerNumber||'').replace(/\D/g,'');if(owner)s.sendMessage(owner+'@s.whatsapp.net',{text:kind.toUpperCase()+': '+t.slice(0,2000)}).catch(()=>{});return send(s,m,'SUCCESS',['Your '+kind+' was saved for the bot owner.']);};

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
  add('topcmd','INFO','Show most-used commands',(s,m)=>{const rows=Object.entries(store.getState().stats.commandStats||{}).sort((a,b)=>b[1]-a[1]).slice(0,10).map(([n,v],i)=>(i+1)+'. .'+n+' — '+v);return send(s,m,'TOP COMMANDS',rows.length?rows:['No command usage recorded yet.']);});
  add('readmore','TEXT','Append a read-more separator',(s,m,a,t)=>send(s,m,'READ MORE',[t?t+'\n\n'+String.fromCharCode(8206).repeat(4001)+'\nRead more': 'Usage: .readmore <text>']));
  add('quote','FUN','Share an inspirational quote',(s,m)=>send(s,m,'QUOTE',[pick(['“Great things are done by a series of small things brought together.” — Vincent van Gogh','“It always seems impossible until it is done.” — Nelson Mandela','“Well done is better than well said.” — Benjamin Franklin'])]));
  add('compliment','FUN','Send a friendly compliment',(s,m)=>send(s,m,'COMPLIMENT',[pick(['You make a positive difference. ✨','Your effort deserves recognition. 🌟','You have a great energy. 💛'])]));
  add('fortune','FUN','Generate a light-hearted fortune',(s,m)=>send(s,m,'FORTUNE',[pick(['A useful opportunity may appear when you least expect it.','Patience will help you make a good decision.','A small act of kindness can brighten your day.'])]));
  add('trivia','FUN','Ask a general knowledge trivia question',(s,m)=>send(s,m,'TRIVIA',[pick(['Which planet is known as the Red Planet? Answer: Mars.','What is the largest ocean? Answer: Pacific Ocean.','How many sides does a hexagon have? Answer: Six.'])]));
  add('ship','FUN','Calculate a playful compatibility score',(s,m,a,t)=>send(s,m,'SHIP',[t?'Compatibility: '+Math.floor(Math.random()*101)+'% 💞':'Usage: .ship name1 name2']));
  add('setbio','OWNER','Set the WhatsApp profile status (owner only)',async(s,m,a,t)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);if(!t)return send(s,m,'USAGE',['.setbio <status text>']);try{await s.updateProfileStatus(t.slice(0,139));}catch(err){const message=String(err?.message||err);if(!(err instanceof SyntaxError&&/\\x04\\x0eSUCCESS|SUCCESS/.test(message)))throw err;}return send(s,m,'SUCCESS',['WhatsApp profile status updated.']);});
  add('settagline','OWNER','Save a bot tagline for this session (owner only)',(s,m,a,t)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);if(!t)return send(s,m,'USAGE',['.settagline <tagline>']);store.updateSessionSettings(s.sessionId,{tagline:t.slice(0,120)});return send(s,m,'SUCCESS',['Session tagline saved.']);});
  add('resetstats','OWNER','Reset the command execution counter (owner only)',(s,m)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);const st=store.getState();st.stats.commandsExecuted=0;st.stats.commandStats={};st.stats.userStats={};store.save();return send(s,m,'SUCCESS',['Command counter reset.']);});
  add('getpp','INFO','Show the profile picture of a mentioned or replied-to WhatsApp user',async(s,m)=>{
    const root=m.message?.ephemeralMessage?.message||m.message?.viewOnceMessage?.message||m.message?.viewOnceMessageV2?.message||m.message;
    const ctx=root?.extendedTextMessage?.contextInfo||m.message?.extendedTextMessage?.contextInfo||{};
    const mentioned=Array.isArray(ctx.mentionedJid)?ctx.mentionedJid:[];
    const quotedJid=ctx.fromMe
      ? String(s.user?.id||'').split(':')[0]
      : (ctx.participant||(!m.key.remoteJid?.endsWith('@g.us')&&ctx.stanzaId?m.key.remoteJid:null));
    const senderJid=m.key.participant||(!m.key.remoteJid?.endsWith('@g.us')?m.key.remoteJid:null);
    const candidates=[...mentioned,quotedJid,senderJid]
      .filter(Boolean)
      .map(id=>String(id).replace(/:\\d+(?=@)/,''));
    const targets=[...new Set(candidates)];
    if(!targets.length)return send(s,m,'PROFILE PICTURE',['Reply to a person\'s message or mention them with @ to fetch their profile picture.']);
    for(const id of targets){
      try{
        const url=await s.profilePictureUrl(id,'image');
        if(url)return s.sendMessage(m.key.remoteJid,{image:{url},caption:'🖼️ Profile picture of @'+id.split('@')[0],mentions:[id]},{quoted:m});
      }catch(_){}
    }
    return send(s,m,'PROFILE PICTURE',['No profile picture is available for that person. Their WhatsApp privacy settings may hide it.']);
  });
  add('myactivity','INFO','Show your command activity summary',(s,m)=>{const id=m.key.participant||m.key.remoteJid,n=store.getState().stats.userStats?.[id]||0;return send(s,m,'MY ACTIVITY',['Your commands: '+n,'Bot-wide commands: '+store.getState().stats.commandsExecuted]);});
  add('privacy','INFO','Show the WhatsApp account privacy settings',async(s,m)=>{if(typeof s.fetchPrivacySettings!=='function')return send(s,m,'PRIVACY',['This Baileys version does not expose privacy settings.']);const p=await s.fetchPrivacySettings();return send(s,m,'PRIVACY',Object.entries(p||{}).map(([k,v])=>k+': '+v));});
  add('weather','TOOLS','Get current weather for a city',async(s,m,a,t)=>{if(!t)return send(s,m,'USAGE',['.weather <city>']);const geo=await fetch('https://geocoding-api.open-meteo.com/v1/search?name='+encodeURIComponent(t)+'&count=1&language=en&format=json').then(r=>{if(!r.ok)throw Error('Geocoding service unavailable');return r.json();});const place=geo.results?.[0];if(!place)return send(s,m,'WEATHER',['Location not found.']);const data=await fetch('https://api.open-meteo.com/v1/forecast?latitude='+place.latitude+'&longitude='+place.longitude+'&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m').then(r=>{if(!r.ok)throw Error('Weather service unavailable');return r.json();});const v=data.current;return send(s,m,'WEATHER',[place.name+', '+(place.country||''),'Temperature: '+v.temperature_2m+'°C','Feels like: '+v.apparent_temperature+'°C','Humidity: '+v.relative_humidity_2m+'%','Wind: '+v.wind_speed_10m+' km/h','Precipitation: '+v.precipitation+' mm','Weather code: '+v.weather_code]);});
  add('define','TOOLS','Look up an English word definition',async(s,m,a,t)=>{const word=(t||'').trim().split(/\s+/)[0];if(!word)return send(s,m,'USAGE',['.define <word>']);const data=await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/'+encodeURIComponent(word)).then(r=>{if(!r.ok)throw Error('Definition not found');return r.json();});const entry=data[0],meaning=entry.meanings?.[0],def=meaning?.definitions?.[0];return send(s,m,'DEFINITION',[entry.word+' ('+(meaning?.partOfSpeech||'word')+')',def?.definition||'No definition found.',def?.example?'Example: '+def.example:'']);});
  add('shorten','TOOLS','Shorten a URL using is.gd',async(s,m,a,t)=>{if(!/^https?:\/\//i.test(t))return send(s,m,'USAGE',['.shorten https://example.com']);const url=await fetch('https://is.gd/create.php?format=simple&url='+encodeURIComponent(t)).then(r=>{if(!r.ok)throw Error('URL shortener unavailable');return r.text();});if(!url.startsWith('https://is.gd/'))throw Error(url);return send(s,m,'SHORT URL',[url]);});
  add('translate','TOOLS','Translate text using a configured LibreTranslate endpoint',async(s,m,a,t)=>{const endpoint=process.env.LIBRETRANSLATE_URL;if(!endpoint)return send(s,m,'NOT CONFIGURED',['Set LIBRETRANSLATE_URL on the server to enable translation.']);const to=(a[0]||'').toLowerCase();if(!to||!t)return send(s,m,'USAGE',['.translate <target-language-code> <text>']);const result=await fetch(endpoint.replace(/\/$/,'')+'/translate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q:t,source:'auto',target:to,format:'text'})}).then(r=>{if(!r.ok)throw Error('Translation service returned '+r.status);return r.json();});return send(s,m,'TRANSLATION',[result.translatedText||'No translation returned.']);});
  const { scheduleMessage } = require('../scheduler');
  const schedule=(s,m,ms,label)=>scheduleMessage({
    sessionId:s.sessionId,
    chatJid:m.key.remoteJid,
    text:'⏰ '+label,
    runAt:Date.now()+ms
  });
  add('timer','TOOLS','Set a persistent one-shot timer in seconds',async(s,m,a,t)=>{
    const sec=Number(a[0]);
    if(!Number.isInteger(sec)||sec<1||sec>86400)return send(s,m,'USAGE',['.timer <seconds> [message] (max 86400)']);
    try { schedule(s,m,sec*1000,t||'Timer finished.'); }
    catch(err) { return send(s,m,'ERROR',[err.message]); }
    return send(s,m,'TIMER',['Timer set for '+sec+' seconds. It will still run after a bot restart.']);
  });
  add('remind','TOOLS','Set a persistent one-shot reminder in minutes',async(s,m,a,t)=>{
    const min=Number(a[0]);
    if(!Number.isInteger(min)||min<1||min>1440||!t)return send(s,m,'USAGE',['.remind <minutes> <reminder> (max 1440)']);
    try { schedule(s,m,min*60000,'Reminder: '+t); }
    catch(err) { return send(s,m,'ERROR',[err.message]); }
    return send(s,m,'REMINDER',['I will remind you in '+min+' minute(s), even if the bot restarts.']);
  });
  add('news','TOOLS','Get headlines using a configured NewsAPI key',async(s,m,a,t)=>{const key=process.env.NEWS_API_KEY;if(!key)return send(s,m,'NOT CONFIGURED',['Set NEWS_API_KEY on the server to enable news headlines.']);const q=t||'general';const data=await fetch('https://newsapi.org/v2/everything?q='+encodeURIComponent(q)+'&language=en&pageSize=5&sortBy=publishedAt&apiKey='+encodeURIComponent(key)).then(r=>{if(!r.ok)throw Error('News provider returned '+r.status);return r.json();});return send(s,m,'LATEST NEWS',(data.articles||[]).slice(0,5).map((x,i)=>(i+1)+'. '+x.title+'\n'+x.url));});
  add('font','TEXT','Convert text to a monospace style',(s,m,a,t)=>send(s,m,'FONT',[t?toMonospace(t):'Usage: .font <text>']));
  add('hashtag','TEXT','Generate social media hashtags',(s,m,a,t)=>{const tags=(t.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).slice(0,12);return send(s,m,'HASHTAGS',[tags.length?tags.map(x=>'#'+x).join(' '):'Usage: .hashtag <topic>']);});
  add('summarize','TEXT','Create a short extractive summary',(s,m,a,t)=>{const sentences=t.split(/(?<=[.!?])\s+/).filter(Boolean);if(!sentences.length)return send(s,m,'USAGE',['.summarize <text>']);const selected=sentences.length<=3?sentences:[sentences[0],sentences[Math.floor((sentences.length-1)/2)],sentences[sentences.length-1]];return send(s,m,'SUMMARY',[selected.join(' ').slice(0,1500)]);});
  add('roast','FUN','Send a playful, non-personal roast',(s,m)=>send(s,m,'ROAST',[pick(['You bring everyone so much joy… when you leave the room. 😄','You have something on your chin… no, the third one. 😂','Your Wi-Fi signal has more connection than your plans. 😅'])]));
  add('character','FUN','Pick a fictional character',(s,m)=>send(s,m,'CHARACTER',[pick(['Sherlock Holmes','Luffy','Hermione Granger','Batman','Moana','Spider-Man','SpongeBob','Aang','Wednesday Addams'])]));
  add('story','FUN','Generate a short random story',(s,m)=>send(s,m,'STORY',[pick(['A curious traveller found a key beneath an old tree. It opened a door nobody had noticed before. Behind it was the beginning of a new adventure.','A tiny robot learned to grow flowers. Soon, the whole town came outside to help, and the empty street became a garden.','One rainy evening, a stranger returned a lost notebook. Inside was a map that led its owner back to a forgotten dream.'])]));
  add('getmsg','INFO','Show the text of a replied message',(s,m)=>{const q=m.message?.extendedTextMessage?.contextInfo?.quotedMessage;if(!q)return send(s,m,'USAGE',['Reply to a text message with .getmsg']);const t=q.conversation||q.extendedTextMessage?.text||q.imageMessage?.caption||q.videoMessage?.caption||'[No text content]';return send(s,m,'QUOTED MESSAGE',[t.slice(0,3000)]);});
  add('rank','INFO','Show your command-usage rank',(s,m)=>{const id=m.key.participant||m.key.remoteJid,rows=Object.entries(store.getState().stats.userStats||{}).sort((a,b)=>b[1]-a[1]),i=rows.findIndex(x=>x[0]===id),n=rows[i]?.[1]||0;return send(s,m,'YOUR RANK',['Rank: '+(i<0?'Unranked':(i+1)+' of '+rows.length),'Commands used: '+n]);});
  add('mylevel','FUN','Show your activity level',(s,m)=>{const id=m.key.participant||m.key.remoteJid,n=store.getState().stats.userStats?.[id]||0,level=Math.floor(n/10)+1;return send(s,m,'MY LEVEL',['Level: '+level,'Command XP: '+n,'Next level in: '+(10-(n%10))+' commands']);});
  add('ai','AI','Ask Groq AI a question',async(s,m,a,t)=>{const key=process.env.GROQ_API_KEY;if(!key)return send(s,m,'NOT CONFIGURED',['Set GROQ_API_KEY on Railway to enable AI.']);if(!t)return send(s,m,'USAGE',['.ai <question>']);const response=await fetch('https://api.groq.com/openai/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:process.env.GROQ_MODEL||'openai/gpt-oss-20b',messages:[{role:'user',content:t}],max_tokens:700,temperature:0.7})});if(!response.ok){const detail=await response.json().catch(()=>({}));const reason=detail.error?.message||('HTTP '+response.status);throw Error('Groq AI failed: '+reason);}const data=await response.json();return send(s,m,'AI RESPONSE',[data.choices?.[0]?.message?.content||'No response returned.']);});
  add('explain','TOOLS','Explain a topic using Groq AI',async(s,m,a,t)=>{if(!t)return send(s,m,'USAGE',['.explain <topic>']);const key=process.env.GROQ_API_KEY;if(!key)return send(s,m,'NOT CONFIGURED',['Set GROQ_API_KEY on Railway to enable AI explanations.']);const response=await fetch('https://api.groq.com/openai/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:process.env.GROQ_MODEL||'openai/gpt-oss-20b',messages:[{role:'system',content:'Explain clearly and concisely for a general audience.'},{role:'user',content:t}],max_tokens:700,temperature:0.7})});if(!response.ok){const detail=await response.json().catch(()=>({}));const reason=detail.error?.message||('HTTP '+response.status);throw Error('Groq AI failed: '+reason);}const data=await response.json();return send(s,m,'EXPLANATION',[data.choices?.[0]?.message?.content||'No explanation returned.']);});
  add('info','INFO','Show bot identity and runtime details',(s,m)=>{const x=store.getSessionSettings(s.sessionId);return send(s,m,'BOT INFO',[x.botName,'Version: '+x.version,'Prefix: '+x.prefix,'Node: '+process.version,'Commands executed: '+store.getState().stats.commandsExecuted]);});
  add('mysession','INFO','Show the current WhatsApp session identifier',(s,m)=>send(s,m,'MY SESSION',['Session: '+(s.sessionId||'unknown'),'WhatsApp account: '+(s.user?.id||'not connected')]));
  add('backup','OWNER','Send a JSON backup of bot settings (owner only)',async(s,m)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);const b=Buffer.from(store.backup(),'utf8');return s.sendMessage(m.key.remoteJid,{document:b,mimetype:'application/json',fileName:'king-veedour-backup.json',caption:'Bot settings backup'},{quoted:m});});
  add('checkupdate','INFO','Check the latest repository commit',async(s,m)=>{const r=await fetch('https://api.github.com/repos/mywhatsappbotsaeed/king-veedourmd1/commits/main',{headers:{'Accept':'application/vnd.github+json'}});if(!r.ok)throw Error('Could not check GitHub updates');const x=await r.json();return send(s,m,'UPDATE CHECK',['Latest main commit: '+x.sha.slice(0,12),'Commit: '+(x.commit?.message||'No message').split('\n')[0]]);});
  add('autoreactstatus','OWNER','Toggle automatic status reactions (owner only)',(s,m,a)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);const v=(a[0]||'').toLowerCase();if(!['on','off'].includes(v))return send(s,m,'USAGE',['.autoreactstatus on|off']);store.updateSessionSettings(s.sessionId,{autoReactStatus:v==='on'});return send(s,m,'SUCCESS',['Automatic status reactions '+v+'.']);});
  add('autoviewstatus','OWNER','Toggle automatic status views (owner only)',(s,m,a)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);const v=(a[0]||'').toLowerCase();if(!['on','off'].includes(v))return send(s,m,'USAGE',['.autoviewstatus on|off']);store.updateSessionSettings(s.sessionId,{autoViewStatus:v==='on'});return send(s,m,'SUCCESS',['Automatic status views '+v+'.']);});
  add('movie','MEDIA','Search for a movie using TMDB (requires API key)',async(s,m,a,t)=>{const key=process.env.TMDB_API_KEY;if(!key)return send(s,m,'NOT CONFIGURED',['Set TMDB_API_KEY on the server to enable movie search.']);if(!t)return send(s,m,'USAGE',['.movie <movie title>']);const data=await fetch('https://api.themoviedb.org/3/search/movie?api_key='+encodeURIComponent(key)+'&query='+encodeURIComponent(t)).then(r=>{if(!r.ok)throw Error('Movie provider returned '+r.status);return r.json();});const x=data.results?.[0];if(!x)return send(s,m,'MOVIE',['No matching movie found.']);return send(s,m,'MOVIE INFO',[x.title+' ('+(x.release_date||'release date unknown').slice(0,4)+')','Rating: '+(x.vote_average??'n/a')+'/10',x.overview||'No synopsis available.']);});
  add('save','TEXT','Save a replied message to the bot bookmark list',(s,m)=>{const q=m.message?.extendedTextMessage?.contextInfo?.quotedMessage;if(!q)return send(s,m,'USAGE',['Reply to a message with .save']);const text=q.conversation||q.extendedTextMessage?.text||q.imageMessage?.caption||q.videoMessage?.caption||'[Media message]';const st=store.getState();st.savedMessages=st.savedMessages||[];st.savedMessages.unshift({chat:m.key.remoteJid,sender:m.message?.extendedTextMessage?.contextInfo?.participant||'unknown',text:String(text).slice(0,3000),savedAt:Date.now()});st.savedMessages=st.savedMessages.slice(0,100);store.save();return send(s,m,'SAVED',['Message saved to the local bot bookmark list.']);});
  add('report','SUPPORT','Send a report to the bot owner',(s,m,a,t)=>support('report',s,m,t));
  add('feedback','SUPPORT','Send feedback to the bot owner',(s,m,a,t)=>support('feedback',s,m,t));
  add('bugreport','SUPPORT','Send a bug report to the bot owner',(s,m,a,t)=>support('bug report',s,m,t));
  add('pair','OWNER','Create a new WhatsApp session and pairing code (owner only)',async(s,m,a)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);const number=String(a[0]||'').replace(/\D/g,'');if(number.length<8||number.length>15)return send(s,m,'USAGE',['.pair <international phone number>']);const max=Math.max(1,Math.min(Number(store.getState().settings.maxSessions)||50,500));if(store.listSessions().length>=max)return send(s,m,'ERROR',['Maximum WhatsApp session capacity reached ('+max+').']);const wa=require('../whatsapp');let id;try{id=wa.createSession('Paired from WhatsApp command');await wa.startSession(id);const code=await wa.requestPairingCode(id,number);return send(s,m,'PAIRING CODE',['Session: '+id,'Number: +'+number,'Code: '+code,'Enter this code in WhatsApp → Linked devices → Link with phone number.']);}catch(err){if(id)wa.removeSession(id);return send(s,m,'PAIRING FAILED',[err.message]);}});
  add('delpair','OWNER','Remove a paired WhatsApp session (owner only)',async(s,m,a)=>{if(!isOwner(m,s))return send(s,m,'DENIED',['OWNER ONLY']);const id=String(a[0]||'');if(!/^[A-Za-z0-9_-]{10}$/.test(id))return send(s,m,'USAGE',['.delpair <10-character session ID>']);if(id===s.sessionId)return send(s,m,'DENIED',['You cannot remove the WhatsApp session currently running this command.']);const wa=require('../whatsapp');if(!store.getState().sessions[id])return send(s,m,'ERROR',['Session not found.']);await wa.logoutSession(id);wa.removeSession(id);return send(s,m,'SUCCESS',['Session '+id+' removed.']);});
  add('edit','TEXT','Edit a replied bot message',(s,m,a,t)=>{const ctx=m.message?.extendedTextMessage?.contextInfo;if(!ctx?.stanzaId||!t)return send(s,m,'USAGE',['Reply to one of the bot messages with .edit <new text>']);const bot=String(s.user?.id||'').split(':')[0],author=String(ctx.participant||'').split(':')[0];if(author!==bot)return send(s,m,'DENIED',['You can only edit messages sent by this bot.']);return s.sendMessage(m.key.remoteJid,{text:t.slice(0,4000),edit:{remoteJid:m.key.remoteJid,id:ctx.stanzaId,participant:ctx.participant,fromMe:true}});});
  add('bio','INFO','Show your WhatsApp About status',async(s,m)=>{const jid=String(s.user?.id||'').split(':')[0];if(!jid)return send(s,m,'BIO',['WhatsApp account unavailable.']);const rows=await s.fetchStatus(jid);const status=rows?.[0]?.status;return send(s,m,'BIO',[status?.status||'No About text is visible.',status?.setAt?'Updated: '+new Date(status.setAt).toLocaleString():'']);});
  add('meme','FUN','Send a random text meme',(s,m)=>send(s,m,'MEME',[pick(['Me: I will sleep early tonight. Also me at 2 AM: one more video. 😂','Monday has seven letters and somehow feels like seventy. 😭','My wallet and I are not on speaking terms. 💸'])]));
  add('screenshot','TOOLS','Capture a public webpage screenshot (free service; no API key required)',async(s,m,a,t)=>{
    let u;
    try { u = new URL(String(t || '').trim()); }
    catch (_) { return send(s,m,'USAGE',['.screenshot https://example.com']); }
    if (!['http:','https:'].includes(u.protocol) || u.username || u.password ||
      u.hostname === 'localhost' || u.hostname.endsWith('.local') ||
      /^127\\.|^10\\.|^192\\.168\\.|^169\\.254\\.|^172\\.(1[6-9]|2[0-9]|3[01])\\./.test(u.hostname) ||
      u.hostname === '[::1]') {
      return send(s,m,'ERROR',['Only public HTTP/HTTPS websites are allowed.']);
    }
    try {
      const response = await fetch('https://webshot.site/api/capture', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: u.toString(), format: 'png', mode: 'desktop_full' }),
        signal: AbortSignal.timeout(120000)
      });
      if (!response.ok) {
        let detail = 'Screenshot service returned HTTP ' + response.status + '.';
        try {
          const data = await response.json();
          if (data.error) detail = data.error;
        } catch (_) {}
        if (response.status === 429) {
          return send(s,m,'SCREENSHOT LIMIT',['The free screenshot limit has been reached. Please wait before trying again.',detail]);
        }
        if (response.status === 503) {
          return send(s,m,'SCREENSHOT BUSY',['The free screenshot service is temporarily busy. Please try again shortly.']);
        }
        return send(s,m,'SCREENSHOT FAILED',[detail]);
      }
      const contentType = String(response.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('image/')) {
        return send(s,m,'SCREENSHOT FAILED',['The screenshot service did not return an image. Please try again later.']);
      }
      const b = Buffer.from(await response.arrayBuffer());
      if (!b.length) return send(s,m,'SCREENSHOT FAILED',['The screenshot service returned an empty image.']);
      if (b.length > 8 * 1024 * 1024) {
        return send(s,m,'SCREENSHOT TOO LARGE',['The screenshot exceeds the 8 MB WhatsApp upload limit.']);
      }
      return s.sendMessage(m.key.remoteJid,{image:b,caption:'Screenshot: '+u.hostname},{quoted:m});
    } catch (err) {
      const message = err.name === 'TimeoutError' || err.name === 'AbortError'
        ? 'The webpage took too long to capture. Please try again.'
        : 'Could not reach the screenshot service. Please try again later.';
      return send(s,m,'SCREENSHOT FAILED',[message]);
    }
  });
}
module.exports={register,calculate};