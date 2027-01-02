// A variable produces plain data and, separately, optional ink runs for the document.
// None of the customer's data is parsed as a template or as executable code.
const VariableRules = {
  ink:Symbol("variable ink"),
  hidden:Symbol("hidden variables"),
  issues:Symbol("variable errors"),
  differences:Symbol("display differences"),
  company:{company:"fullName",shortCompany:"name",manager:"manager",address:"address",phone:"phone",competentCourt:"competentCourt"},
  scheduleKey(key){return /^schedule(?:Page|(?:Value|Date|Label|Check)\d+)$/.test(key);},
  systemKey(key){
    return this.scheduleKey(key)||Object.hasOwn(BankNominations.titles,key)||VariableWording.isPart(key)||VariableWording.options(key).length>0||
      Object.hasOwn(this.clauses,key)||Object.hasOwn(BookModels.settlementFields,key)||/^(?:cash(?:PaymentDeadline|Status|(?:Value|Date|Words)\d+)|external(?:WaiverPerson|(?:Buyer|Seller)Name))$/.test(key);
  },
  outputs:{remaining:"total - deposit",last:"IF(count, IF(POS(remaining) * (1 - POS(balancingLast)), IF(payment, payment, phaseAmount), balancingLast), 0)",
    balancingLast:"remaining - extras - phaseCount * phaseAmount - phaseSecondCount * payment",
    totalWords:"total",depositWords:"deposit",paymentWords:"payment",remainingWords:"remaining",lastWords:"last"},
  // Display dependencies in topological order. Never write these values back to the ledger.
  affected(rules,scope){
    const changed=new Set(Object.keys(rules).filter(k=>rules[k]?.expression&&FieldStudio.applies(rules[k],scope)));
    if(!changed.size)return changed;
    for(const key of ["remaining","balancingLast","last","totalWords","depositWords","paymentWords","remainingWords","lastWords"])
      if(this.dependencies(key,null).some(k=>changed.has(k)))changed.add(key);
    return changed;
  },
  templates:{
    warrantyText:"الضمان والصيانة: يتحمل الزبون كلفة الفحص عند عدم وجود عطل مشمول بالضمان، ويلتزم بإجراء الصيانة الدورية حصراً في ورش الشركة وفق جدول الصيانات المرفق. {{warrantyService}} يشمل الضمان الأعطال المصنعية لمدة {{warrantyYears}} سنوات من تاريخ تصنيع المركبة، ويُلغى في حالات سوء الاستخدام أو التعديلات غير المصرح بها أو الصيانة خارج ورش الشركة، ولا يشمل أضرار الوقود الرديء أو الحوادث.",
    deepalService:"لمركبات ديبال: فحص دوري كل 5,000 كم أو 3 أشهر، وتبديل الزيت والفلتر كل 10,000 كم أو 6 أشهر، أيهما أسبق.",
    changanService:"لمركبات شانجان: تبديل الزيت والفلتر كل 5,000 كم أو 6 أشهر، أيهما أسبق.",
    scheduleIntro:"تدفع اقساط {{installmentFrequency}} عددها ( {{count}} ) تبدأ بتاريخ: {{firstDate}}",
    phaseFirstLine:"أقساط عددها ({{phaseCount}}) بقيمة ({{phaseAmount}}) د.ع. تبدأ بتاريخ {{firstDate}}{{phaseInterval}}",
    phaseSecondLine:"أقساط عددها ({{phaseSecondCount}}) بقيمة ({{payment}}) د.ع. تبدأ بتاريخ {{phaseSecondDate}}",
  },
  // Authored clauses keep their document's visibility conditions. Never use a
  // rendered customer value as the shared source of a template.
  clauses:{
    settlementSummary:"{{settlementManual}}{{settlementInstallments}}{{settlementSingle}}{{settlementPayments}}{{settleNote}}",
    ...Object.fromEntries(Object.entries(BookModels.settlementClauses).map(([id,part])=>[id,part.text])),
    settlementWaiverText:BookModels.waiverText,
    cashStatus:"تاريخ سداد المتبقي: {{cashPaymentDeadline}}",
    externalBuyerIdentity:"رقم الهوية: {{externalBuyerId}}",
    externalSellerIdentity:"رقم الهوية: {{externalSellerId}}",
    exchangeLast:"القسط الأخير: {{last}} د.ع.   ·   تاريخ السداد: {{lastDate}}",
    phaseInterval:"، كل {{intervalMonths}} أشهر",
  },
  titles:{settlementWaiverText:"فقرة التنازل في التسوية",settlementSummary:"طريقة السداد في التسوية",cashPaymentDeadline:"تاريخ سداد المتبقي",bankName:"المصرف",
    ...BookModels.settlementFields,...Object.fromEntries(Object.entries(BookModels.settlementClauses).map(([id,part])=>[id,part.label])),
    exchangeStageIntro:"مقدّمة دفع الفرق",exchangeStageEnd:"خاتمة دفع الفرق",exchangePlan:"خطة سداد الفرق",exchangeLast:"القسط الأخير للاستبدال",exchangeExtras:"دفعات الاستبدال",
    balancingLast:"فرق الرصيد بعد الأقساط",count:"عدد الأقساط",warrantyService:"الصيانة حسب العلامة",deepalService:"صيانة ديبال",changanService:"صيانة شانجان",extras:"مجموع الدفعات الإضافية",
    phaseSecondDate:"بداية المرحلة الثانية",phaseInterval:"فاصل المرحلة الأولى",phaseAmount:"مبلغ المرحلة الأولى",phaseSecondCount:"عدد أقساط المرحلة الثانية",installmentFrequency:"وتيرة الأقساط"},
  validKey(key){return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)&&key!=="value"&&!(key in Object.prototype);},
  // {{value}} in a composite binds to its own per-document field, never to
  // the formatted output of the composite or the variable that includes it.
  hasInput(spec){
    return spec?.source==="input"||spec?.source==="toggle"||
      (spec?.source==="text"&&!!spec.text?.includes("{{value}}"));
  },
  rules(config=cfg){
    const catalog=SheetLibrary.catalogLayout(config.design);
    let rules=catalog.variableRules??config.design?.fieldRegistry??{};
    if(!catalog.variableRules&&config.formulas?.length)
      rules={...rules,...Object.fromEntries(config.formulas.map(f=>[f.key,{label:f.label,source:"formula",expression:f.expression,format:f.format}]))};
    if(Object.hasOwn(rules,"transferAddressee")){
      rules={...rules};
      delete rules.transferAddressee;
    }
    return rules;
  },
  companyKey(key){return Object.hasOwn(this.company,key)||typeof TransferLetter!=="undefined"&&Object.hasOwn(TransferLetter.contactFields||{},key)||/^headerCompany[012]$/.test(key)||cfg.companyFields?.some(f=>f.key===key);},
  companyText(key,item){
    if(typeof TransferLetter!=="undefined"&&Object.hasOwn(TransferLetter.contactFields||{},key))return TransferLetter.contact(key);
    if(key==="competentCourt")return item.competentCourt || (item.id===BranchBrands.cars?"محكمة أربيل":"محكمة بغداد/الكرادة");
    if(/^headerCompany[012]$/.test(key))return PaperLayout.companyLines(item)[Number(key.at(-1))];
    if(key==="company"&&!item.fullName)return item.id===BranchBrands.cars?item.name:"شركة "+item.name+" للتجارة العامة والوكالات التجارية محدودة المسؤولية";
    if(key==="address"&&!item.address&&item.id!==BranchBrands.cars)return "بغداد - الدورة";
    return Object.hasOwn(this.company,key)?item[this.company[key]]:item.values?.[key];
  },
  defaultText(key,brand){
    if(key==="warrantyService")return (brand||selectedBrand())==="deepal"?"{{deepalService}}":"{{changanService}}";
    if(VariableWording.isPart(key))return VariableWording.parts[key][1];
    return this.templates[key]??this.clauses[key]??"{{value}}";
  },
  dependencies(key,spec,allBrands=false){
    const keys=new Set();
    let text=spec?.text??this.defaultText(key);
    if(text.includes("{{value}}")&&!spec?.expression)text+=this.defaultText(key);
    if(allBrands&&key==="warrantyService"&&!spec?.expression&&(!spec?.text||spec.text.includes("{{value}}")))
      text+="{{deepalService}}{{changanService}}";
    if((!spec?.expression||spec.format==="words")&&(text.includes("{{value}}")||key==="cashTransferNote"))
      for(const part of VariableWording.options(key))keys.add(part);
    for(const row of spec?.cases||[])if(row.effect==="replace")text+=" "+row.text;
    for(const m of text.matchAll(/\{\{(\w+)\}\}/g))if(m[1]!=="value"&&!VariableWording.isLocal(key,m[1]))keys.add(m[1]);
    const expression=spec?.expression??this.outputs[key]??"";
    for(const m of expression.matchAll(/\b[A-Za-z_]\w*/g))if(m[0]!=="value"&&!/^\s*\(/.test(expression.slice(m.index+m[0].length)))keys.add(m[0]);
    return [...keys];
  },
  // A template must remain valid when a different car activates the other service text.
  checkLinks(key,rules){
    const done=new Set(),path=[];
    const visit=id=>{
      if(path.includes(id))throw Error("ارتباط دائري بين المتغيرات "+[...path,id].join(" ← "));
      if(done.has(id)||!this.validKey(id))return;
      if(path.length>=32)throw Error("تداخل المتغيرات يتجاوز ٣٢ مستوى.");
      path.push(id);
      for(const next of this.dependencies(id,rules[id],true))visit(next);
      path.pop();done.add(id);
    };
    visit(key);
  },
  fieldsFor(keys,rules=this.rules(),scope){
    const result=new Set(keys);
    for(const key of result){
      if(!this.validKey(key))continue;
      const spec=rules[key];
      if(scope&&spec&&!FieldStudio.applies(spec,scope))continue;
      for(const dep of this.dependencies(key,spec,!!scope)){
        // A stand-alone title transfer has a free note but no sale balance.
        // The dealer field on a book is also independent of the purchase contract.
        if(scope&&VariableWording.isPart(dep)&&!VariableWording.applies(key,scope))continue;
        result.add(dep);
      }
    }
    return result;
  },
  // The directory is a computed table. Its private contacts are available to
  // template validation and editing, never to the QR / transfer field scanner.
  pageKeys(page){
    const keys=documentVariables(page);
    if(page.nodes?.some(n=>n.directory||n.id==="transfer-agents"))
      for(const id of Object.keys(TransferLetter.contactFields))keys.add(id);
    return keys;
  },
  errors(values,pages){
    const problems=values?.[this.issues];
    if(!problems?.size)return [];
    const visible=pages&&new Set(pages.flatMap(page=>[...this.pageKeys(page)]));
    return [...problems].filter(([key])=>!visible||visible.has(key)).map(([k,e])=>FieldStudio.label(k)+" ("+k+") · "+e.message);
  },
  // Only references on rendered nodes count. A hidden condition or a skipped page
  // must not block the rest of the document.
  checkPage(values,nodes){
    const keys=this.pageKeys({nodes}),warnings=new Set(),errors=[];
    for(const key of keys){
      const problem=values[this.issues]?.get(key);
      if(problem)errors.push(FieldStudio.label(key)+" ("+key+") · "+problem.message);
      for(const message of values[this.differences]?.get(key)||[])warnings.add(message);
    }
    return {errors,warnings:[...warnings]};
  },
  report(papers){
    const errors=new Set(),warnings=new Set();
    for(const paper of papers){
      if(!paper.variableCheck)continue;
      for(const message of paper.variableCheck.errors)errors.add(message);
      for(const message of paper.variableCheck.warnings)warnings.add(message);
    }
    return {errors:[...errors],warning:warnings.size?"تختلف قيم العرض عن الحساب الأصلي. لن يتغيّر رصيد الأرشيف أو جدول السداد.\n"+[...warnings].join("\n"):""};
  },
  async confirmDraft(papers){
    const {errors,warning}=this.report(papers);
    if(errors.length)throw Error(errors.join("\n"));
    if(warning&&!await Feedback.ask(warning+"\nهل تريد المتابعة؟"))throw Error("أُلغيت العملية.");
  },
  // Keep a single numeric value through chained formulas. Formatting applies at the end.
  numeric(value,key){
    if(typeof value==="boolean")return Number(value);
    const s=normalizeDigits(value).replace(/[,،٬\s]/g,"");
    if(!s)return 0;
    if(!/^-?\d+(?:\.\d+)?$/.test(s)||!Number.isFinite(Number(s)))throw Error("الخانة ليست رقماً «"+key+"»");
    return Number(s);
  },
  format(n,format){
    if(format==="words"){
      if(n<0)return "-";
      if(words(n)==="—")throw Error("التفقيط يحتاج إلى مبلغ صحيح ضمن النطاق المدعوم.");
      return words(n);
    }
    return format==="money"?n.toLocaleString("en-US",{maximumFractionDigits:6}):String(Math.round(n*1e6)/1e6);
  },
  // Ranges refer to the authored template, never to the length of substituted data.
  rich(text,marks,lookup){
    const runs=[];
    let length=0;
    const add=(s,mark={})=>{
      if(!s)return;
      length+=s.length;
      if(length>65536||runs.length>=1024)throw Error("تجاوز النص الناتج الحد المسموح.");
      const bold=mark.bold===true,color=/^#[a-f0-9]{6}$/i.test(mark.color)?mark.color:"";
      const prev=runs.at(-1);
      if(prev&&prev.bold===bold&&prev.color===color)prev.text+=s;
      else runs.push({text:s,bold,color});
    };
    const styles=marks||[];
    let i=0;
    function style(pos){
      while(styles[i]?.end<=pos)i++;
      return styles[i]?.start<=pos?styles[i]:null;
    }
    function literal(a,b){
      while(a<b){
        const mark=style(a),end=Math.min(b,mark?.end??styles[i]?.start??b);
        if(end<=a)throw Error("راجع نطاق التنسيق.");
        add(text.slice(a,end),mark||{});a=end;
      }
    }
    if(text.replace(/\{\{\w+\}\}/g,"").match(/\{\{|\}\}/))throw Error("اكتب الرمز كاملاً بين قوسين مزدوجين مثل {{buyer}}.");
    let at=0;
    for(const token of text.matchAll(/\{\{(\w+)\}\}/g)){
      literal(at,token.index);
      const mark=style(token.index);
      for(const run of lookup(token[1]))add(run.text,{bold:mark?.bold||run.bold,color:mark?.color||run.color});
      at=token.index+token[0].length;
    }
    literal(at,text.length);
    return runs;
  },
  paint(target,runs){
    for(const {text,bold,color} of runs){
      if(!color&&!bold){target.append(document.createTextNode(text));continue;}
      const span=document.createElement("span");
      span.textContent=text;
      if(bold)span.style.fontWeight="700";
      if(color)span.style.color=color;
      target.append(span);
    }
  },
  contextFor(company,car){
    const vehicle=car||vehicleByName(d.car||"",cfg.cars);
    const brand=car?.brand||(!d.brand||d.brand==="auto"?detectBrand(d.car||""):d.brand);
    return {company:company?.id??(d.bookNoCompany?"":printedCompany(d)),
      brand,vehicle:vehicle?.id==null?"":String(vehicle.id)};
  },
  condition(spec,context){
    if(!spec?.cases?.length)return;
    return spec.cases.find(r=>(!r.company||r.company===context.company)&&
      (!r.vehicle||r.vehicle===context.vehicle)&&(!r.brand||r.brand===context.brand))||
      (spec.otherwise==="hide"?{effect:"hide"}:undefined);
  },
  resolve(base,balance,rules=this.rules(),previewKey="",sample=null){
    const values={...base},ink=Object.create(null),errors=new Map(),cache=new Map(),stack=[];
    const hidden=new Set();
    let live;
    const context=()=>live||=sample||this.contextFor();
    const effect=(key,spec,runs,lookup)=>{
      if(!spec?.cases?.length||["number","numberBranch","branch"].includes(key))return runs;
      const rule=this.condition(spec,context());
      if(rule?.effect==="hide"){hidden.add(key);return [];}
      if(rule?.effect==="replace")return this.rich(rule.text,null,id=>id==="value"?runs:lookup(id));
      return runs;
    };
    const chosen=rules[previewKey]?.scope;
    const scope=chosen?(chosen.includes(":")?chosen:"contract:"+chosen):ContractTemplates.scopeKey();
    const changed=this.affected(rules,scope),differences=new Map();
    const number={total:balance.total,deposit:balance.deposit,payment:balance.payment,count:balance.count,remaining:printedBalance(d,balance),last:balance.last,
      extras:balance.extras,intervalMonths:balance.interval,phaseCount:balance.earlyCount,phaseSecondCount:balance.secondCount,phaseAmount:balance.earlyPayment};
    const scalar=text=>[{text:String(text??"")}];
    const target=key=>{
      if(cache.has(key))return cache.get(key);
      if(errors.has(key))throw errors.get(key);
      if(!this.validKey(key))throw Error("رمز غير صالح «"+key+"»");
      if(stack.includes(key))throw Error("ارتباط دائري بين المتغيرات "+[...stack,key].join(" ← "));
      if(stack.length>=32)throw Error("تداخل المتغيرات يتجاوز ٣٢ مستوى.");
      const rule=rules[key],spec=rule&&FieldStudio.applies(rule,scope)?rule:null;
      const conditional=Object.hasOwn(this.clauses,key);
      const variant=VariableWording.isPart(key),group=VariableWording.options(key).length>0;
      const built=conditional||Object.hasOwn(this.templates,key)||key==="warrantyService"||variant;
      if(!built&&!spec&&!Object.hasOwn(base,key)&&!Object.hasOwn(number,key)&&!rule&&!this.systemKey(key))throw Error("متغير غير معروف «"+key+"»");
      stack.push(key);
      try{
        let raw=key==="extras"?money(balance.extras):base[key]??"",n=number[key];
        const originalValue=raw;
        const warnings=new Set(),read=id=>{
          const item=target(id);
          for(const message of differences.get(id)||[])warnings.add(message);
          return item;
        };
        if(typeof raw==="object")throw Error("اختر خانة مفردة بدلاً من مجموعة «"+key+"».");
        if(rule&&!spec&&!Object.hasOwn(base,key))raw="";
        const input=this.hasInput(spec);
        if(spec?.source==="toggle")raw=d.bookValues?.[key]?spec.on:spec.off;
        else if(input)raw=d.bookValues?.[key]??spec.value??"";
        if(spec?.source==="company"){
          const id=sample?.company??printedCompany(d);
          raw=d.bookNoCompany&&!sample?.company?"":spec.values?.[id]??raw;
        }
        if(spec?.source==="vehicle"){
          raw=spec.values?.[context().vehicle]??"";
        }
        const linked=changed.has(key)&&Object.hasOwn(this.outputs,key);
        const legacy=linked&&!balanceFirst(d);
        const expression=spec?.expression||(linked?(
          legacy&&key==="remaining"?"total - deposit - extras":
          legacy&&key==="balancingLast"?"remaining - phaseCount * phaseAmount - phaseSecondCount * payment":
          this.outputs[key]):null);
        const dash=balance.omitFinalAmount && (key==="last" || key==="lastWords");
        if(expression && !dash){
          n=arithmetic(expression,id=>{
            if(id==="value"&&spec?.source==="formula")throw Error("لا توجد قيمة أصلية للمعادلة الجديدة.");
            const item=id==="value"?{n,raw}:read(id);
            return this.numeric(item.n??item.input??item.raw,id);
          });
          raw=this.format(n,spec?.format||(key.endsWith("Words")?"words":"money"));
        }
        // A repeated phrase can have a different amount/date per row. Cache
        // document variables, never the local bindings of an individual row.
        const phrase=(id,params={})=>{
          const rule=FieldStudio.applies(rules[id],scope)?rules[id]:null,template=this.defaultText(id);
          const lookup=name=>{
            // The amount due specifically at transfer excludes other dated payments.
            if(id==="transferDueText"&&balance.extras>0){
              if(name==="remaining")return scalar(money(balance.remaining));
              if(name==="remainingWords")return scalar(words(balance.remaining));
            }
            if(id==="swapPlan"&&name==="count"&&balance.count===0&&!rules.count)return scalar(0);
            if(!VariableWording.isLocal(id,name))return read(name).runs;
            const local=params[name];
            return Array.isArray(local)?local:scalar(local);
          };
          const source=rule?.text??template;
          const runs=this.rich(source,rule?.marks,name=>name==="value"?this.rich(template,null,lookup):lookup(name));
          return effect(id,rule,runs,lookup);
        };
        const source=spec?.text??(key==="settlementManual"&&BookModels.debtOnly(d)
          ?BookModels.debtTerm:this.defaultText(key,sample?.brand));
        const compose=row=>{
          const lookup=id=>row&&Object.hasOwn(row,id)?scalar(row[id]):read(id).runs;
          let original;
          return this.rich(source,spec?.marks,id=>{
            if(id!=="value")return lookup(id);
            if(!original)original=built&&!expression?this.rich(this.defaultText(key,sample?.brand),null,lookup):
              group&&(!expression||/Words\d*$/.test(key))?VariableWording.render(key,raw,base,balance,phrase,scalar):scalar(raw);
            return original;
          });
        };
        // Omitted clauses must remain empty, even when their wording was edited.
        // Each intermediate payment gets its own amount and date in the same template.
        let runs;
        const enabled=key==="exchangeLast"?d.contractType==="exchange"&&balance.count>0:!!originalValue;
        if(dash)runs=scalar("—");
        else if(variant)runs=phrase(key,key===previewKey?VariableWording.examples:{});
        else if(conditional&&key!==previewKey&&!enabled)runs=[];
        else if(key==="settleRows"&&base[BookModels.settlementLines]?.length)
          runs=base[BookModels.settlementLines].flatMap(row=>[...compose(row),{text:" "}]);
        else runs=compose();
        if(!variant&&!dash&&(!conditional||key===previewKey||enabled))
          runs=effect(key,spec,runs,id=>read(id).runs);
        if(key!==previewKey){
          if(key==="warrantyText"&&d.noWarranty)runs=[];
          if(key==="phaseFirstLine"&&!balance.earlyCount||key==="phaseSecondLine"&&!balance.secondCount)runs=scalar("—");
        }
        if(key==="cashTransferNote"&&TransferLetter.needsAutomaticNote(d,balance))
          values[VariableWording.transferLine]=phrase("transferDueText");
        const text=runs.map(r=>r.text).join("");
        const item={runs,raw:source==="{{value}}"&&!built&&!group&&!spec?.cases?.length?raw:text,n,formatted:raw};
        if(input||spec?.source==="company"||spec?.source==="vehicle")item.input=raw;
        const amountKey=key.replace(/Words$/,"");
        if((spec||linked)&&Object.hasOwn(number,amountKey)&&number[amountKey]!=null){
          const replaced=spec?.cases?.length&&this.condition(spec,context())?.effect==="replace";
          const differs=expression&&n!==number[amountKey]||(replaced||!source.includes("{{value}}"))&&text!==String(originalValue);
          if(differs)warnings.add(FieldStudio.label(amountKey)+" · الأصل "+money(number[amountKey])+" · المعروض "+(expression?money(n):text.slice(0,60)));
        }
        if(warnings.size&&(text||key==="cashTransferNote"&&values[VariableWording.transferLine]?.length))differences.set(key,warnings);
        cache.set(key,item);
        if(spec||built||linked||group){
          values[key]=item.raw;
          if(spec?.cases?.length||spec?.text!=null||spec?.marks?.length||runs.some(r=>r.bold||r.color))ink[key]=runs;
        }
        return item;
      }catch(error){errors.set(key,error);throw error;}
      finally{stack.pop();}
    };
    // Ordinary values already have the correct text. Only rebuild them when
    // a phrase was changed, or when this variable has to assemble its content.
    const phrases=["installmentFrequency","externalBuyer","externalSeller","notes","cashTransferNote"];
    if(BankDelivery.is(d))phrases.push("nomPledge");
    for(const [key,parts] of Object.entries(VariableWording.groups)){
      if(key.startsWith("exchange")&&d.contractType==="exchange"||Object.hasOwn(base,key)&&parts.some(id=>rules[id]))phrases.push(key);
    }
    if(base[VariableWording.scheduleRows])for(const key of Object.keys(base))if(/^scheduleLabel\d+$/.test(key))phrases.push(key);
    if(d.contractType==="exchange")phrases.push("exchangeLast");
    for(const key of [...Object.keys(this.templates),"warrantyService",...phrases,...changed,...Object.keys(rules).filter(k=>!VariableWording.isPart(k)),
      Object.hasOwn(base,"settlementSummary")?"settlementSummary":"",previewKey]){
      if(!this.validKey(key))continue;
      try{target(key);}catch(error){values[key]="—";errors.set(key,error);}
    }
    if(hidden.size)values[this.hidden]=hidden;
    if(Object.keys(ink).length)values[this.ink]=ink;
    if(errors.size)values[this.issues]=errors;
    if(differences.size)values[this.differences]=differences;
    return {values,errors,cache,differences};
  }
};
