(function(){
 const $=id=>document.getElementById(id),params=new URLSearchParams(location.search),inviteToken=params.get('invite'),invitedEmail=(params.get('email')||'').trim().toLowerCase();
 if(!inviteToken||!invitedEmail){$('message').textContent='Invitation token or invited email is missing. Ask the restaurant owner for a new link.';$('authPanel').classList.add('hidden');return;}
 if(!window.FIREBASE_CONFIG||String(window.FIREBASE_CONFIG.apiKey).startsWith('REPLACE')){$('message').textContent='Firebase configuration is missing.';return;}
 const portal=firebase.initializeApp(window.FIREBASE_CONFIG,"restaurant-console");const auth=portal.auth();
 let handling=false;
 function message(value){$('message').textContent=value;}
 function verificationSettings(){return {url:location.origin+'/staff-join.html?invite='+encodeURIComponent(inviteToken)+'&email='+encodeURIComponent(invitedEmail),handleCodeInApp:false};}
 async function acceptIfVerified(user){
  if(handling||!user||user.email?.toLowerCase()!==invitedEmail)return;handling=true;
  try{
   await user.reload();
   if(!user.emailVerified){$('authPanel').classList.add('hidden');$('verifyPanel').classList.remove('hidden');$('verifyText').textContent='A verification email was sent to '+user.email+'. Verify it, then return here and click “I’ve verified my email”.';message('Waiting for email verification.');return;}
   const token=await user.getIdToken(true),response=await fetch('/api/team',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({action:'accept-invite',inviteToken})}),data=await response.json().catch(()=>({}));
   if(!response.ok)throw Error(data.error||'Could not accept invitation.');
   message('Invitation accepted. Opening the Staff Order Desk…');location.replace('/staff.html');
  }catch(error){message(error.message);}
  finally{handling=false;}
 }
 auth.onAuthStateChanged(async user=>{
  if(!user){$('authPanel').classList.remove('hidden');$('verifyPanel').classList.add('hidden');return;}
  $('email').value=invitedEmail;if(user.email?.toLowerCase()!==invitedEmail){$('authPanel').classList.remove('hidden');$('verifyPanel').classList.add('hidden');message('This invitation is for another account. Sign in using the invited email: '+invitedEmail);return;}await acceptIfVerified(user);
 });
 $('createAccount').onclick=async()=>{
  try{const email=$('email').value.trim().toLowerCase(),password=$('password').value;if(email!==invitedEmail)throw Error('Use the exact invited email address: '+invitedEmail);if(password.length<8)throw Error('Password must contain at least 8 characters.');
   const credential=await auth.createUserWithEmailAndPassword(email,password);
   await credential.user.sendEmailVerification(verificationSettings());
   $('authPanel').classList.add('hidden');$('verifyPanel').classList.remove('hidden');message('Verification email sent. Open it, verify your email, then return to this page.');
  }catch(error){message(error.message);}
 };
 $('signIn').onclick=async()=>{try{if($('email').value.trim().toLowerCase()!==invitedEmail)throw Error('Use the exact invited email address: '+invitedEmail);await auth.signInWithEmailAndPassword(invitedEmail,$('password').value);}catch(error){message(error.message);}};
 $('resendVerification').onclick=async()=>{try{const user=auth.currentUser;if(!user)throw Error('Sign in first.');await user.sendEmailVerification(verificationSettings());message('A new verification email was sent.');}catch(error){message(error.message);}};
 $('checkVerification').onclick=async()=>{const user=auth.currentUser;if(!user){message('Sign in with the invited account first.');return;}await acceptIfVerified(user);};
 $('signOut').onclick=async()=>{await auth.signOut();$('password').value='';message('Signed out. Sign in using the invited email.');};
})();