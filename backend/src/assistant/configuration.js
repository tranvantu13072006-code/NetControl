import {spawn} from 'node:child_process';
import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
import {approvedGroqModels} from './groqModelPool.js';

export const groqSettingsFile=resolve(fileURLToPath(new URL('../../../',import.meta.url)),'.local/assistant-groq/settings.dpapi.json');
export const cloudPrivacyVersion='filtered-intent-v1';
const availabilityFile=resolve(groqSettingsFile,'../availability.json');
async function readAvailability(){
  let raw;try{raw=await readFile(availabilityFile,'utf8');}catch(e){if(e.code==='ENOENT')return null;throw Error('GROQ_AVAILABILITY_UNREADABLE');}
  try{if(raw.length>16000)throw Error();const state=JSON.parse(raw);if(state.version!==1||!Array.isArray(state.models)||state.models.length>3)throw Error();return state;}catch{throw Error('GROQ_AVAILABILITY_INVALID');}
}
async function persistAvailability(state){
  const temporary=availabilityFile+'.'+randomUUID()+'.tmp';
  try{await writeFile(temporary,JSON.stringify(state),{flag:'wx',mode:0o600});await rename(temporary,availabilityFile);}finally{await unlink(temporary).catch(()=>{});}
}

export async function unprotectGroqKey(encrypted){
  if(process.platform!=='win32')throw Error('GROQ_DPAPI_WINDOWS_REQUIRED');
  const script=`$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security
    $data=[Convert]::FromBase64String([Console]::In.ReadToEnd())
    $plain=[Security.Cryptography.ProtectedData]::Unprotect($data,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    try{[Console]::Out.Write([Convert]::ToBase64String($plain))}finally{[Array]::Clear($plain,0,$plain.Length)}`;
  return new Promise((resolveKey,reject)=>{
    const child=spawn(join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    let output='';const timer=setTimeout(()=>child.kill(),10000);
    child.stdout.setEncoding('utf8');child.stdout.on('data',part=>{output+=part;if(output.length>4096)child.kill();});child.stdin.on('error',()=>{});
    child.once('error',()=>{clearTimeout(timer);reject(Error('GROQ_KEY_DECRYPT_FAILED'));});
    child.once('close',code=>{clearTimeout(timer);if(code!==0||!/^[A-Za-z0-9+/]+=*$/.test(output)||output.length>4096)return reject(Error('GROQ_KEY_DECRYPT_FAILED'));
      const bytes=Buffer.from(output,'base64');try{resolveKey(bytes.toString('utf8'));}finally{bytes.fill(0);output='';}});
    child.stdin.end(encrypted);
  });
}

// No network calls or database access. Never log the returned object: it holds
// the key only in backend memory. The private file is outside the repository.
export async function readGroqConfiguration({file=groqSettingsFile,load=readFile,decrypt=unprotectGroqKey,loadAvailability=readAvailability}={}){
  let raw;try{raw=await load(file,'utf8');}catch(error){if(error.code==='ENOENT')return null;if(['EPERM','EACCES'].includes(error.code))throw Error('GROQ_SETTINGS_ACCESS_DENIED');throw Error('GROQ_SETTINGS_UNREADABLE');}
  if(typeof raw!=='string'||raw.length>16000)throw Error('GROQ_SETTINGS_INVALID');
  let c;try{c=JSON.parse(raw.replace(/^\uFEFF/,''));}catch{throw Error('GROQ_SETTINGS_INVALID');}
  if(c.enabled===false)return null;
  if(c.version!==1||c.enabled!==true||c.scope!=='MAIN_FILTERED_INTENTS'||c.privacyVersion!==cloudPrivacyVersion||c.freeQuotaConfirmed!==true||c.keyProtection!=='DPAPI_CURRENT_USER'||
    typeof c.protectedKey!=='string'||!/^[A-Za-z0-9+/]{80,12000}={0,2}$/.test(c.protectedKey)||typeof c.model!=='string'||!/^[A-Za-z0-9_./-]{1,100}$/.test(c.model)||
    !Number.isSafeInteger(c.maxRequests)||c.maxRequests<1||c.maxRequests>30)throw Error('GROQ_SETTINGS_INVALID');
  const apiKey=await decrypt(c.protectedKey);
  if(!/^gsk_[A-Za-z0-9_-]{16,200}$/.test(apiKey))throw Error('GROQ_KEY_INVALID');
  const fallbackModels=c.fallbackModels??(approvedGroqModels.includes(c.model)?approvedGroqModels.filter(m=>m!==c.model):[]);
  if(!Array.isArray(fallbackModels)||fallbackModels.length>2||fallbackModels.some(m=>!approvedGroqModels.includes(m)))throw Error('GROQ_SETTINGS_INVALID');
  const state=await loadAvailability();
  const availabilityState=state&&(state.configurationId??null)!==(c.configurationId??null)?{...state,models:state.models.map(m=>({...m,disabled:false}))}:state;
  return {apiKey,model:c.model,fallbackModels,maxRequests:c.maxRequests,scope:c.scope,privacyVersion:cloudPrivacyVersion,availabilityState,
    persistAvailability:state=>persistAvailability({...state,configurationId:c.configurationId??null})};
}

