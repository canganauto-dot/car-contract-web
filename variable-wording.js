// Authored phrases live here, independently of the values on a particular form.
// A variant is saved as a normal native rule. The owning variable chooses the
// applicable variants at render time, including individual rows in a list.
const VariableWording = {
  fields:{
    payerTitle:"الطرف الدافع",payeeTitle:"الطرف المستلم",partyName:"اسم الطرف",partyCompany:"شركة الطرف",
    itemAmount:"مبلغ الدفعة",itemDate:"تاريخ الدفعة",itemLabel:"اسم الدفعة",itemNumber:"تسلسل الدفعة",
    paymentList:"الدفعات المتفق عليها",externalTerms:"الدفعات وتاريخ الرصيد",dueOn:"تاريخ سداد الرصيد",
    pageNumber:"رقم الصفحة",pageCount:"عدد الصفحات",amountInWords:"المبلغ بالحروف",
    yearCount:"عدد السنوات",monthCount:"عدد الأشهر",yearText:"مدة السنوات",monthText:"مدة الأشهر",
  },
  // Local parameters are literal values, or already formatted runs from a child.
  // They are never interpreted as variable names or as form field definitions.
  examples:{
    payerTitle:"الطرف الثاني",payeeTitle:"الطرف الأول",partyName:"اسم المدير",partyCompany:"اسم الشركة",
    itemAmount:"500,000",itemDate:"15/03/2027",itemLabel:"دفعة إضافية",itemNumber:"2",
    paymentList:"دفعة بقيمة 500,000 د.ع. بتاريخ 15/03/2027",externalTerms:"500,000 د.ع. في 15/03/2027",
    dueOn:"15/04/2027",pageNumber:"1",pageCount:"3",amountInWords:"مليونان",yearCount:"3",monthCount:"4",
    yearText:"ثلاث سنوات",monthText:"أربعة أشهر"
  },
  scheduleRows:Symbol("schedule entry data"),
  transferLine:Symbol("automatic transfer note"),
  parts:{
    bankPledgeFree:["مركبة حرّة","وأتعهّد بنقل ملكية المركبة إلى اسمي وتقديم نسخة من السنوية بعد التحويل إلى {{nomBank}}."],
    bankPledgeHeld:["مركبة محجوزة","وأتعهّد بنقل ملكية المركبة وتحويل السنوية إلى اسمي، ووضع إشارة الحجز المروري لصالح {{nomBank}}، وتقديم نسخة من السنوية إلى المصرف."],
    swapIntro:["مبلغ الفرق والطرفان","يدفع {{payerTitle}} إلى {{payeeTitle}} مبلغ الفرق البالغ {{total}} د.ع. على الشكل الآتي:"],
    swapPaid:["الواصل عند التوقيع","حيث سدد مبلغ {{deposit}} د.ع. نقداً عند توقيع العقد."],
    swapExtras:["مقدمة الدفعات مع الأقساط","ويسدد المتبقي {{paymentList}} ."],
    swapCashExtras:["مقدمة الدفعات دون أقساط","والدفعات المتفق عليها {{paymentList}} ."],
    swapPayment:["نص كل دفعة","دفعة بقيمة {{itemAmount}} د.ع. بتاريخ {{itemDate}}"],
    swapRegular:["الأقساط والقسط الأخير","وأقساط عددها {{count}} بقيمة {{payment}} د.ع. من تاريخ {{firstDate}} إلى تاريخ القسط الأخير {{lastDate}}، وقيمة الأخير {{last}} د.ع."],
    swapPhases:["السداد بمرحلتين","{{phaseFirstLine}}، {{phaseSecondLine}}"],
    swapFinal:["القسط الأخير في المرحلتين","القسط الأخير: {{last}} د.ع. · {{lastDate}}"],
    swapExtraLine:["سطر الدفعة المفصّل","{{itemLabel}}: {{itemAmount}} د.ع. {{itemDate}}"],
    swapPlan:["خطة الأقساط","عدد الأقساط شاملاً الأخير: {{count}}   ·   القسط الدوري: {{payment}} د.ع.   ·   بدءاً من {{firstDate}}   ·   كل {{intervalMonths}} شهر"],
    swapSplitPlan:["خطة المرحلتين","{{phaseFirstLine}}   ·   {{phaseSecondLine}}"],
    swapFirstParty:["تسمية الطرف الأول","الطرف الأول"],
    swapSecondParty:["تسمية الطرف الثاني","الطرف الثاني"],
    buyerDelegate:["المشتري مدير مفوّض","{{partyName}} - المدير المفوض لـ{{partyCompany}} إضافةً لوظيفته"],
    sellerDelegate:["البائع مدير مفوّض","{{partyName}} - المدير المفوض لـ{{partyCompany}} إضافةً لوظيفته"],
    purchaseTerms:["الشراء الخارجي · تفاصيل السداد","السداد: {{externalTerms}}"],
    purchasePayment:["الشراء الخارجي · كل دفعة","{{itemAmount}} د.ع. في {{itemDate}}"],
    purchaseBalance:["الشراء الخارجي · موعد الرصيد","الرصيد في {{dueOn}}"],
    transferDueText:["المتبقي عند التحويل","متبقي مبلغ قدره {{remaining}} د.ع. يسدّد عند التحويل."],
    monthlyFrequency:["كل شهر","شهرية"],
    spacedFrequency:["فاصل مخصص","كل {{intervalMonths}} أشهر"],
    openBankName:["المصرف الافتراضي لفتح الحساب",BookModels.defaultBank({standaloneBook:184101})],
    closeBankName:["المصرف الافتراضي لغلق الحساب",BookModels.defaultBank({standaloneBook:184102})],
    buyerIssuerText:["محل إصدار هوية المشتري الافتراضي",issuerDefault],
    guarantorIssuerText:["محل إصدار هوية الكفيل الافتراضي",issuerDefault],
    schedulePagination:["ترقيم صفحات الجدول","صفحة {{pageNumber}} / {{pageCount}}"],
    scheduleRegular:["قسط اعتيادي","قسط {{itemNumber}}"],
    scheduleLast:["القسط الأخير","الأخير · {{itemNumber}}"],
    scheduleDeposit:["المقدمة","المقدمة"],
    scheduleExtra:["الدفعة الإضافية","دفعة إضافية"],
    schedulePayment:["دفعة التسوية","دفعة {{itemNumber}}"],
    termOneYear:["سنة كاملة","سنة واحدة"],termYear:["سنة مع أشهر","سنة"],termTwoYears:["سنتان","سنتين"],
    termFewYears:["من ثلاث إلى عشر سنوات","{{yearCount}} سنوات"],termManyYears:["أكثر من عشر سنوات","{{yearCount}} سنة"],
    termOneMonth:["شهر واحد","شهر واحد"],termTwoMonths:["شهران","شهرين"],
    termFewMonths:["من ثلاثة إلى عشرة أشهر","{{monthCount}} أشهر"],termManyMonths:["أحد عشر شهراً","{{monthCount}} شهراً"],
    termHalf:["سنة أو أكثر ونصف","{{yearText}} ونصف"],termBoth:["سنوات وأشهر","{{yearText}} و{{monthText}}"],
  },
  groups:{
    nomPledge:["bankPledgeFree","bankPledgeHeld"],
    exchangePaymentText:["swapIntro","swapPaid","swapExtras","swapCashExtras","swapPayment","swapRegular","swapPhases","swapFirstParty","swapSecondParty"],
    exchangeStageIntro:["swapIntro","swapPaid","swapExtras","swapCashExtras","swapPayment","swapFirstParty","swapSecondParty"],
    exchangeStageEnd:["swapFinal"],
    exchangePlan:["swapPlan","swapSplitPlan"],
    exchangeExtras:["swapExtraLine"],
    externalBuyer:["buyerDelegate"],externalSeller:["sellerDelegate"],
    notes:["purchaseTerms","purchasePayment","purchaseBalance"],
    cashTransferNote:["transferDueText"],
    bankName:["openBankName","closeBankName"],
    buyerIdFrom:["buyerIssuerText"],guarantorIdFrom:["guarantorIssuerText"],
    installmentFrequency:["monthlyFrequency","spacedFrequency"],
    schedulePage:["schedulePagination"],
    duration:["termOneYear","termYear","termTwoYears","termFewYears","termManyYears","termOneMonth","termTwoMonths","termFewMonths","termManyMonths","termHalf","termBoth"],
  },
  scheduleParts:["scheduleRegular","scheduleLast","scheduleDeposit","scheduleExtra","schedulePayment"],
  options(key){return /^scheduleLabel\d+$/.test(key)?this.scheduleParts:this.groups[key]||[];},
  isPart(key){return Object.hasOwn(this.parts,key);},
  applies(key,scope){
    if(!scope)return true;
    if(key==="nomPledge")return scope==="book:"+BankTerms.delivery;
    if(key==="cashTransferNote")return !scope.startsWith("book:")&&!["contract:external","contract:installment"].includes(scope);
    if(["notes","externalBuyer","externalSeller"].includes(key))
      return !scope.startsWith("book:")&&!["contract:cash","contract:installment","contract:exchange"].includes(scope);
    return true;
  },
  isLocal(key,name){
    return this.isPart(key)&&Object.hasOwn(this.fields,name)&&
      (this.parts[key][1].includes("{{"+name+"}}")||this.extraFields(key).includes(name));
  },
  extraFields(key){
    if(key==="swapPayment"||key==="swapExtraLine")return ["itemLabel","itemNumber"];
    return key==="purchasePayment"?["itemNumber"]:[];
  },
  localFields(key,text){
    return this.isPart(key)?[...text.matchAll(/\{\{(\w+)\}\}/g)].map(m=>m[1]).filter(id=>this.isLocal(key,id)):[];
  },
  hint(owner,key){
    if(owner==="nomPledge")return "تُختار صيغة التعهّد بحسب حالة المركبة عند التسليم في إعدادات المصرف.";
    if(key===owner&&owner!=="settlementSummary")return "تُطبّق هذه الصيغة على النتيجة النهائية. اختر إحدى الصيغ أعلاه لتعديل عبارتها.";
    if(/^scheduleLabel/.test(owner))return "تتكرّر الصيغة في كل صف من النوع المحدّد، في جميع صفحات الجدول.";
    if(owner==="bankName")return "يُستخدم هذا الاسم إذا لم يُكتب اسم مصرف آخر في الكتاب.";
    if(owner.endsWith("IdFrom")||owner.startsWith("extraLabel"))return "تُعدّل هذه الصيغة العنوان الافتراضي على الورقة فقط. ما تكتبه يدوياً في الملء له الأولوية.";
    if(owner==="cashTransferNote")return "تظهر هذه العبارة فقط عند اختيار سداد المتبقي عند التحويل. تبقى الملاحظة اليدوية منفصلة.";
    if(owner==="notes")return "تخصّ هذه العبارات سداد عقد الشراء الخارجي فقط. لا تغيّر الملاحظات اليدوية.";
    if(owner==="externalBuyer"||owner==="externalSeller")return "تُستخدم عند اختيار شركة لهذا الطرف. يبقى اسم الشخص في بقية المستندات كما أُدخل.";
    if(owner==="warrantyService")return "تتبدّل صيغة الصيانة تلقائياً حسب علامة المركبة.";
    if(owner==="duration")return "تُختار الصيغة المناسبة تلقائياً حسب المدة بين العقد وآخر قسط.";
    return "عدّل العبارة واحتفظ بالرموز التي تريد تحديثها تلقائياً. تُحفظ كل صيغة على حدة.";
  },
  exampleBase(base){
    return {...base,total:"12,000,000",deposit:"2,000,000",remaining:"10,000,000",payment:"1,000,000",last:"2,000,000",
      count:9,intervalMonths:2,firstDate:"15/01/2027",lastDate:"15/05/2028",phaseAmount:"2,000,000",phaseCount:2,
      phaseSecondCount:4,phaseSecondDate:"15/05/2027"};
  },
  defaults(){
    for(let i=0;i<4;i++){
      const part="extraTitle"+i;
      this.groups["extraLabel"+i]=[part];
      this.parts[part]=["عنوان الدفعة الافتراضي",extraLabelDefault(i)];
    }
    for(const key of ["totalWords","depositWords","paymentWords","remainingWords","lastWords",
      ...["cashWords","extraWords","billWords"].flatMap(s=>[0,1,2,3].map(i=>s+i))]){
      const part=key+"Phrase";
      this.groups[key]=[part];
      this.parts[part]=["كتابة المبلغ والعملة","{{amountInWords}} دينار عراقي فقط"];
    }
    const weekdays=["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"];
    this.groups.day=weekdays.map((day,i)=>{
      this.parts["weekDay"+i]=[day,day];return "weekDay"+i;
    });
  },
  // Sample bindings belong only to the editor. No customer data is ever used
  // to construct the editable source string.
  preferred(key,base,balance){
    if(key==="nomPledge")return d.bookValues?.nomLien?"bankPledgeHeld":"bankPledgeFree";
    if(key==="bankName"&&Number(d.standaloneBook)===184102)return "closeBankName";
    if(key==="installmentFrequency"&&balance.interval>1)return "spacedFrequency";
    if(key==="day")return this.groups.day.find(id=>this.parts[id][1]===base.day);
    if(key==="duration"&&balance.duration)return this.term(balance,base,(id)=>id);
    if(/^scheduleLabel\d+$/.test(key))return base[this.scheduleRows]?.[Number(key.slice(13))]?.key;
  },
  term(balance,base,part){
    if(!balance.lastDate||!calendarDateParts(base.contractDate))return null;
    const [ey,em]=balance.lastDate.split("-").map(Number),[sy,sm]=base.contractDate.split("-").map(Number);
    const count=(ey-sy)*12+em-sm;
    if(!(count>0))return null;
    const y=Math.floor(count/12),m=count%12;
    const years=y===1?(m?"termYear":"termOneYear"):y===2?"termTwoYears":y<=10?"termFewYears":"termManyYears";
    const months=m===1?"termOneMonth":m===2?"termTwoMonths":m<=10?"termFewMonths":"termManyMonths";
    const params={yearCount:y,monthCount:m};
    if(!y)return part(months,params);
    const yearText=part(years,params);
    if(!m)return yearText;
    return m===6?part("termHalf",{...params,yearText}):part("termBoth",{...params,yearText,monthText:part(months,params)});
  },
  // Join active phrases only. Separators are outside the rich text so that an
  // omitted clause leaves neither punctuation nor an empty line on the paper.
  join(list,between){
    const runs=[];
    for(const line of list){
      if(!line||!line.some(r=>r.text))continue;
      if(runs.length)runs.push({text:between});
      runs.push(...line);
    }
    return runs;
  },
  exchange(key,data,r,part,plain){
    const extraRows=()=>(data.extras||[]).filter(x=>amount(x.amount)>0).map((x,i)=>({
      itemLabel:x.label||"دفعة",itemNumber:i+1,itemAmount:money(amount(x.amount)),itemDate:dateLabel(x.date)
    }));
    if(key==="exchangeExtras")return this.join(extraRows().map(row=>part("swapExtraLine",row)),"   ·   ");
    if(key==="exchangePlan")return r.remaining>0?part(r.phase?"swapSplitPlan":"swapPlan"):[];
    const note=plain(data.exchangePaymentNote?.trim());
    if(key==="exchangeStageEnd")return this.join([r.count>0&&part("swapFinal"),note],"\n");
    const manual=data.exchangeManual==="1",show=!manual||r.cashRows?.length;
    if(key==="exchangeStageIntro"&&!show)return [];
    const second=data.exchangePayer==="1";
    const lines=[part("swapIntro",{payerTitle:part(second?"swapSecondParty":"swapFirstParty"),
      payeeTitle:part(second?"swapFirstParty":"swapSecondParty")})];
    if(show){
      if(amount(data.deposit)>0)lines.push(part("swapPaid"));
      if(balanceFirst(data))lines.push(plain("المتبقي: "+money(printedBalance(data,r))+" د.ع."));
      const payments=extraRows().map(row=>part("swapPayment",row));
      if(payments.length)lines.push(part(manual?"swapCashExtras":"swapExtras",{paymentList:this.join(payments,"، ")}));
      if(key==="exchangePaymentText"&&r.count>0&&(r.payment>0||r.last>0))lines.push(part(r.phase?"swapPhases":"swapRegular"));
    }
    if(key==="exchangePaymentText")lines.push(note);
    return this.join(lines,"\n");
  },
  render(key,raw,base,r,part,plain){
    if(key==="nomPledge")return BankDelivery.is(d)&&(typeof d.bookValues?.nomLien==="boolean"||App.mode==="design")
      ?part(this.preferred(key,base,r)): [];
    if(key.endsWith("IdFrom")||key.startsWith("extraLabel")){
      const id=this.groups[key][0];
      return raw===this.parts[id][1]?part(id):plain(raw);
    }
    if(key.startsWith("exchange"))return d.contractType==="exchange"?this.exchange(key,d,r,part,plain):[];
    if(key==="installmentFrequency")return part(r.interval===1?"monthlyFrequency":"spacedFrequency");
    if(key==="bankName"){
      if(!BookModels.isBank(d)||String(d.bookValues?.bankName||"").trim())return plain(raw);
      return part(Number(d.standaloneBook)===184101?"openBankName":"closeBankName");
    }
    if(key==="externalBuyer"||key==="externalSeller"){
      const company=base[key+"Represented"];
      return company?part(key==="externalBuyer"?"buyerDelegate":"sellerDelegate",{partyName:base[key+"Name"],partyCompany:company}):plain(raw);
    }
    if(key==="notes"){
      if(!External.active())return plain(raw);
      const terms=r.cashRows.map((row,i)=>part("purchasePayment",{itemNumber:i+1,itemAmount:money(row.value),itemDate:dateLabel(row.date)}));
      if(r.remaining>0&&d.cashDueDate&&(!archivedCalculations.has(d)||d.paymentPlanVersion===2))
        terms.push(part("purchaseBalance",{dueOn:dateLabel(d.cashDueDate)}));
      const payments=terms.length?part("purchaseTerms",{externalTerms:this.join(terms,"، ")}):null;
      return this.join(balanceFirst(d)?[payments,plain(raw)]:[plain(raw),payments]," · ");
    }
    if(key==="cashTransferNote")return plain(raw); // The generated line belongs only on the transfer sheet.
    if(key==="day"){
      const id=this.preferred(key,base,r);
      return id?part(id):plain(raw);
    }
    if(key==="duration")return this.term(r,base,part)||plain(raw);
    if(key==="schedulePage"){
      const rows=base[this.scheduleRows];
      return rows?part("schedulePagination",rows.page):plain(raw);
    }
    if(/^scheduleLabel\d+$/.test(key)){
      const row=base[this.scheduleRows]?.[Number(key.slice(13))];
      return row?.key?part(row.key,{itemNumber:row.number}):plain(raw);
    }
    if(/Words\d*$/.test(key)){
      const unit=" دينار عراقي فقط";
      return String(raw).endsWith(unit)?part(key+"Phrase",{amountInWords:raw.slice(0,-unit.length)}):plain(raw);
    }
    return plain(raw);
  }
};
VariableWording.defaults();
