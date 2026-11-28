const tokenKey='tornado-guesser-account-session-v1';
export function setupAccounts({request,onProfile,onStats}){
 const el=id=>document.getElementById(id);
 let token='';try{token=localStorage.getItem(tokenKey)||'';}catch{}
 let available=false;
 const remember=value=>{token=value;try{value?localStorage.setItem(tokenKey,value):localStorage.removeItem(tokenKey);}catch{}};
 const message=text=>{el('account-message').hidden=!text;el('account-message').textContent=text||'';};
 async function call(path,input){try{token=localStorage.getItem(tokenKey)||'';}catch{}return request(path,input,token);}
 async function refresh(){const profile=await call('profile');onProfile(profile);return profile;}
 async function submit(event){
 event.preventDefault();const intent=event.submitter?.value||'login';
 const form=el('account-form'),data=Object.fromEntries(new FormData(form));
 const buttons=form.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);message('Please wait…');
 try{
 const result=await call(intent,data);remember(result.token);onProfile(result);form.reset();el('pin-note').textContent='Use a PIN just for Tornado Guesser.';message('');
 if(result.recoveryCode){el('account-recovery').hidden=false;el('account-recovery-code').textContent=result.recoveryCode;}
 }catch(error){message(error.message);}finally{buttons.forEach(b=>b.disabled=false);}
 }
 function generate(){const n=new Uint32Array(1);do{crypto.getRandomValues(n);}while(n[0]>=4294000000);const pin=String(n[0]%1000000).padStart(6,'0');el('pin').value=pin;el('pin-note').textContent='Your PIN: '+pin+'. Save it before creating your account.';}
 el('generate-pin').addEventListener('click',generate);
 function activate(){
 if(available)return;available=true;
 el('account-form').addEventListener('submit',submit);
 
 el('account-recover-toggle').addEventListener('click',()=>{const box=el('recovery-fields');box.hidden=!box.hidden;el('recover-account').hidden=box.hidden;});
 el('sign-out').addEventListener('click',async()=>{try{await call('logout',{});remember('');el('account-recovery').hidden=true;onProfile({username:null,history:[],total:0});}catch(e){message(e.message);}});
 }
 function render(profile){
 el('account-form').hidden=Boolean(profile.username);el('sign-out').hidden=!profile.username;
 el('account-button').textContent=profile.username?'Account':'Sign in';
 el('account-state').textContent=profile.username?'Signed in as '+profile.username+'. Saved runs sync when you sign in on another browser.':'Create an account to save completed runs across browsers. Guest play is still available.';
 el('round-summary').textContent=profile.total+' saved account runs';
 let stats=el('account-player-stats');if(!stats){stats=document.createElement('button');stats.id='account-player-stats';stats.type='button';stats.className='button primary';stats.textContent='Player stats / share';el('account-state').after(stats);}stats.hidden=!profile.username;stats.onclick=()=>onStats?.(profile.username);
 const history=el('history');history.replaceChildren();
 if(!profile.history.length){history.textContent=profile.username?'Finish a run and save its score to start your history.':'You can register an existing guest gamertag if nobody has registered it yet. Earlier leaderboard scores are linked to your account automatically.';return;}
 const table=document.createElement('table');const header=table.createTHead().insertRow();for(const label of ['Mode / date','Score','']){const th=document.createElement('th');th.textContent=label;header.append(th);}
 const body=table.createTBody();for(const run of profile.history){const row=body.insertRow();row.insertCell().textContent=({all:'Photo Challenge',iconic:'Iconic EF4 / EF5',recent:'Past Year',daily:'Daily Challenge',rating:'Guess the EF Rating'}[run.mode]||run.mode)+' · '+(run.day || (Number(run.savedAt)>0 && Number.isFinite(new Date(Number(run.savedAt)).valueOf()) ? new Date(Number(run.savedAt)).toLocaleDateString() : 'Earlier run'));row.insertCell().textContent=run.mode==='rating'?run.points+'/'+(run.scoringVersion===163?25:15)+' · '+run.exact+' exact':Number(run.averageMiles).toFixed(1)+' mi';const roundsCell=row.insertCell();if(run.mode==='daily'&&run.day){const button=document.createElement('button');button.type='button';button.className='button outline';button.textContent='View / share';button.addEventListener('click',()=>{el('account-dialog').close?.();el('daily-lookup-tag').value=profile.username;el('daily-lookup-date').value=run.day;el('daily-lookup-dialog').showModal();el('daily-lookup-form').requestSubmit();});roundsCell.append(button);}}history.append(table);
 }
 return {activate,refresh,render,get token(){try{token=localStorage.getItem(tokenKey)||'';}catch{}return token;},get available(){return available;}};
}
