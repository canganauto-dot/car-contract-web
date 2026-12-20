import webpush from "npm:web-push@3.6.7";
import {projection,activeContractData,paymentConflict} from "./finance.ts";
import {validVariableRules} from "./variable-schema.js";
import {PDFDocument} from "npm:pdf-lib@1.17.1";
// All privileged operations derive the actor from Supabase Auth on this server.
const root = Deno.env.get("SUPABASE_URL")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
const origin = "https://canganauto-dot.github.io";
// Only production origins. Never authorize arbitrary Pages previews or share headers across requests.
const webOrigins = new Set([origin,"https://bakheet-contracts.pages.dev"]);
const responseHeaders = {"Vary":"Origin","Cache-Control":"no-store",
 "Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json"};
class Failure extends Error {constructor(public status:number,message:string,public archiveDraftVersion?:number){super(message)}}
async function upstream(path:string,method:string,key:string,body?:unknown,bearer=key){
 const response=await fetch(root+path,{method,headers:{apikey:key,Authorization:"Bearer "+bearer,"Content-Type":"application/json"},
 body:body===undefined?undefined:JSON.stringify(body)});
 const data=await response.json().catch(()=>null);
 if(data?.code==="archive_confirm_draft" && Number.isSafeInteger(data.version)){
  throw new Failure(409,"للمستند مسودة تعديل تخص موظفاً آخر.",data.version);
 }
 if(!response.ok){
  const code=data?.code;
  if(code==="55P03")throw new Failure(409,"يجري تغيير كلمة المرور. انتظر قليلاً ثم سجّل الدخول مجدداً.");
  if(code==="P4033")throw new Failure(409,"يتطلب إصدار هذا العقد استمارة منشورة ومعتمدة. راجع حالة الاستمارة المرتبطة.");
  if(code==="P4032")throw new Failure(409,"هذا المستند قيد التعديل لدى موظف آخر. افتحه مجدداً بعد إنهاء التعديل.");
  if(code==="P4031")throw new Failure(409,"تعذّر تأكيد اعتماد بيانات العقد. حدّث الصفحة وافتح المسودة ثم اضغط إصدار.");
  if(code==="repeat_pending")throw new Failure(409,"أُرسلت بيانات الصفقة الجديدة للاعتماد. يمكن لمدير الفرع أو مدير النظام مراجعتها من العقود المرتبطة بالاستمارة.");
  if(response.status===409 && code==="archive_open_draft")throw new Failure(409,"للمستند تعديل مفتوح. يجب أن ينهيه الموظف الذي فتحه أو يحذف مسودته قبل حذف المستند.");
  if(response.status===409 && code==="archive_stale")throw new Failure(409,"تغيّرت نسخة المستند. راجع النسخة المحدّثة قبل اختيار الحذف مجدداً.");
  if(code==="PT409"){
   const messages:Record<string,string>={
    "Draft has been removed":"حُذفت هذه المسودة. يمكنك مراجعة المحذوفات.",
    "Document was removed":"حُذف هذا المستند من سجل الفرع.",
    "Restore the archived document first":"استعد المستند من المحذوفات أولاً، ثم استعد هذا العنصر.",
    "Trash item is no longer available":"لم يعد العنصر في المحذوفات. قد يكون استعيد أو انتهت مهلة الاستعادة.",
    "Trash item changed":"تغيّرت حالة العنصر. افتح المحذوفات مجدداً.",
    "The archived revision changed. Reopen it before confirming the print":"تغيّرت نسخة العقد. افتح النسخة الحالية من الأرشيف قبل تأكيد الطباعة."
   };
   if(Object.hasOwn(messages,data?.message))throw new Failure(409,messages[data.message]);
  }
  if(code==="PT410")throw new Failure(410,"انتهت مهلة استعادة القالب. حدّث قائمة القوالب.");
  if(code==="PT409")throw new Failure(409,"تغيّرت البيانات أو الاسم مستخدم. حدّث القائمة ثم راجع تعديلاتك.");
  console.error("Upstream error",path.split("?")[0],response.status,code);
  if(code==="57014" && path==="/rest/v1/rpc/contract_archive" && /statement timeout/i.test(data?.message||""))
    throw new Failure(504,"انتهت مهلة طلب الأرشيف. أعد المحاولة.");
  if(code==="P3010")throw new Failure(409,"مرّ أسبوع على الطلب. يمكن تحديث الإنجاز فقط.");
  if(code==="P3011")throw new Failure(409,"لا توجد وكالات واصلة ضمن الاختيار.");
  if(code==="P3012")throw new Failure(409,"تغيّر الطلب أو انتهت مهلة الطباعة. أعد فتح المعاينة.");
  if(code==="P3013")throw new Failure(409,"هذا العدد قيد الطباعة حالياً. حاول بعد اكتمال الطلب.");
  if(code==="P3002")throw new Failure(409,"انتهت مهلة تعديل الاستمارة وهي ساعتان من أول نشر.");
  if(code==="P3003"||data?.message==="Choose an active salesperson in this branch")throw new Failure(400,"اختر موظف مبيعات نشطاً من الفرع.");
  if(code==="P3001")throw new Failure(409,"انتهت مهلة إعادة النشر. بقيت تعديلاتك محفوظة في المسودة.");
  const status=code==="42501"?403:code==="40001"||code==="23505"?409:typeof code==="string" && /^(22|23)/.test(code)?400:response.status;
  throw new Failure(status,status===403?"لا تملك صلاحية هذه العملية.":status===409?"تغيّرت البيانات أو الاسم مستخدم. حدّث القائمة.":status===429?"محاولات كثيرة. حاول لاحقاً.":"تعذّر إكمال الطلب.");
 }
 return data;
}
const rpc=(name:string,body:unknown)=>upstream("/rest/v1/rpc/"+name,"POST",service,body);
const portal=async(actor:string|null,action:string,payload:unknown={})=>{
 const result=await rpc("contract_portal",{actor,action,payload});
 if(action==="session" && result){
  result.formsWorkspace=result.companies?.some((c:{department?:string})=>typeof c.department==="string")===true;
  result.documentPages=true;
 }
 return result;
};
const username=(value:unknown)=>{const name=String(value||"").trim().toLowerCase();if(!/^[a-z0-9][a-z0-9_.-]{2,39}$/.test(name))throw new Failure(400,"اسم المستخدم من ٣ إلى ٤٠ حرفاً إنكليزياً أو رقماً.");return name};
const password=(value:unknown)=>{if(typeof value!=="string" || value.length<8 || value.length>128)throw new Failure(400,"أدخل كلمة مرور بطول ٨ إلى ١٢٨ من الأرقام أو الأحرف أو الرموز.");return value;};
async function confirmPassword(user:{id:string,email:string},current:unknown){
 if(typeof current!=="string"||!current.length||current.length>128)throw new Failure(400,"أدخل كلمة المرور الحالية.");
 try{
  const proof=await upstream("/auth/v1/token?grant_type=password","POST",anon,{email:user.email,password:current});
  if(proof.user?.id===user.id)return;
 }catch(error){if(!(error instanceof Failure)||![400,401].includes(error.status))throw error;}
 throw new Failure(400,"كلمة المرور الحالية غير صحيحة.");
}
// Forms move into the contract editor as business inputs only. Identity, numbering,
// print state, templates and attachment paths are assigned separately by the server.
function formFields(source:Record<string,unknown>,strictPhoto=true){
 const keys=("printCompanyId contractType contractDate buyer buyerPhone buyerId buyerIdDate buyerIdFrom buyerAddress district street house "+
 "guarantor guarantorId guarantorIdDate guarantorIdFrom guarantorAddress guarantorPhone guarantorDistrict guarantorStreet guarantorHouse "+
 "externalSellerCompany externalBuyerCompany externalSeller externalSellerAddress externalSellerPhone externalSellerId externalBuyer externalBuyerAddress externalBuyerPhone externalBuyerId externalKeys externalPurchaseDate externalWaiverDate "+
 "oldCar oldVin oldModel oldColor oldMileage oldPlate cashSplit car brand color model plate mileage vin total deposit firstDate payment count intervalMonths phaseEnabled phaseCount phasePayment phaseSecondCount "+
 "firstAuto agencyChoice exchangeOldDebt formSellerId formFees formInstallmentNote cashReceived cashDueDate cashTransferNote exchangeManual exchangePayer exchangePaymentNote warrantyYears noWarranty notes").split(" ");
 const data:Record<string,unknown>={};
 if(source.customerPhoto){
  if(typeof source.customerPhoto==="string" && source.customerPhoto.length<=200000 && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(source.customerPhoto)){
   data.customerPhoto=source.customerPhoto;
  }else if(strictPhoto){throw new Failure(400,"اختر صورة زبون صالحة وأعد المحاولة.");}
 }
 for(const key of keys){const v=source[key];if(typeof v==="string"||typeof v==="boolean"||typeof v==="number")data[key]=v;}
 if(source.plateCompanyMode==="manual"||source.plateCompanyMode==="auto")data.plateCompanyMode=source.plateCompanyMode;
 for(const key of ["plateRegionOverride","oldPlateRegionOverride"]){
  if(typeof source[key]==="string"&&["","north","baghdad","other"].includes(source[key] as string))data[key]=source[key];
 }
 if(strictPhoto&&source.formPhotos!==undefined){
  if(!Array.isArray(source.formPhotos)||source.formPhotos.length>24)throw new Failure(400,"تسمح الاستمارة بأربع وعشرين صورة مرفقة.");
  data.formPhotos=source.formPhotos.map(item=>({id:item?.id,kind:item?.kind}));
 }
 if(source.bookValues && typeof source.bookValues==="object" && !Array.isArray(source.bookValues)){
  data.bookValues=Object.fromEntries(Object.entries(source.bookValues).filter(([k,v])=>/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(k)&&!Object.hasOwn(Object.prototype,k)&&["string","number","boolean"].includes(typeof v)));
 }
 for(const key of ["extras","cashPayments"]){
  const rows=source[key];if(!Array.isArray(rows))continue;
  data[key]=rows.slice(0,4).map(r=>({amount:String(r?.amount??""),date:String(r?.date??""),label:String(r?.label??"دفعة"),enabled:!!r?.amount}));
 }
 return data;
}
function cleanLayout(p:Record<string,any>){
 const allowed=new Set("approvedLayout pages cashTemplate exchangeTemplate externalPages transferLetter scheduleTemplate companySheets printLayouts contractTemplates variableLabels paperFields bookFieldsLayout detachedSheetHeads".split(" "));
 if(p.scope==="contract:template-catalog"){
  if(p.layout?.variableRules!==undefined&&!validVariableRules(p.layout.variableRules))
    throw new Failure(400,"راجع تعريفات المتغيرات ونطاقات التنسيق قبل الحفظ.");
  const retired=p.layout?.retiredTemplates,colors=p.layout?.bookColors??{};
  if(!colors||typeof colors!=="object"||Array.isArray(colors)||Object.entries(colors).some(([key,color])=>
    !/^book:[0-9]{1,16}$/.test(key)||typeof color!=="string"||!/^#[a-f0-9]{6}$/i.test(color)))
    throw new Failure(400,"لون الكتاب غير صالح.");
  if(p.action!=="publish"||!Array.isArray(retired)||!Array.isArray(p.layout.pages)||p.layout.pages.length||
    retired.some((scope:unknown)=>typeof scope!=="string"||!(/^(?:contract:[A-Za-z0-9_-]{1,128}|book:\d{1,16})$/.test(scope))||scope===p.scope)||
    Object.keys(p.layout).some(key=>!["pages","retiredTemplates","approvedLayout","retiredAt","bookColors","variableRules"].includes(key)))
    throw new Failure(400,"قائمة القوالب المحذوفة غير صالحة.");
  return;
 }
 if(p.layout?.initialBranches!==undefined){
  const branches=p.layout.initialBranches;
  if(p.action!=="publish"||!/^book:[0-9]{1,16}$/.test(p.scope)||branches!=="all"&&
    (!Array.isArray(branches)||!branches.length||branches.some((id:unknown)=>typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id))))
    throw new Failure(400,"حدّد الفروع التي سيُتاح لها الكتاب.");
  allowed.add("initialBranches");
 }
 if(p.layout?.detachedSheetHeads && (!Array.isArray(p.layout.detachedSheetHeads)||p.layout.detachedSheetHeads.some((s:any)=>!s||typeof s.sheetCode!=="string"||!Array.isArray(s.nodes)||!Number.isSafeInteger(s.sheetVersion))))throw new Failure(400,"سجل رموز الصفحات غير صالح.");
 if(!p.layout || typeof p.layout!=="object" || Array.isArray(p.layout) || Object.keys(p.layout).some(k=>!allowed.has(k)))throw new Failure(400,"تصميم غير صالح.");
 const groups=[p.layout.pages,...["externalPages","companySheets"].filter(k=>p.layout[k]).map(k=>p.layout[k]),
 ...["cashTemplate","exchangeTemplate","scheduleTemplate","transferLetter"].filter(k=>p.layout[k]).map(k=>[p.layout[k]])];
 for(const pages of groups)if(!Array.isArray(pages)||new Set(pages.map(x=>x?.id)).size!==pages.length||pages.some(x=>!Number.isInteger(x?.id)||!Array.isArray(x.nodes)||x.nodes.some((n:unknown)=>!n||typeof n!=="object")))throw new Failure(400,"صفحات التصميم غير صالحة.");
}
async function createAccount(actor:string|null,action:string,p:Record<string,any>){
 const pass=password(p.password),handle=action==="bootstrap"?"admin":username(p.username);
 const alias=crypto.randomUUID()+"@staff.invalid";
 if(action==="bootstrap")await portal(null,"bootstrap_check",{secret:p.secret});
 else await portal(actor,"can_create",{company:p.company});
 const created=await upstream("/auth/v1/admin/users","POST",service,{email:alias,password:pass,email_confirm:true});
 const id=created.id||created.user?.id; if(!id)throw new Failure(503,"تعذّر تأكيد إنشاء حساب الدخول.");
 try{
  const {password:_unused,...safe}=p;
  if(action==="create")await rpc("contract_staff_assignment",{actor,action,p:{...safe,username:handle,target:id}});
  else await portal(actor,action,{...safe,username:handle,target:id});
 }catch(error){
  // A confirmed DB rejection rolls back membership creation. Leave a disabled-by-default
  // unbound identity alone on ambiguous network failures to avoid deleting a committed user.
  if(error instanceof Failure && [400,403,409].includes(error.status))await upstream("/auth/v1/admin/users/"+id,"DELETE",service).catch(()=>{});
  throw error;
 }
 return {id};
}
// Read the session ID only after GoTrue has authenticated this exact token.
function sessionId(token:string){
 try{return JSON.parse(atob(token.split(".")[1].replaceAll("-","+").replaceAll("_","/"))).session_id||null;}
 catch{return null;}
}
const credentialState=(id:string,token:string,claim=false)=>rpc("staff_password_state",{actor:id,sid:sessionId(token),claim_change:claim});
function requireCurrent(state:{status:string}){
 if(state.status!=="ok")throw new Failure(401,"انتهت الجلسة. سجّل الدخول لتحديث كلمة المرور.");
}
async function closeAuthSession(token:string){
 // The SQL gate already prevents access. Release the server-side session and refresh token as well.
 try{const res=await fetch(root+"/auth/v1/logout?scope=local",{method:"POST",headers:{apikey:anon,Authorization:"Bearer "+token},signal:AbortSignal.timeout(3500)});await res.body?.cancel();}
 catch{/* A subsequent request is still denied by the database. */}
}
async function signIn(p:Record<string,any>){
 const name=username(p.username);
 if(typeof p.password!=="string"||p.password.length>128)throw new Failure(401,"راجع اسم المستخدم وكلمة المرور.");
 const email=await portal(null,"identity",{username:name})||"unused@staff.invalid";
 try{return await upstream("/auth/v1/token?grant_type=password","POST",anon,{email,password:p.password});}
 catch(e){if(e instanceof Failure&&e.status===429)throw e;throw new Failure(401,"راجع اسم المستخدم وكلمة المرور.");}
}
function rotatedPassword(next:unknown,current:string){
 if(typeof next!=="string"||[...next].length<8||next.length>128||!(/\p{L}/u.test(next)&&/\p{Nd}/u.test(next)))
   throw new Failure(400,"اختر كلمة مرور من ٨ أحرف على الأقل، تتضمن حرفاً ورقماً.");
 if(next===current)throw new Failure(400,"اختر كلمة مرور تختلف عن الحالية.");
 return next;
}
// The only administrative deadline is midnight. Respect the database clock boundary on every cached grant.
const checkedSessions=new Map<string,{until:number,state:{status:string,dueAt?:string}}>();
async function actor(req:Request,fresh=false){
 const token=req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
 if(!token)throw new Failure(401,"سجّل الدخول.");
 const user=await upstream("/auth/v1/user","GET",anon,undefined,token);
 if(!user?.id)throw new Failure(401,"سجّل الدخول.");
 const key=user.id+":"+(sessionId(token)||token),hit=checkedSessions.get(key);
 if(!fresh&&hit&&hit.until>Date.now())return {user,passwordState:hit.state};
 const passwordState=await credentialState(user.id,token);
 if(passwordState.status==="ok"){
   if(checkedSessions.size>=512)checkedSessions.delete(checkedSessions.keys().next().value!);
   checkedSessions.set(key,{until:Math.min(Date.now()+30000,Date.parse(passwordState.cacheUntil)-1000),state:passwordState});
 }else{checkedSessions.delete(key);await closeAuthSession(token);}
 requireCurrent(passwordState);
 return {user,passwordState};
}
const archive=(actor:string,action:string,p:Record<string,any>)=>rpc("contract_archive",{actor,action,p});
const fileHeaders={apikey:service,Authorization:"Bearer "+service};
const storage=(path:string)=>root+"/storage/v1/object/contract-archive/"+path;
async function digest(data:ArrayBuffer){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),b=>b.toString(16).padStart(2,"0")).join("");}
async function upload(req:Request){
 const {user}=await actor(req), p=Object.fromEntries(new URL(req.url).searchParams);
 if(p.purpose!=="signed_pdf"||Number(req.headers.get("content-length"))>15000000)throw new Failure(400,"راجع نوع الملف وحجمه.");
 const transfer=Boolean(p.transfer);
 const scan=(action:string,args:Record<string,unknown>)=>rpc("workspace_tools",{actor:user.id,action,p:{...args,id:p.transfer,revision:p.revision||null}});
 if(transfer)await scan("ownership_scan_check",p);else await archive(user.id,"read",p);
 const bytes=await req.arrayBuffer();
 if(bytes.byteLength>15000000||new TextDecoder().decode(bytes.slice(0,5))!=="%PDF-")throw new Failure(400,"اختر PDF بحجم لا يتجاوز ١٥ ميغابايت.");
 try{if(!(await PDFDocument.load(bytes)).getPageCount())throw Error();}catch{throw new Failure(400,"تعذّرت قراءة صفحات PDF.");}
 const meta={...p,hash:await digest(bytes),size:bytes.byteLength};
 if(await rpc("workspace_tools",{actor:user.id,action:"agent_gate",p:{company:p.company}}))throw new Failure(403,"رفع المستندات غير متاح للوكيل.");
 const job=transfer?await scan("ownership_scan_reserve",meta):await archive(user.id,"reserve_file",meta);
 if(!job.done){
  const result=await fetch(storage(job.path),{method:"POST",headers:{...fileHeaders,"Content-Type":"application/pdf","x-upsert":"false"},body:bytes});
  if(!result.ok){
   const old=await fetch(storage(job.path),{headers:fileHeaders});
   if(!old.ok || await digest(await old.arrayBuffer())!==meta.hash)throw new Failure(503,"تعذّر حفظ الملف. أعد المحاولة.");
  }
  if(transfer)await scan("ownership_scan_publish",meta);else await archive(user.id,"publish_file",meta);
 }
 return true;
}
// Restrict outbound Web Push traffic to browser-operated delivery services.
function pushDestination(raw:string){
 const url=new URL(raw);
 if(url.protocol!=="https:"||url.port||url.username||url.password||url.hash||!(
  ["fcm.googleapis.com","updates.push.services.mozilla.com","web.push.apple.com"].includes(url.hostname)||
  url.hostname.endsWith(".push.apple.com")||url.hostname.endsWith(".notify.windows.com")))throw new Failure(400,"خدمة إشعارات غير مدعومة.");
 return url;
}
const encode64=(bytes:Uint8Array)=>btoa(Array.from(bytes,c=>String.fromCharCode(c)).join("")).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
let pushKeyPromise:Promise<JsonWebKey>|undefined;
async function signingKey(){
 const configured=Deno.env.get("FORM_VAPID_JWK");
 if(configured)return JSON.parse(configured) as JsonWebKey;
 if(!pushKeyPromise)pushKeyPromise=(async()=>{
  const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const candidate=await crypto.subtle.exportKey("jwk",pair.privateKey);
  return await rpc("contract_push_identity",{candidate}) as JsonWebKey;
 })().catch(error=>{pushKeyPromise=undefined;throw error;});
 return pushKeyPromise;
}
function publicPushKey(key:JsonWebKey){
 const decode=(v:string)=>Uint8Array.from(atob(v.replaceAll("-","+").replaceAll("_","/")),s=>s.charCodeAt(0));
 return encode64(new Uint8Array([4,...decode(key.x!),...decode(key.y!)]));
}
async function sendDevice(device:{endpoint:string,auth:string,p256dh:string},payload:object){
 const key=await signingKey();
 const vapidDetails={subject:Deno.env.get("FORM_VAPID_SUBJECT")||origin+"/car-contract-web/",publicKey:publicPushKey(key),privateKey:key.d!};
 const url=pushDestination(device.endpoint);
 const request=webpush.generateRequestDetails({endpoint:url.href,keys:{auth:device.auth,p256dh:device.p256dh}},
  JSON.stringify(payload),{TTL:86400,urgency:"high",vapidDetails});
 return fetch(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(8000),headers:request.headers,body:new Uint8Array(request.body)});
}
async function drainPush(){
 const jobs=await rpc("form_devices",{actor:null,action:"claim",p:{}});
 await Promise.all(jobs.map(async(job:{endpoint:string,lease:string,id:number,kind:string,details?:Record<string,string>,auth:string,p256dh:string})=>{
  let outcome="retry";
  try{
   const response=await sendDevice(job,{kind:job.kind,id:job.id,details:job.details});
   outcome=response.ok?"sent":[404,410].includes(response.status)?"gone":"retry";await response.body?.cancel();
   if(outcome==="retry")console.warn("Push service deferred notification",response.status);
  }catch(error){console.warn("Push transport unavailable",error instanceof Error?error.name:"Error");}
  await rpc("form_devices",{actor:null,action:"finish",p:{endpoint:job.endpoint,id:job.id,lease:job.lease,outcome}});
 }));
 return jobs.length;
}
async function drainAvailablePush(){
 for(let batch=0;batch<6;batch++){if(await drainPush()<40)break;}
}
function queuePush(){
 const runtime=(globalThis as typeof globalThis & {EdgeRuntime?:{waitUntil:(promise:Promise<void>)=>void}}).EdgeRuntime;
 const job=drainAvailablePush().catch(()=>console.warn("Push delivery pending"));if(runtime)runtime.waitUntil(job);
}
Deno.serve(async(req)=>{
 const source=req.headers.get("Origin");
 if(source!==null&&!webOrigins.has(source))
  return Response.json({error:"عنوان الموقع غير مسموح."},{status:403,headers:responseHeaders});
 const headers=source===null?responseHeaders:{...responseHeaders,"Access-Control-Allow-Origin":source};
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data ?? null),{status,headers});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:{...headers,"Access-Control-Max-Age":"300"}});
 if(req.method!=="POST")return reply(405,{error:"طريقة غير صالحة."});
 try{
  if(req.headers.get("content-type")?.startsWith("application/pdf"))return reply(200,await upload(req));
  if(!req.headers.get("content-type")?.startsWith("application/json"))return reply(415,{error:"نوع طلب غير مدعوم."});
  if(Number(req.headers.get("content-length"))>18000000)return reply(413,{error:"الملف كبير."});
  const input=await req.text();if(input.length>18000000)return reply(413,{error:"الملف كبير."});
  const p=JSON.parse(input);const action=p.action;
  if(action==="push_retry"){
   const token=req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
   const configured=Deno.env.get("FORM_PUSH_JOB_TOKEN");
   if(!token||!(configured&&token===configured)&&(!/^[a-f0-9]{64}$/.test(token)||!await rpc("contract_push_job_valid",{candidate:token})))throw new Failure(403,"غير مخوّل.");
   await drainAvailablePush();return reply(200,true);
  }
  if(action==="push_key")return reply(200,{key:publicPushKey(await signingKey())});
  if(action==="qr_verify"){const v=await rpc("document_qr",{actor:null,action:"verify",p:{id:p.id}});return v?reply(200,v):reply(404,{error:"الرمز غير موجود."});}
  if(action==="request_access")return reply(200,await rpc("contract_review",{actor:null,action,p:{company:p.company,name:p.name,username:username(p.username)}}));
  if(action==="login"||action==="refresh"||action==="rotate_password"){
   const rotating=action==="rotate_password";
   const next=rotating?rotatedPassword(p.newPassword,p.password):null;
   const s=action==="refresh"?await upstream("/auth/v1/token?grant_type=refresh_token","POST",anon,{refresh_token:p.refresh_token}):await signIn(p);
   const account=await portal(s.user.id,"session");
   if(!account?.companies?.length)throw new Failure(403,"الحساب موقوف أو بانتظار تفعيل المدير.");
   const state=await credentialState(s.user.id,s.access_token,rotating);
   if(rotating){
    if(state.status!=="required"||!state.receipt)throw new Failure(409,"تغيّرت حالة الحساب. سجّل الدخول مجدداً.");
    await upstream("/auth/v1/admin/users/"+s.user.id,"PUT",service,{password:next,app_metadata:{staff_password_receipt:state.receipt}});
    await credentialState(s.user.id,s.access_token);
    return reply(200,{changed:true});
   }
   if(state.status!=="ok")await closeAuthSession(s.access_token);
   if(action==="login"&&state.status==="required")return reply(200,{passwordChangeRequired:true});
   requireCurrent(state);
   account.passwordClock=Date.now();account.passwordRotation=true;
   account.passwordChangeAt=state.dueAt||null;
   return reply(200,{access_token:s.access_token,refresh_token:s.refresh_token,expires_at:s.expires_at,account});
  }
  if(action==="bootstrap")return reply(200,await createAccount(null,"bootstrap",p));
  const bearer=req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if(!bearer)throw new Failure(401,"سجّل الدخول.");
  const {user,passwordState}=await actor(req,action==="password_status");
  if(action==="password_status")return reply(200,{dueAt:passwordState.dueAt||null,passwordClock:Date.now()});
  if(action==="session")return reply(200,{...await portal(user.id,"session"),passwordRotation:true,passwordClock:Date.now(),passwordChangeAt:passwordState.dueAt||null});
  if(action==="schedule_passwords")return reply(200,await rpc("schedule_staff_passwords",{actor:user.id,company:p.company,targets:p.targets}));
  if(["document_permissions_get","document_permissions_save"].includes(action))
   return reply(200,await rpc("branch_document_permissions",{actor:user.id,action,p}));
  const workspace=(op:string,args=p)=>rpc("workspace_tools",{actor:user.id,action:op,p:args});
  if(["trash_list","trash_restore","trash_purge","trash_staff_draft"].includes(action))
   return reply(200,await rpc("workspace_trash",{actor:user.id,action,p}));
  if(action==="diagnostic_report"||action==="diagnostic_list")return reply(200,await rpc("workspace_diagnostics",{actor:user.id,action,p}));
  if(action==="ownership_open")return reply(200,await workspace(action));
  if(action==="ownership_file"){
   const path=await workspace(action);
   if(!path)throw new Failure(404,"لا توجد نسخة موقعة لهذا الكتاب.");
   const file=await fetch(storage(path),{headers:fileHeaders});
   if(!file.ok)throw new Failure(503,"تعذّر استرجاع النسخة الموقعة.");
   return new Response(file.body,{headers:{...headers,"Content-Type":"application/pdf","Cache-Control":"private, no-store"}});
  }
  if(action==="document_page")return reply(200,await rpc("workspace_documents",{actor:user.id,p}));
  if(["archive_edit_check","ownership_branches","ownership_list","ownership_correct","ownership_remove","agent_directory","agent_directory_save","province_create","paper_fields","layout_revision"].includes(action))return reply(200,await workspace(action));
  // document_qr checks agent, company and branch permissions inside the transaction.
  if(action==="qr_read"){
    const result=await rpc("document_qr",{actor:user.id,action:"verify_staff",p:{id:p.id}});
    return result?reply(200,result):reply(404,{error:"الرمز غير موجود أو خارج الفروع المخوّلة."});
  }
  if(["qr_issue","qr_change"].includes(action))return reply(200,await rpc("document_qr",{actor:user.id,action:action.slice(3),p}));
  // The sales RPC runs the same agent gate. Archive listing and numbering require
  // a contracts/management membership. Keep the Edge gate for other operations.
  const checkedByRpc=["list","number","forms_list","form_read","form_history","alerts","alerts_seen"].includes(action);
  // The gate checks company membership for this actor. Keep multi-MB print
  // settings out of its RPC, and send them only to the operation that needs them.
  if(!checkedByRpc&&!["session","logout"].includes(action)&&await workspace("agent_gate",{company:p.company}))throw new Failure(403,"تقتصر صلاحية الوكيل على أرشيف نقل الملكية والتحقق من الباركود.");
  if(action==="logout"){await fetch(root+"/auth/v1/logout?scope=local",{method:"POST",headers:{apikey:anon,Authorization:"Bearer "+bearer}});return reply(200,true);}
  if(action==="create")return reply(200,await createAccount(user.id,"create",p));
  if(action==="reset"||action==="password"){
   if(action==="reset")await portal(user.id,"reset_check",p);
   else await confirmPassword(user,p.current);
   const target=action==="password"?user.id:p.target;
   await upstream("/auth/v1/admin/users/"+encodeURIComponent(target),"PUT",service,{password:password(p.password)});
   return reply(200,true);
  }
  if(["list","read","draft","remove","remove_issued","issue","confirm_archive_print"].includes(action)){
   let body=p;
   if(action==="issue"){
    if(!p.config || typeof p.config!=="object"||!p.data)throw new Failure(400,"بيانات الإصدار ناقصة.");
    try{
     const book=!!p.data.standaloneBook||p.data.standaloneBook===0;
     const data=activeContractData(p.data);
     body={...p,data,finance:null,...projection(data),issuedFormData:book?undefined:formFields(data,false)};
    }catch(e){throw new Failure(400,e instanceof Error?e.message:"راجع بيانات المستند.");}
   }
   if(action==="confirm_archive_print"){
    const {company,record,revision}=p;
    if(!company||!record||!revision)throw new Failure(400,"اختر العقد المؤرشف المطلوب.");
    const page=await rpc("workspace_documents",{actor:user.id,p:{company,record,revision,kind:"printed",mode:"entry"}});
    const entry=page?.rows?.[0];
    if(!entry||entry.company!==company||entry.revision!==revision)throw new Failure(403,"المستند غير متاح ضمن صلاحياتك.");
    body={company,record,revision,issuedFormData:formFields(activeContractData(entry.data,true),false)};
   }
   const result=await archive(user.id,action,body);
   if(result?.formPublishedNow===true)queuePush();
   return reply(200,result);
  }
  if(action==="file"){
   if(!["generated_pdf","signed_pdf"].includes(p.purpose))throw new Failure(400,"نوع ملف غير صالح.");
   const preferPDF=p.purpose==="signed_pdf"&&p.fallbackGenerated===true;
   let purpose=p.purpose;
   let path=await archive(user.id,"download",p);
   if(!path&&preferPDF){
    purpose="generated_pdf";
    path=await archive(user.id,"download",{...p,purpose});
   }
   const downloadHeaders=preferPDF?{...headers,"Access-Control-Expose-Headers":"X-Contract-PDF-Purpose",
    "X-Contract-PDF-Purpose":path?purpose:"none"}:headers;
   if(!path)return Response.json({error:"النسخة غير مرفوعة."},{status:404,headers:downloadHeaders});
   const file=await fetch(storage(path),{headers:fileHeaders});
   if(!file.ok)throw new Failure(503,"تعذّر استرجاع الملف.");
   return new Response(file.body,{headers:{...downloadHeaders,"Content-Type":"application/pdf"}});
  }
  if(action==="writing_branch"){
   return reply(200,await rpc("set_writing_branch",{actor:user.id,brand:p.company,branch:p.defaultFormBranch,expected:p.expected??null}));
  }
  if(action==="rename_self"){
   await confirmPassword(user,p.current);
   return reply(200,await rpc("contract_staff_assignment",{actor:user.id,action,p:{company:p.company,target:user.id,username:username(p.username),name:p.name,version:p.version}}));
  }
  if(action==="update")return reply(200,await rpc("contract_staff_assignment",{actor:user.id,action,p}));

  if(action==="push_subscribe"||action==="push_unsubscribe"){
   const endpoint=pushDestination(p.endpoint).href;
   return reply(200,await rpc("form_devices",{actor:user.id,action:action==="push_subscribe"?"subscribe":"unsubscribe",p:{endpoint,auth:p.auth,p256dh:p.p256dh}}));
  }
  if(action==="push_test"){
   const receipt=typeof p.receipt==="string"&&/^[0-9a-f-]{36}$/i.test(p.receipt)?p.receipt:undefined;
   let device;
   try{device=await rpc("contract_test_device",{actor:user.id,destination:pushDestination(p.endpoint).href});}
   catch(error){if(error instanceof Failure&&error.status===400)throw new Failure(429,"انتظر نصف دقيقة قبل إعادة التحقق من الجهاز.");throw error;}
   const response=await sendDevice(device,{kind:"test",receipt});await response.body?.cancel();
   if(response.status===404||response.status===410)throw new Failure(410,"انتهى اشتراك الجهاز. اضغط تفعيل لتسجيل اشتراك جديد.");
   if(!response.ok)throw new Failure(503,"لم تقبل خدمة الإشعارات رسالة الاختبار. أعد تفعيل الجهاز وحاول مجدداً.");
   return reply(200,true);
  }
  if(["agency_list","agency_settings","agency_save","agency_preview","agency_prepare","agency_confirm","agency_cancel"].includes(action))
    return reply(200,await rpc("agency_register",{actor:user.id,action,p}));
  if(action==="form_brand_preference")return reply(200,await rpc("form_brand_preference",{actor:user.id,p}));
  if(action==="form_photo")return reply(200,await rpc("form_photo",{actor:user.id,p}));
  if(action==="assign_form_seller"){const result=await rpc("assign_form_seller",{actor:user.id,p});queuePush();return reply(200,result);}
  if(action==="form_sellers")return reply(200,await rpc("form_sellers",{actor:user.id,p}));
  if(["repeat_list","repeat_create","repeat_approve"].includes(action))
   return reply(200,await rpc("repeat_contract",{actor:user.id,action,p}));
  if(["forms_list","form_read","form_save","form_publish","form_delete","form_withdraw","form_correct","form_reject","form_remove_published","form_history","alerts","alerts_seen","form_approve","form_convert","move_contract"].includes(action)){
   if(["form_save","form_publish","form_correct"].includes(action) && (!p.data || Array.isArray(p.data) || typeof p.data!=="object" || JSON.stringify(p.data).length>500000 || !["cash","installment","external","exchange"].includes(p.data.contractType)))throw new Failure(400,"راجع محتوى الاستمارة.");
   if(action==="form_publish"||action==="form_correct"){
    const conflict=paymentConflict(p.data);if(conflict)throw new Failure(400,conflict);
   }
   if(["form_save","form_publish","form_correct"].includes(action))p.data=formFields(action==="form_save"?p.data:activeContractData(p.data,true));
   delete p._linkedEditorRecord;
   const result=await rpc("sales_forms",{actor:user.id,action,p});
   if(["form_publish","form_correct","form_approve","form_reject"].includes(action))queuePush();
   return reply(200,result);
  }
  if(action==="number")return reply(200,await rpc("contract_number",{actor:user.id,p}));
  if(action==="template_catalog")return reply(200,await rpc("document_template_catalog",{actor:user.id,brand:p.company}));
  if(["layouts","propose"].includes(action)){
   const profile=await portal(user.id,"session");
   const membership=profile?.companies?.find((c:{id:string})=>c.id===p.company);
   if(!membership || (membership.role==="employee" && ["sales","finance","hr"].includes(membership.department)))throw new Failure(403,"هذه العملية تخص قسم العقود.");
  }
  if(["publish","propose"].includes(action))cleanLayout(p);
  if(["pending","propose","approve_design","reject","inspect"].includes(action))return reply(200,await rpc("contract_review",{actor:user.id,action,p}));
  if(!["session","members","update","layouts","publish","brand_save"].includes(action))throw new Failure(404,"عملية غير معروفة.");
  return reply(200,await portal(user.id,action,p));
 }catch(e){
  const status=e instanceof Failure?e.status:e instanceof SyntaxError?400:500;
  return reply(status,{error:e instanceof Failure?e.message:"تعذّر تنفيذ العملية.",archiveDraftVersion:e instanceof Failure?e.archiveDraftVersion:undefined});
 }
});
