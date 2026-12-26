// Shared by the form, printed pages, archive and Cloudflare issuer.
const BankTerms = {
  // 184106 belongs to the existing "عرض | نقل" book, including its layouts
  // and archive. Keep bank models below the user-generated ID range (1M+).
  id:810006, preliminary:918410600, delivery:184107,
  isKey(key){return String(key)===String(this.id);},
  // A printed handover is not proof of delivery. Use the confirmed follow-up status.
  delivered(status){return ["تم تسليم المركبة","بانتظار نقل الملكية","تم نقل الملكية"].includes(status);},
  statuses:["مرشّح","أُرسلت للمصرف","قيد المتابعة","مؤجّلة","توجد مشكلة","مقبولة","مرفوضة","ملغاة","تم تسليم المركبة","بانتظار نقل الملكية","تم نقل الملكية"],
  is(data){return this.isKey(data?.standaloneBook);},
  // Catalog settings are copied into documents. Reprints must not consult today's catalog.
  policy(bank){
    return {nomPreliminary:bank?.requiresPreliminary!==false,nomLien:bank?.vehicleLien===true};
  },
  preliminarySheet(page){
    return page.id===this.preliminary||page.sourcePage===this.preliminary||page.sheetCode==="office-book-"+this.preliminary;
  },
  policyMatches(values,bank){
    const {nomPreliminary,nomLien}=this.policy(bank);
    return (values?.nomPreliminary??true)===nomPreliminary&&(values?.nomLien??false)===nomLien;
  },
  clean(s){return typeof s==="string"?s.trim().replace(/\s+/g," "):"";},
  key(s){return this.clean(s).normalize("NFKC").toLowerCase().replace(/[أإآ]/g,"ا").replace(/ة/g,"ه").replace(/[\sـ\u064b-\u065f]/g,"");},
  digits(v){return String(v??"").replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15));},
  dinars(v){
    if(typeof v!=="string"&&typeof v!=="number")return NaN;
    const s=this.digits(v).trim();
    if(!/^(?:\d+|\d{1,3}(?:[,،٬. ]\d{3})+)$/.test(s))return NaN;
    const n=Number(s.replace(/\D/g,""));return n<=999999999999?n:NaN;
  },
  terms(data){
    const v=data?.bookValues||{},price=this.dinars(v.nomPrice);
    const margin=String(v.nomMargin??"").trim()?this.dinars(v.nomMargin):0;
    return {price,margin,finance:price>0&&margin>=0&&margin<=price?price-margin:NaN};
  },
  errors(data){
    if(!this.is(data))return [];
    const v=data.bookValues||{},t=this.terms(data),out=[];
    if(data.bookNoCompany||(data.printCompanyId||data.companyId)!=="bakheet")
      out.push("الترشيح المصرفي والعقد الابتدائي مخصّصان لشركة لؤلؤة البخيت.");
    if(!this.clean(data.buyer))out.push("أدخل اسم الزبون.");
    if(!this.clean(data.car))out.push("اختر المركبة المطلوب تمويلها.");
    if(!v.nomBankId||!this.clean(v.nomBank))out.push("اختر المصرف.");
    if(!this.clean(v.nomBranch))out.push("أدخل فرع المصرف.");
    if(!(t.price>0))out.push("لا توجد تسعيرة لهذه المركبة في المصرف المحدّد.");
    if(!Number.isFinite(t.margin))out.push("أدخل الهامش بالدينار دون كسور.");
    else if(t.price>0&&t.margin>t.price)out.push("لا يمكن أن يتجاوز الهامش سعر المركبة.");
    return out;
  },
  quote(bank,car,year){
    if(!bank||!this.key(car))return null;
    const matches=bank.prices.filter(p=>this.key(p.car)===this.key(car));
    return matches.find(p=>p.year&&p.year===this.digits(year).trim())||matches.find(p=>!p.year)||null;
  },
  office(bank,branch){
    return bank?.branches.find(f=>this.key(f.branch)===this.key(branch))?.name||branch;
  },
  sameQuote(a,b){
    if(!this.is(a)||!this.is(b))return false;
    return this.key(a.car)===this.key(b.car)&&this.digits(a.model)===this.digits(b.model)&&
      ["nomBankId","nomBank","nomPrice"].every(k=>a.bookValues?.[k]===b.bookValues?.[k]);
  },
  current(data,banks){
    const v=data.bookValues||{},bank=banks?.find(b=>b.id===v.nomBankId);
    return !!bank&&bank.name===v.nomBank&&this.quote(bank,data.car,data.model)?.price===this.terms(data).price;
  },
  normalize(list){
    if(!Array.isArray(list))throw Error("قائمة المصارف غير صالحة.");
    const names=new Set(),ids=new Set();
    return list.map(b=>{
      const name=this.clean(b?.name),id=b?.id;
      if(!name||name.length>100||typeof id!=="string"||!/^[a-zA-Z0-9-]{1,72}$/.test(id))throw Error("أدخل اسم المصرف.");
      if(names.has(this.key(name))||ids.has(id))throw Error("اسم المصرف مكرر.");
      names.add(this.key(name));ids.add(id);
      if(!Array.isArray(b.prices)||!Array.isArray(b.branches))throw Error("بيانات المصرف غير مكتملة.");
      const seen=new Set();
      const prices=b.prices.map(p=>{
        const car=this.clean(p?.car),year=this.digits(p?.year).trim(),price=this.dinars(p?.price);
        if(!car||car.length>140||!(price>0))throw Error("أدخل المركبة وسعرها بالدينار في كل سطر.");
        if(year&&!/^(?:19|20|21)\d\d$/.test(year))throw Error("سنة الموديل من أربعة أرقام أو اتركها فارغة.");
        const key=JSON.stringify([this.key(car),year]);
        if(seen.has(key))throw Error("تسعيرة مكرّرة للمركبة "+car+" "+year);
        seen.add(key);return {car,year,price};
      });
      const offices=new Set();
      const branches=b.branches.map(v=>{
        const branch=this.clean(v?.branch),name=this.clean(v?.name);
        if(!branch||!name||branch.length>100||name.length>120||offices.has(branch))throw Error("تحقق من أسماء فروع المصرف.");
        offices.add(branch);return {branch,name};
      });
      for(const key of ["requiresPreliminary","vehicleLien"])
        if(Object.hasOwn(b,key)&&typeof b[key]!=="boolean")throw Error("راجع إعدادات الترشيح والتسليم للمصرف.");
      return {id,name,prices,branches,requiresPreliminary:b.requiresPreliminary??true,vehicleLien:b.vehicleLien??false};
    });
  },
};
if(typeof module!=="undefined"&&module.exports)module.exports=BankTerms;
