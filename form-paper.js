// One coordinate system for editable controls, the published sheet and the A4 PDF.
const FormPaper = {
  width:794,height:1123,ink:"#172f43",muted:"#4c6574",line:"#c2d0d6",accent:"#17576a",
  sectionColors:{
    "بيانات الاستمارة":"#e3eaf0","المشتري":"#dce8f2","الكفيل":"#e9e4f0","البائع":"#f0e6da",
    "المركبة":"#dcebed","المركبة القديمة":"#f1e0df","المركبة الجديدة":"#dceee3",
    "الدفع":"#dde7f2","الدفعات":"#e9e4ed","الملاحظة":"#f2ecd9","الأقساط":"#dcebee",
    "تفاصيل إضافية":"#e5e9ed","الاعتماد":"#deede5","البائع والتوقيع":"#e9e5ed"
  },
  phoneWidth:378,
  dateControls:new WeakMap(),
  dateValue(data,key,frozen=false){
    if(key==="externalWaiverDate")return External.waiverDate(data,frozen);
    return SalesForms.value(data,key)??"";
  },
  formattedNumber(value){
    const digits=this.rawNumber(value);
    return /^\d{1,15}$/.test(digits)?digits.replace(/\B(?=(\d{3})+(?!\d))/g,","):digits;
  },
  rawNumber(value){
    const original=String(value??"").trim(),digits=normalizeDigits(original).replace(/[,،٬\s]/g,"");
    if(/^\d+$/.test(digits)||/^\d{1,3}(?:\.\d{3})+$/.test(digits))return digits.replace(/\./g,"");
    return original;
  },
  isIPad(device=navigator){
    return /iPad/i.test(device.userAgent)||(/Macintosh/i.test(device.userAgent)&&device.maxTouchPoints>1);
  },
  isPhone(device=navigator){
    const ua=device.userAgent||"";
    if(this.isIPad(device)||/Tablet|PlayBook|Silk\//i.test(ua))return false;
    return device.userAgentData?.mobile===true||/iPhone|iPod|Windows Phone|Android.*\bMobile\b|\bMobi\//i.test(ua);
  },
  layout(f,{contract:documentEditor=false,phone=false,capture=false,editing=false}={}){
    const contract=documentEditor&&!f.data.offlineSalesForm;
    const v=f.data,brands=Cloud.formsReady?Cloud.brands:cfg.companies,selected=printedCompany(v)||f.company||brands[0]?.id;
    const company=cfg.companies.find(c=>c.id===selected)||{id:selected,name:brands.find(c=>c.id===selected)?.name||""};
    const types=SalesForms.types,external=v.contractType==="external",exchange=v.contractType==="exchange",cash=v.contractType==="cash";
    const lists={agencyChoice:AgencyChoice.options(v),companyId:brands.map(c=>[c.id,c.name]),contractType:Object.entries(types),branch:(brands.find(b=>b.id===selected)?.branches||[{name:cfg.fixed.branch}]).map(b=>[b.name,b.name]),
      brand:[["auto","تلقائي"],["changan","شانجان"],["deepal","ديبال"]],exchangePayer:[["0","الطرف الأول"],["1","الطرف الثاني"]]};
    if(contract)lists.companyId=Array.from($("companySelect").options,o=>[o.value,o.text]);
    else if(editing)lists.companyId=Cloud.writingBrands(f.branch||v.numberBranch||cfg.fixed.branch,brands)
      .map((c,_,choices)=>[c.id,BranchBrands.choice(c,choices)]);
    if(contract)lists.contractType=Array.from($("archiveContractType").options).filter(o=>!o.disabled&&!o.hidden).map(o=>[o.value,o.text]);
    if(editing&&!contract&&Cloud.formsReady)lists.contractType=lists.contractType.filter(([id])=>
      id===v.contractType||(!SheetLibrary.retired("contract:"+id)&&!SheetLibrary.pending("contract:"+id)));
    if(seed.offlineCatalog)lists.contractType=lists.contractType.filter(([id])=>{
      const template=ContractTemplates.find(id);
      return Cloud.canCreateDocument({...v,contractType:template?.baseType||id,templateId:template?.id});
    });
    if(editing&&!f.first_release&&!f.revising&&BranchBrands.canRoute(lists.companyId)){
      const automatic=v.plateCompanyMode==="auto";
      lists.companyId.push(automatic?["pin","تثبيت الشركة الحالية"]:["auto","العودة للاختيار التلقائي"]);
    }
    const scope="contract:"+(v.templateId||v.contractType);
    const style=cfg.design?.documentLayouts?.[scope]?.paperFields||{};
    const sheets=[];let sheet,y;
    const text=(x,y,w,h,value,size=18,align="right",bold=false,color=this.ink)=>sheet.push({kind:"text",x,y,w,h,value,size,align,bold,color});
    const rect=(x,y,w,h,fill="#fff",stroke=this.line)=>sheet.push({kind:"rect",x,y,w,h,fill,stroke});
    const left=phone?8:32,wide=phone?this.phoneWidth-2*left:730,half=phone?wide:362,right=left+wide-half;
    const newPage=()=>{
      sheet=[];sheets.push(sheet);y=98;
      const logo=Images.companySource(company,"headerLogo");
      const logoX=left+6,logoWidth=phone?66:115,mid=left+wide/2,titleX=mid+33,titleWidth=left+wide-8-titleX;
      if(v.customerPhoto)sheet.push({kind:"logo",x:mid-23,y:23,w:46,h:52,src:v.customerPhoto});
      if(logo)sheet.push({kind:"logo",headerLogo:true,x:logoX,y:28,w:logoWidth,h:49,src:logo});
      text(titleX,26,titleWidth,35,company.name,phone?21:27,"right",true);
      text(titleX,60,titleWidth,24,"استمارة مبيعات  /  "+(types[v.contractType]||""),19,"right",false,this.muted);
      rect(logoX,88,wide-12,2,this.accent,null);
    };
    // Measurements are page pixels. Weighted columns reserve room for actual values.
    const headingHeight=phone?25:18,rowHeight=phone?40:26,sectionGap=8;
    const rowY=index=>y+headingHeight+index*rowHeight;
    const advance=rows=>{y=rowY(rows)+sectionGap;};
    const defaultBand=(label,width)=>Math.min(width*.44,Math.max(48,Math.ceil((label.length*6+6)/24)*24));
    const longCompany=editing&&lists.companyId.some(([id])=>id===BranchBrands.cars);
    let totalBand;
    const field=(key,label,x,y,w,h=rowHeight,type="text",band=defaultBand(label,w))=>{
      if(type==="region")band=0;
      const spec=style[key];if(spec?.label&&spec.label!==key)label=String(spec.label).slice(0,60);else if(label===key)label=FieldStudio.label(key);
      if(key==="bookValues.CITY"&&["المحافظة","محافظة"].includes(label))label="ملاحظة عامة";
      if(spec&&Number.isFinite(spec.band))band=w*Math.max(0,Math.min(60,spec.band))/100;
      if(key==="total")totalBand=band;
      if((key==="deposit"||key==="cashReceived")&&totalBand!=null&&!Number.isFinite(spec?.band))band=Math.min(w*.6,totalBand);
      const raw=key.startsWith("bookValues.")&&SalesForms.value(v,key)==null?FieldStudio.fields()[key.slice(11)]?.value:
        key==="branch"?f.branch:key==="contractType"&&contract?(v.templateId||v.contractType):key==="companyId"?selected:
        type==="date"?this.dateValue(v,key,!editing):SalesForms.value(v,key);
      const compactTitle=longCompany&&!phone&&["companyId","contractType","branch","formSellerId","formSellerName"].includes(key);
      const size=Math.min(26,Math.max(12,Number(spec?.size)||(compactTitle?16:18)));
      const ink=/^#[a-f0-9]{6}$/i.test(spec?.ink)?spec.ink:this.ink;
      sheet.push({kind:"field",key,label,type,x,y,w:w-band,h,size,ink,value:raw??"",options:lists[key]});
      if(band){rect(x+w-band,y,band,h,"#40596b",null);text(x+w-band+1,y,band-2,h,label,15,"center",true,"#ffffff");}
    };
    const lane=(title,x,top,w)=>{
      const color=this.sectionColors[title];
      rect(x,top,w,headingHeight,color,null);
      text(x+9,top,w-19,headingHeight,title,15,"right",true,this.ink);
    };
    const grid=(defs,x,top,width,h=rowHeight)=>{
      const weightOf=d=>Math.max(.3,Math.min(12,Number(style[d[0]]?.weight)||d[3]||1));
      const units=defs.reduce((n,d)=>n+weightOf(d),0);let edge=x+width;
      for(const def of defs){
        const [key,label,type]=def,w=width*weightOf(def)/units;edge-=w;field(key,label,edge,top,w,h,type);
      }
    };
    newPage();
    const seller=v.formSellerId||"";
    const sellerName=v.formSellerName||f.sellerDisplay||f.seller_name||(seller&&f.author_name)||"";
    lists.formSellerId=[["",seller?"":sellerName]];
    if(editing&&!sellerName){
      if(v.contractType==="external")lists.formSellerId[0][1]="اختياري";
      else if(SalesForms.needsSeller(v))lists.formSellerId[0][1]="اختر موظف المبيعات";
    }
    if(seller)lists.formSellerId.push([seller,sellerName]);
    const sellerKey=documentEditor&&!Cloud.enabled?"formSellerName":"formSellerId";
    const meta=[["companyId","الشركة",null,longCompany?7:4],["contractType","نوع العقد",null,longCompany?4:3],["branch","الفرع",null,longCompany?3.5:3]];
    if(contract&&editing)meta.push(["number","العدد","text",longCompany?2:3]);
    if(editing)meta.push([sellerKey,"البائع",null,5]);
    const split=editing?2:1;
    if(phone&&longCompany){
      grid(meta.splice(0,1),left,y,wide);y+=rowHeight;
      grid(meta.splice(0,2),left,y,wide);y+=rowHeight;
    }else if(phone){
      grid(meta.splice(0,split),left,y,wide);y+=rowHeight;
      if(contract&&editing){grid(meta.splice(0,2),left,y,wide);y+=rowHeight;}
    }
    grid(meta,left,y,wide,phone?rowHeight:30);y+=(phone?rowHeight:30)+sectionGap;
    const party=(role,title,x,externalParty=false)=>{
      lane(title,x,y,half);
      const k=externalParty?"external"+role:role.toLowerCase();
      const name=k,phone=k+"Phone",id=k+"Id",address=k+"Address";
      grid([[name,title]],x,rowY(0),half);
      grid([[phone,"الهاتف","tel"]],x,rowY(1),half);
      const identity=[[id,"الهوية","text",.56]];
      if(!externalParty)identity.push([k+"IdDate","تاريخها","date",.44]);
      if(!externalParty||!v[k+"Company"])grid(identity,x,rowY(2),half);
      if(externalParty&&contract){lists[k+"Company"]=Array.from($(k+"Company")?.options||[],o=>[o.value,o.text]);}
      if(!externalParty)grid([[k+"IdFrom","محلها"]],x,rowY(3),half);
      grid([[address,"العنوان"]],x,rowY(externalParty?3:4),half);
      if(externalParty&&contract)grid([[k+"Company","المدير المفوض"]],x,rowY(4),half);
      if(!externalParty){
        const keys=k==="buyer"?["district","street","house"]:["guarantorDistrict","guarantorStreet","guarantorHouse"];
        grid(keys.map((key,i)=>[key,["محلة","زقاق","دار"][i]]),x,rowY(5),half);
      }
    };
    party("Buyer","المشتري",right,external);
    const partyRows=external?(contract?5:4):6;
    if(phone&&capture){
      sheet.push({kind:"capture",photo:"identity",x:left,y:rowY(partyRows),w:wide,h:32});y+=32;
    }
    if(phone&&!cash)advance(partyRows);
    if(!external&&!cash)party("Guarantor","الكفيل",left);
    if(external)party("Seller","البائع",left,true);
    advance(partyRows);
    const vehicle=(old,x,w)=>{
      const key=k=>old?"old"+k[0].toUpperCase()+k.slice(1):k,compact=exchange;
      lane(old?"المركبة القديمة":exchange?"المركبة الجديدة":"المركبة",x,y,w);
      const short=1.7;
      const narrowContract=contract&&!old&&(phone||compact);
      const car=[key("car"),"المركبة","car",phone?3.4:5],color=[key("color"),"اللون","text",narrowContract?2.4:compact?5:short],model=[key("model"),"الموديل","number",short];
      const long=phone?3.8:compact?5:5+short;
      const plate=[key("plate"),"اللوحة","plate",long],mileage=[key("mileage"),"العداد","number",short],vin=[key("vin"),"الشاصي","vin",long];
      const guarantee=external?["externalKeys","بصمة / مفتاح","text",2]:["warrantyYears","الضمان","number",short];
      const regionKey=key("plate")+"RegionOverride",detected=Plate.labels[Plate.region(v[key("plate")])];
      lists[regionKey]=[["",editing?(detected?detected+" · تلقائي":"تلقائي"):(detected||"")],...Object.entries(Plate.labels)];
      const region=[regionKey,old?"منطقة اللوحة القديمة":"منطقة اللوحة","region",phone?1.65:1.5];
      const plateRow=editing?[plate,region,mileage]:[plate,mileage];
      const brand=["brand","تصنيف السيارة","text",compact&&!phone?4:2.9];
      let lines;
      if(narrowContract){
        // Keep the vehicle and its classification together without squeezing the VIN.
        lines=[[car,brand],plateRow,[color,model,guarantee],[vin]];
      }else if(compact){
        lines=[[car,model],plateRow,old?[color]:[color,guarantee],[vin]];
      }else{
        lines=[contract?[car,brand,color,model]:[car,color,model],plateRow,[vin,guarantee]];
      }
      if(external)lines.push([["externalPurchaseDate","تاريخ الشراء","date"],["externalWaiverDate","تاريخ التنازل","date"]]);
      if(contract&&v.noWarranty&&!external)for(const line of lines){const i=line.indexOf(guarantee);if(i>=0)line.splice(i,1);}
      lines.forEach((defs,i)=>grid(defs,x,rowY(i),w));
      return lines.length;
    };
    if(exchange){
      const oldRows=vehicle(true,right,half);
      if(phone)advance(oldRows);
    }
    advance(vehicle(false,left,exchange?half:wide));
    if(phone&&capture){sheet.push({kind:"capture",photo:"vin",x:left,y,w:wide,h:32});y+=36;}
    lane("الدفع",left,y,wide);
    const amountWeight=phone?1.35:2;
    grid([["total","المبلغ الكلي","money",amountWeight],["formFees","الرسوم","money",1]],left,rowY(0),wide);
    const receiptOption=!editing&&archivedCalculations.has(v)&&v.depositDate
      ?["depositDate","تاريخه","date",1]:["agencyChoice","الوكالة","choice",1];
    grid([[cash||external?"cashReceived":"deposit","الواصل","money",amountWeight],receiptOption],left,rowY(1),wide);y=rowY(2);
    if(exchange&&!contract){grid([["exchangeOldDebt","ذمة المركبة القديمة"]],left,y,wide);y+=rowHeight;}
    y+=sectionGap;lane("الدفعات",right,y,half);
    const list=cash||external?"cashPayments":"extras";
    for(let i=0;i<4;i++){
      grid([[list+"."+i+".amount","الدفعة "+(i+1),"money",.62],[list+"."+i+".date","التاريخ","date",.44]],right,rowY(i),half);
    }
    if(phone)advance(4);
    lane("الملاحظة",left,y,half);
    const noteRows=phone?2:4;
    field("notes","الملاحظة",left,rowY(0),half,noteRows*rowHeight,"textarea",0);advance(noteRows);
    const installment=!external&&!cash&&(!exchange||v.exchangeManual!=="1");
    if(installment){
      lane("الأقساط",left,y,wide);
      const settings=[["firstDate","بداية الأقساط","date",3],["intervalMonths","كل (شهر)","number",1],
        ["phaseEnabled","مرحلتان","checkbox",1.35]];
      const standard=[["payment","القسط","money",1.65],["count","عددها","number",1]];
      const rows=v.phaseEnabled?[
        [["phasePayment","قسط الأولى","money",1.65],["phaseCount","عدد الأولى","number",1]],
        [["payment","قسط الثانية","money",1.65],["phaseSecondCount","عدد الثانية","number",1]],
      ]:[standard];
      if(!contract){
        const note=["formInstallmentNote","ملاحظة الأقساط","text",3.4];
        if(phone)rows.push([note]);else rows.at(-1).push(note);
      }
      rows.push(settings);
      rows.forEach((row,i)=>grid(row,left,rowY(i),wide));
      advance(rows.length);
    }
    const terms=[];
    if(contract&&TransferLetter.visibleToIssuer(v)&&(cash||external||exchange)){
      const switchKey=(external?"external":cash?"cash":"exchange")+"TransferLetter";
      if(!TransferLetter.paidInFull(v))terms.push([switchKey,"طباعة نقل الملكية","checkbox"]);
      if(TransferLetter.applies(v)){
        terms.push(["cashTransferNote","ملاحظة نقل الملكية"]);
        if((cash||exchange)&&!TransferLetter.paidInFull(v))terms.push([cash?"cashPayAtTransfer":"exchangePayAtTransfer","يسدّد عند التحويل","checkbox"]);
      }
    }
    if(exchange)terms.push(["exchangePayer","دافع الفرق"],["exchangeManual","تسوية يدوية","manual"],["exchangePaymentNote","طريقة الدفع"]);
    if(cash||external)terms.push(["cashDueDate","تاريخ سداد الرصيد","date"]);
    if(!external)terms.push(...dataDefs.noteInputs.filter(([k])=>k!=="warrantyYears"));
    const used=new Set(sheets.flat().filter(c=>c.key).map(c=>c.key));
    const legacy=cfg.design?.fillAppearance?.[scope]||{};
    const rules=contract?FieldStudio.fields():{};
    const detached=contract&&(Object.keys(legacy).length||Object.values(rules).some(VariableRules.hasInput))
      ? FieldStudio.contractDetached(scope):null;
    for(const [id,spec] of Object.entries(legacy)){
      const key=spec.binding||id;
      if(spec.kind==="field"&&!spec.hidden&&!detached?.has(key)&&!used.has(key)&&!terms.some(d=>d[0]===key||d[0]==="bookValues."+key)&&key!=="number"&&/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key)&&!Object.hasOwn(Object.prototype,key))
        terms.push(["bookValues."+key,spec.title||key,spec.type||"text"]);
    }
    if(contract){
      for(const key of FieldStudio.sorted(Object.keys(rules))){
        const spec=rules[key];
        if(!VariableRules.hasInput(spec)||spec.hidden||detached?.has(key)||!VariableRules.validKey(key)||
          spec.scope&&spec.scope!==scope&&"contract:"+spec.scope!==scope||used.has(key)||terms.some(t=>t[0]==="bookValues."+key))continue;
        terms.push(["bookValues."+key,spec.label,spec.source==="toggle"?"checkbox":"text"]);
      }
    }
    // Retain the original variable binding for existing drafts and templates.
    const noteIndex=terms.findIndex(([key,label])=>key==="bookValues.CITY"&&
      ["المحافظة","محافظة","ملاحظة عامة"].includes(style[key]?.label||label));
    const generalNote=noteIndex<0?null:terms.splice(noteIndex,1)[0];
    if(terms.length){lane("تفاصيل إضافية",left,y,wide);y+=headingHeight;}
    const columns=phone?2:3;
    for(let i=0;i<terms.length;i+=columns){if(!phone&&y+rowHeight>980)newPage();grid(terms.slice(i,i+columns),left,y,wide);y+=rowHeight;}
    if(!phone&&y>980){const k=(980-138)/(y-138);for(const item of sheet){if(item.y>=138){item.y=138+(item.y-138)*k;item.h*=k;}}}
    // Place signatures directly after the final row, with a consistent writing area.
    y+=12;
    if(!f.approved||f.rejected_at){lane("الاعتماد",right,y,half);rect(right,rowY(0),half,88);}
    const sellerY=phone?rowY(0)+88+sectionGap:y;
    lane("البائع والتوقيع",left,sellerY,half);rect(left,sellerY+headingHeight,half,88);
    if(!editing)field(sellerKey,"البائع",left+8,sellerY+30,half-16,28);
    text(left+12,sellerY+64,half-26,24,"التوقيع",16,"right",false,this.muted);
    rect(left+22,sellerY+88,half-87,1,this.line,null);
    if(f.rejected_at){
      if(ContractAssets.rejectStamp)sheet.push({kind:"logo",src:ContractAssets.rejectStamp,x:right+half-93,y:y+24,w:70,h:59});
      else text(right+half-105,y+35,100,38,"مرفوضة",23,"center",true,"#a52c3a");
      sheet.push({kind:"text",x:right+9,y:y+28,w:half-125,h:68,value:f.rejection_note||"",size:16,align:"right",color:this.ink,multi:true});
    }else if(f.approved){
      const signerWidth=146,signerLeft=right+half-signerWidth,stampSize=88;
      sheet.push({kind:"logo",src:"assets/media/be239c2d2d9d6204824d16f6d7d51f5885a8319f2d7236bf2f96cffb4206b545.png",x:signerLeft+(signerWidth-stampSize)/2,y,w:stampSize,h:stampSize,opacity:.73});
      text(signerLeft,y+stampSize,signerWidth,21,f.approved_by||"",17,"center",true);
      if(f.approval_note)sheet.push({kind:"text",x:right+6,y:y+23,w:half-signerWidth-14,h:73,value:f.approval_note,size:16,align:"right",color:this.ink,multi:true});
    }
    let bottom=sellerY+headingHeight+88;
    if(generalNote){
      const [key,,type]=generalNote;
      field(key,"ملاحظة عامة",left,bottom+sectionGap,wide,rowHeight,type);
      bottom+=sectionGap+rowHeight;
    }
    // Use the available writing area on shorter forms. Signatures stay with
    // their content, and custom multi-page forms retain their page breaks.
    if(!phone&&sheets.length===1){
      const start=98,scale=Math.min(1.26,(this.height-42-start)/(bottom-start));
      for(const item of sheet)if(item.y>=start){
        item.y=start+(item.y-start)*scale;item.h*=scale;
      }
    }
    return sheets;
  },
  logos:new Map(),
  logo(src){
    if(!this.logos.has(src)){
      if(this.logos.size>=6)this.logos.delete(this.logos.keys().next().value);
      const img=new Image();img.src=WebResources.url(src.replace(/^\.\//,""));
      const decoded=img.decode().then(()=>img).catch(error=>{if(this.logos.get(src)===decoded)this.logos.delete(src);throw error;});
      this.logos.set(src,decoded);
    }
    return this.logos.get(src);
  },
  textLayout(ctx,s){
    const field=s.kind==="field",value=String(field?this.displayValue(s):s.value);
    const multi=field?s.type==="textarea":s.multi,bold=field||s.bold;
    const dir=s.type==="plate"?Plate.direction(value):["date","vin","tel"].includes(s.type)?"ltr":"rtl";
    const align=field?"center":s.align;
    let size=s.size||18,rows,step;
    for(;;){
      ctx.font=(bold?"700 ":"400 ")+size+"px Alyamama";step=size*1.18;rows=[];
      if(!multi){rows=[value];break;}
      for(const para of value.split(/\r?\n/)){
        let line="";
        for(const ch of para){
          if(line&&ctx.measureText(line+ch).width>s.w-8){rows.push(line);line="";}
          line+=ch;
        }
        rows.push(line);
      }
      if(rows.length*step<=s.h||size<=8)break;
      size--;
    }
    step=Math.min(step,s.h/rows.length);
    return {rows,size,bold,dir,align,color:field?s.ink:s.color,x:align==="center"?s.x+s.w/2:s.x+s.w-3,
      y:multi?s.y+step*.5:s.y+s.h*.53,step};
  },
  async draw(sheet,values,scale=2){
    await WebResources.loadDocumentFont();
    const canvas=document.createElement("canvas");canvas.width=this.width*scale;canvas.height=this.height*scale;
    const ctx=canvas.getContext("2d");ctx.scale(scale,scale);ctx.fillStyle="#fff";ctx.fillRect(0,0,this.width,this.height);ctx.direction="rtl";ctx.textBaseline="middle";
    const write=s=>{
      ctx.save();ctx.beginPath();ctx.rect(s.x,s.y,s.w,s.h);ctx.clip();
      const t=this.textLayout(ctx,s);ctx.textAlign=t.align;ctx.fillStyle=t.color;ctx.direction=t.dir;
      t.rows.forEach((r,i)=>ctx.fillText(r,t.x,t.y+i*t.step,Math.max(1,s.w-5)));ctx.restore();
    };
    for(const s of sheet){
      if(s.kind==="rect"){ctx.fillStyle=s.fill;ctx.fillRect(s.x,s.y,s.w,s.h);if(s.stroke){ctx.strokeStyle=s.stroke;ctx.strokeRect(s.x+.5,s.y+.5,s.w-1,s.h-1);}}
      if(s.kind==="text")write(s);
      if(s.kind==="logo"&&/^(?:data:image\/(?:png|jpeg|webp);base64,|(?:\.\/)?assets\/media\/)/i.test(s.src)){
        const img=await this.logo(s.src),k=Math.min(s.w/img.width,s.h/img.height);
        ctx.save();ctx.globalAlpha=s.opacity??1;
        ctx.drawImage(img,s.x+(s.w-img.width*k)/2,s.y+(s.h-img.height*k)/2,img.width*k,img.height*k);
        ctx.restore();
      }
      if(s.kind!=="field")continue;
      ctx.strokeStyle=this.line;ctx.beginPath();ctx.moveTo(s.x+.5,s.y);ctx.lineTo(s.x+.5,s.y+s.h-.5);ctx.lineTo(s.x+s.w,s.y+s.h-.5);ctx.stroke();
      if(values)write(s);
    }return canvas;
  },
  screen(sheet,values,pageWidth=this.width,pageHeight=this.height){
    const ns="http://www.w3.org/2000/svg";
    const make=(tag,attrs,parent)=>{
      const el=document.createElementNS(ns,tag);
      for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value);
      parent?.append(el);return el;
    };
    const svg=make("svg",{viewBox:"0 0 "+pageWidth+" "+pageHeight,"aria-hidden":"true",class:"form-art"});
    const ctx=this.measureContext??=document.createElement("canvas").getContext("2d");
    for(const s of sheet){
      const {x,y,w:width,h:height}=s;
      if(s.kind==="rect"){make("rect",{x,y,width,height,fill:s.fill,stroke:s.stroke||"none"},svg);continue;}
      if(s.kind==="logo"){
        if(/^(?:data:image\/(?:png|jpeg|webp);base64,|(?:\.\/)?assets\/media\/)/i.test(s.src)){
          const image=make("image",{x,y,width,height,opacity:s.opacity??1,href:WebResources.url(s.src.replace(/^\.\//,""))},svg);
          if(s.headerLogo)image.dataset.printLogo=width/height;
        }
        continue;
      }
      if(s.kind==="field"){
        make("path",{d:"M "+(x+.5)+" "+y+" v "+(height-.5)+" h "+(width-.5),fill:"none",stroke:this.line},svg);
        if(!values)continue;
      }else if(s.kind!=="text")continue;
      const t=this.textLayout(ctx,s);
      if(!t.rows.some(Boolean))continue;
      const box=make("svg",{x,y,width,height,overflow:"hidden"},svg);
      t.rows.forEach((row,i)=>{
        const label=make("text",{x:t.x-x,y:t.y-y+i*t.step,direction:t.dir,
          "text-anchor":t.align==="center"?"middle":t.dir==="rtl"?"start":"end",
          "dominant-baseline":"central","font-family":"Alyamama","font-size":t.size,
          "font-weight":t.bold?700:400,fill:t.color},box);
        const available=Math.max(1,width-5);
        if(ctx.measureText(row).width>available){label.setAttribute("textLength",available);label.setAttribute("lengthAdjust","spacingAndGlyphs");}
        label.textContent=row;
      });
    }
    return svg;
  },
  displayValue(s){
    if(s.key==="agencyChoice")return s.options.find(([key])=>key===s.value)?.[1].split(" · ")[0]||"";
    let v=s.options?s.options.find(([key])=>key===s.value)?.[1]??s.value:s.value;
    if(s.type==="checkbox"||s.type==="manual")return (s.type==="manual"?v==="1":v===true)?"✓":"";
    if(s.type==="plate")return Plate.printed(v);
    if(s.type==="date")return String(v).replace(/^(\d{4})-(\d{2})-(\d{2})$/,"$3/$2/$1");
    if(this.groupsNumber(s))return this.formattedNumber(v);
    return v;
  },
  groupsNumber(field){
    return field.type==="money"||(field.type==="number"&&!/model$/i.test(field.key));
  },
  inputValue(field,input){
    if(field.type==="plate")return Plate.parse(input.value).text;
    return this.groupsNumber(field)?this.rawNumber(input.value):input.value;
  },
  prepareNumber(input,field){
    const grouped=this.groupsNumber(field);
    if(!grouped&&!["number","tel"].includes(field.type)&&
        !/^(?:(?:buyer|guarantor|externalBuyer|externalSeller)Id|(?:guarantor)?(?:district|street|house))$/i.test(field.key))return;
    input.dir="ltr";
    input.dataset.numberEntry="";
    if(!grouped)return;
    input.dataset.groupedNumber="";
    input.value=this.formattedNumber(field.value);
    // Grouping is for display. Never make a separator an editable digit.
    // Let keyboard focus/select-all finish before translating a selection to raw digits.
    input.onfocus=()=>queueMicrotask(()=>{
      if(input!==document.activeElement)return;
      const display=input.value,raw=this.rawNumber(display);
      if(raw===display)return;
      const {selectionStart:start,selectionEnd:end,selectionDirection:direction}=input;
      const offset=i=>display.slice(0,i).replace(/[,،٬.\s]/g,"").length;
      input.value=raw;
      input.setSelectionRange(offset(start),offset(end),direction);
    });
    input.onblur=()=>{
      const display=this.formattedNumber(input.value);
      if(display!==input.value)input.value=display;
    };
  },
  bindEntryCaret(root){
    // A browser can move the caret after focus, especially on a touch keyboard.
    // Only finish the first short tap. Subsequent taps, drags and keys stay native.
    let tap=null;
    root.addEventListener("pointerdown",event=>{
      const input=event.target;
      tap=null;
      if(!event.isPrimary||event.button!==0||event.shiftKey||event.ctrlKey||event.metaKey||event.altKey||
         input===document.activeElement||!input.matches("input[data-number-entry],input[data-date-part]")||
         !input.value||input.disabled||input.readOnly)return;
      tap={input,id:event.pointerId,x:event.clientX,y:event.clientY,time:event.timeStamp};
    });
    root.addEventListener("pointermove",event=>{
      if(tap&&event.pointerId===tap.id&&Math.hypot(event.clientX-tap.x,event.clientY-tap.y)>5)tap=null;
    },{passive:true});
    root.addEventListener("pointercancel",()=>{tap=null;});
    root.addEventListener("click",event=>{
      const first=tap;tap=null;
      if(!first||first.input!==event.target||document.activeElement!==first.input||
         event.timeStamp-first.time>500||!event.detail)return;
      const input=first.input;
      if(input.dataset.datePart)input.select();
      else input.setSelectionRange(input.value.length,input.value.length);
    });
  },
  updateRegion(page,data,key){
    const select=page.querySelector('[data-key="'+key+'RegionOverride"]');
    if(!select)return;
    const name=Plate.labels[Plate.region(data[key])];
    select.options[0].text=name?name+" · تلقائي":"تلقائي";
  },
  routeSalesCompany(form,viewer,capture){
    if(form.revising||form.first_release)return;
    const next=Plate.suggestedCompany(form.data,"plate",form.branch);
    if(!next||next===printedCompany(form.data))return;
    const brand=SalesForms.formBrands.find(b=>b.id===next);
    if(!brand?.branches?.some(b=>b.name===form.branch))return;
    form.data.printCompanyId=next===form.data.companyId?"":next;
    const simple=viewer.querySelector(".simple-meta");
    if(simple){
      const select=simple.querySelector('[data-key="companyId"]');
      if(select)select.value=next;
      return;
    }
    // Refresh the printed header under the controls while preserving the focused input.
    const phone=viewer.phone,width=phone?this.phoneWidth:this.width;
    const sheets=this.layout(form,{phone,capture,editing:true});
    viewer.querySelectorAll(".sales-paper").forEach((page,i)=>{
      const art=page.querySelector(".form-art");
      art.replaceWith(this.screen(sheets[i],false,width,art.viewBox.baseVal.height));
    });
    viewer.querySelector('[data-key="companyId"]').value=next;
    const branch=viewer.querySelector('[data-key="branch"]');
    SalesForms.configureBranch(branch,form);
    const seller=viewer.querySelector('[data-key="formSellerId"]');
    if(seller)SalesForms.sellerOptions(seller,form);
  },
  wheelFactor(event,height){
    const unit=event.deltaMode===1?16:event.deltaMode===2?height:1;
    return Math.exp(-Math.max(-240,Math.min(240,event.deltaY*unit))*.002);
  },
  // Use the full form's field definitions and input handlers. Only mount the visible controls.
  simpleFields(page,sheet,f,scope){
    const v=f.data,el=SalesForms.el;
    const fields=new Map(sheet.filter(s=>s.kind==="field").map(s=>[s.key,s])),visible=[];
    const external=v.contractType==="external",exchange=v.contractType==="exchange";
    const buyerIsCustomer=v.externalSellerCompany||(!v.externalBuyerCompany&&v.externalBuyer);
    const customer=!external?"buyer":buyerIsCustomer?"externalBuyer":"externalSeller";
    page.className="simple-form paper-editable";page.dir="rtl";
    const meta=el("div"),brand=fields.get("companyId"),type=fields.get("contractType");
    meta.className="simple-meta";
    if(type)visible.push({...type,mount:meta});
    if(brand?.options?.length>1)visible.push({...brand,mount:meta});
    else meta.append(el("span",SalesForms.formBrands.find(b=>b.id===printedCompany(v))?.name));
    meta.append(el("span",f.branch));page.append(meta);
    let group;
    const section=(key,title,icon)=>{
      group=el("section");
      group.dataset.section=key;
      const heading=el("h2");heading.innerHTML=Archive.icon(icon);heading.append(title);
      group.append(heading);page.append(group);
    };
    const field=(key,title,half=false)=>{
      const s=fields.get(key);if(!s)return;
      const mount=el("label");
      mount.className=half?"simple-half":"";
      if(s.type==="checkbox")mount.classList.add("simple-check");
      mount.append(el("span",title));group.append(mount);
      visible.push({...s,label:title,mount});
    };
    const photos=kind=>{
      const album=FormPhotos.gallery(f,true,scope,{phone:true,only:kind});
      const actions=el("div");actions.className="simple-cameras";
      actions.append(FormPhotos.controls(f,kind,album.refresh,true));
      group.append(actions,album);
    };
    section("customer",external?(buyerIsCustomer?"الزبون المشتري":"الزبون البائع"):"بيانات الزبون","staff");
    field(customer,"اسم الزبون");field(customer+"Phone","رقم هاتف الزبون");field(customer+"Address","عنوان الزبون");
    photos("identity");
    if(exchange){
      section("vehicle","المركبة القديمة","vehicle");
      group.dataset.vehicle="old";
      field("oldCar","اسم المركبة القديمة");
      field("oldVin","رقم شاصي المركبة القديمة");
    }
    section("vehicle",exchange?"المركبة الجديدة":"بيانات المركبة","vehicle");
    if(exchange)group.dataset.vehicle="new";
    field("car",exchange?"اسم المركبة الجديدة":"اسم المركبة");
    field("vin",exchange?"رقم شاصي المركبة الجديدة":"رقم شاصي المركبة");
    photos("vin");
    section("payment","بيانات القبض بالدينار العراقي","cash");
    field("total",exchange?"المبلغ الكلي (فرق الاستبدال)":"المبلغ الكلي");
    field("formFees","الرسوم",true);
    // Follow the full sheet's receipt field, including manual exchange settlements.
    field(fields.has("cashReceived")?"cashReceived":"deposit","المبلغ الواصل",true);
    field("agencyChoice","الوكالة");
    if(SalesForms.needsSeller(v))field("formSellerId","موظف المبيعات");
    section("details","تفاصيل إضافية","clipboard");
    field("mileage","العداد",true);
    if(!external)field("warrantyYears","الضمان بالسنوات",true);
    field("model","الموديل",true);
    field("plate","اللوحة (اختياري)",true);
    if(!external)field("noWarranty","خارج الضمان",true);
    if(fields.has("phasePayment")){
      field("phasePayment","قسط المرحلة الأولى",true);field("phaseCount","عدد أقساط الأولى",true);
      field("payment","قسط المرحلة الثانية",true);field("phaseSecondCount","عدد أقساط الثانية",true);
    }else{
      field("payment","قيمة القسط",true);field("count","عدد الأقساط",true);
    }
    field("notes","الملاحظة");
    return visible;
  },
  editor(f,readOnly,adapter=null){
    const phone=this.isPhone(),width=phone?this.phoneWidth:this.width;
    const sales=!adapter&&Cloud.formsReady&&SalesForms.active===f;
    const captured=sales&&!readOnly,simple=phone&&captured&&SalesForms.simplePhone;
    const photoScope={id:f.id,get company(){return f.data.companyId;}};
    const gallery=sales&&!simple?FormPhotos.gallery(f,captured,photoScope,{phone}):null;
    const sheets=this.layout(f,{contract:!!adapter,phone,capture:captured,editing:!readOnly});
    // A balance or automatic company change can arrive while focus moves to
    // another input. Keep the same viewer, keyboard, selection and scroll.
    const reuse=adapter?.viewer?.phone===phone&&adapter.viewer.area.children.length===sheets.length?adapter.viewer:null;
    const pages=sheets.map((sheet,index)=>{
      const height=phone?Math.ceil(sheet.reduce((edge,s)=>Math.max(edge,s.y+s.h),0))+8:this.height;
      const page=reuse?.area.children[index]||document.createElement("article");
      page.className="sales-paper";page.ariaLabel="استمارة مبيعات";
      if(!simple){
        page.style.aspectRatio=width+" / "+height;
        const art=this.screen(sheet,readOnly,width,height);
        if(reuse)page.querySelector(".form-art").replaceWith(art);
        else page.append(art);
        page.classList.toggle("paper-editable",!readOnly);
      }
      if(!reuse&&!simple&&!readOnly&&index===0){
        const camera=document.createElement("button");camera.type="button";camera.className="form-portrait";
        Archive.labelButton(camera,"camera","إضافة صورة الزبون");camera.dataset.hasPhoto=String(!!f.data.customerPhoto);
        Object.assign(camera.style,{top:23/height*100+"%",width:46/width*100+"%",height:52/height*100+"%"});
        camera.onclick=()=>Services.openCamera(f.data,()=>{
          if(adapter){if(f.data===d){render();saveDraft();ContractPaper.refresh(true);}}
          else if(SalesForms.active===f){SalesForms.dirty();SalesForms.edit();}
        }).catch(error=>Feedback.error(error));page.append(camera);
      }
      for(const slot of sheet.filter(s=>s.kind==="capture"&&!simple)){
        const row=document.createElement("div");row.className="phone-photo-slot";
        Object.assign(row.style,{left:slot.x/width*100+"%",top:slot.y/height*100+"%",width:slot.w/width*100+"%",height:slot.h/height*100+"%"});
        row.append(FormPhotos.controls(f,slot.photo,()=>gallery.refresh()));page.append(row);
      }
      if(adapter&&!reuse&&index===0&&Cloud.formsReady&&f.data.formPhotos?.length){
        const button=FormPhotos.button("عرض المرفقات","attachment",()=>FormPhotos.contract(f.data));
        button.className="form-photo-open";button.style.top=25/height*100+"%";page.append(button);
      }
      const fields=simple?this.simpleFields(page,sheet,f,photoScope):sheet.filter(s=>s.kind==="field");
      const position=(wrap,s)=>Object.assign(wrap.style,{left:s.x/width*100+"%",top:s.y/height*100+"%",width:s.w/width*100+"%",height:s.h/height*100+"%"});
      const retained=new Map();
      if(reuse){
        const keys=new Set(fields.map(s=>s.key));
        for(const box of page.querySelectorAll(".paper-field")){
          const control=box.querySelector("[data-key]");
          if(keys.has(control.dataset.key))retained.set(control.dataset.key,box);
          else box.remove();
        }
        for(const tool of page.querySelectorAll(".form-portrait,.form-photo-open"))
          tool.style.top=(tool.classList.contains("form-portrait")?23:25)/height*100+"%";
      }
      let before=retained.values().next().value||null;
      for(const s of fields){
        const box=retained.get(s.key);
        if(box){
          position(box,s);
          box.style.setProperty("--paper-size",s.size/width*100+"cqw");
          if(s.key==="companyId"){
            const select=box.querySelector("select");
            if(select.options.length!==s.options.length||s.options.some(([id,label],i)=>
              select.options[i].value!==id||select.options[i].text!==label))
              select.replaceChildren(...s.options.map(([id,label])=>new Option(label,id)));
            select.value=s.value;
            select.disabled=select.options.length<2;
          }
          before=box.nextElementSibling;
          continue;
        }
        const input=s.options?SalesForms.select(s.label,s.options,s.value):document.createElement(s.type==="textarea"?"textarea":"input");
        input.setAttribute("aria-label",s.label);input.dataset.key=s.key;
        if(readOnly){const val=s.options?s.options.find(([k])=>k===s.value)?.[1]:s.value;const item=document.createElement("span");item.className="paper-sr";item.textContent=s.label+" "+(val??"");input.disabled=true;input.className="paper-sr";input.value=s.value;page.append(input,item);continue;}
        if(s.type==="checkbox"||s.type==="manual"){input.type="checkbox";input.checked=s.type==="manual"?s.value==="1":!!s.value;}
        else{if(["date","tel"].includes(s.type))input.type=s.type;if(["money","number"].includes(s.type))input.inputMode="numeric";input.value=s.value;}
        EntryLimits.apply(input,s.key,s.type);
        if(input.tagName==="INPUT"&&input.type!=="checkbox")this.prepareNumber(input,s);
        if(s.type==="plate")Plate.bind(input);
        if(s.key==="agencyChoice")AgencyChoice.paint(input,f.data);
        if(s.type==="vin"){
          input.dir="ltr";input.autocapitalize="characters";input.spellcheck=false;
          input.title="يُستنتج الموديل من الخانة العاشرة للشاصي الكامل. يمكنك تصحيحه يدوياً.";
        }
        if(s.key==="formSellerId"&&Cloud.enabled)SalesForms.sellerOptions(input,f);
        if(s.key==="branch"){
          if(adapter)input.disabled=true;
          else SalesForms.configureBranch(input,f);
        }
        if(s.key==="companyId"&&(input.options.length<2||!adapter&&(f.revising||f.first_release)))input.disabled=true;
        if(simple){
          if(s.type==="textarea")input.rows=2;
          if(s.key==="warrantyYears")input.disabled=!!f.data.noWarranty;
          s.mount.append(input);
        }else{
          const wrap=document.createElement(s.type==="date"?"div":"label");
          wrap.className="paper-field";wrap.style.setProperty("--paper-ink",s.ink);wrap.style.setProperty("--paper-size",s.size/width*100+"cqw");wrap.append(input);
          position(wrap,s);page.insertBefore(wrap,before);
        }
        const address=s.key==="buyerAddress"||s.key==="guarantorAddress";
        const copyAddress=()=>copyPartyAddress(s.key,f.data,input,key=>viewer.querySelector('[data-key="'+key+'"]'),!!adapter);
        if(adapter&&s.key==="number"){
          BranchNumbers.bind(input);
        }else if(adapter){
          input.onchange=()=>adapter.commit(s,input);
          if(address)input.oninput=()=>{
            if(input.value.trim()!=="=")return;
            if(copyAddress())input.onchange();
          };
        }
        else if(s.key==="branch")input.onchange=()=>{
          if(SalesForms.active!==f||!page.isConnected||input.disabled||!input.value||input.value===f.branch)return;
          f.branch=input.value;
          Cloud.applyBranchBrand(f.data,f.branch);
          // An employee who is the seller in both writing branches stays selected.
          // A different seller may not belong to the destination branch.
          if(f.data.formSellerId!==Cloud.account.userId||!Cloud.duties().includes("sales")){
            delete f.data.formSellerId;delete f.data.formSellerName;delete f.sellerDisplay;
          }
          SalesForms.dirty();
          Activity.transition("form-fields","جارٍ تحديث خانات الاستمارة",()=>{
            if(SalesForms.active===f&&page.isConnected)SalesForms.edit();
          }).catch(error=>SalesForms.status.textContent=error.message);
        };
        else input.oninput=()=>{
          if(address)copyAddress();
          if(simple&&s.key==="noWarranty")page.querySelector('[data-key="warrantyYears"]').disabled=input.checked;
          if(s.key==="formSellerId")f.data.formSellerName=f.sellerDisplay=input.value?input.selectedOptions[0].text:"";
          if(s.key==="companyId"){
            const choice=input.value;
            if(captured&&!["auto","pin"].includes(choice)&&
                !Cloud.writingBrands(f.branch).some(b=>b.id===choice)){
              input.value=printedCompany(f.data);
              SalesForms.status.textContent="الفرع المحدد غير متاح لهذه الشركة.";
              return;
            }
            f.data.plateCompanyMode=choice==="auto"?"auto":"manual";
            if(choice==="auto"||choice==="pin")input.value=printedCompany(f.data);
            f.data.printCompanyId=input.value===f.data.companyId?"":input.value;
          }
          if(s.key!=="companyId")SalesForms.set(f.data,s.key,s.type==="manual"?(input.checked?"1":"0"):s.type==="checkbox"?input.checked:FormPaper.inputValue(s,input));
          if(s.key==="firstDate"){
            input.value=syncInstallmentStart(f.data,input.value);
          }
          if(s.key==="formFees"||s.key==="agencyChoice")
            AgencyChoice.paint(page.querySelector('[data-key="agencyChoice"]'),f.data);
          if(s.type==="vin")VehicleYear.apply(f.data,s.key,page);
          if(!input.value&&s.key==="externalWaiverDate")input.value=External.waiverDate(f.data);
          if(s.key==="phaseEnabled"&&input.checked&&!f.data.phaseSecondCount)
            f.data.phaseSecondCount=String(Math.max(0,amount(f.data.count)-amount(f.data.phaseCount)-1));
          if(s.key.startsWith("cashPayments."))f.data.cashSplit=f.data.cashPayments.some(r=>amount(r?.amount)>0);
          if(s.key.startsWith("extras.")){const row=f.data.extras[s.key.split(".")[1]];row.enabled=amount(row.amount)>0;}
          if(s.type==="plate")FormPaper.updateRegion(page,f.data,s.key);
          if(["plate","model","vin","plateRegionOverride","companyId"].includes(s.key))
            FormPaper.routeSalesCompany(f,viewer,captured);
          SalesForms.dirty();
          if(["companyId","contractType","phaseEnabled","exchangeManual"].includes(s.key))
            Activity.transition("form-fields","جارٍ تحديث خانات الاستمارة",()=>{
              if(SalesForms.active===f&&page.isConnected)SalesForms.edit();
            }).catch(error=>SalesForms.status.textContent=error.message);
        };
        if(s.type==="car")Workspace.bindCar(input,adapter?undefined:()=>input.oninput());
        if(s.type==="date"){
          const control=EntryDates.paper(input,s.label,s.key);
          this.dateControls.set(control.wrap,control);
        }
      }return page;
    });
    const viewer=reuse||document.createElement("form-paper-viewer");
    if(reuse)return [viewer];
    viewer.simple=simple;viewer.setup(pages,f.data,phone,!(phone&&captured));
    if(gallery){
      if(phone)viewer.area.append(gallery);else{viewer.classList.add("has-photo-gallery");viewer.append(gallery);}
    }
    return [viewer];
  }
};

customElements.define("form-paper-viewer",class extends HTMLElement{
  setup(pages,data,phone,zoomControls=true){
    this.data=data;this.phone=phone;this.classList.toggle("phone-paper",phone);
    this.area=document.createElement("div");this.area.className="form-paper-area";
    if(zoomControls)this.addEventListener("wheel",event=>{
      if(!(event.ctrlKey||event.metaKey))return;
      event.preventDefault();event.stopPropagation();
      this.wheelFactor=(this.wheelFactor||1)*FormPaper.wheelFactor(event,this.area.clientHeight);
      this.wheelPoint={target:event.target,clientX:event.clientX,clientY:event.clientY};
      if(!this.zoomFrame)this.zoomFrame=requestAnimationFrame(()=>{
        this.zoomFrame=0;
        const factor=this.wheelFactor;this.wheelFactor=1;
        this.setZoom(this.scale*factor,this.wheelPoint);
      });
    },{passive:false});
    if(zoomControls){
      const toolbar=document.createElement("nav");toolbar.ariaLabel="عرض الاستمارة";
      const control=(label,caption,fn)=>{const b=document.createElement("button");b.type="button";b.title=b.ariaLabel=label;b.textContent=caption;b.onclick=fn;toolbar.append(b);return b;};
      this.minus=control("تصغير الاستمارة","−",()=>this.step(-1));
      this.fit=control("ملاءمة الورقة للشاشة","ملاءمة",()=>{this.zoomEffect?.cancel();FormPaper.scales.delete(this.data);this.resize();this.scrollHost.scrollTo(0,0);});
      this.fit.dir="rtl";
      this.plus=control("تكبير الاستمارة","+",()=>this.step(1));
      this.append(toolbar);
    }
    this.area.append(...pages);this.append(this.area);
    if(this.area.querySelector(".paper-editable"))FormPaper.bindEntryCaret(this.area);
  }
  connectedCallback(){
    const editable=this.area.querySelector(".paper-editable");
    // A phone in desktop mode and many Android tablets receive the A4 layout
    // too. Their software keyboard can resize either viewport.
    const mobileDevice=FormPaper.isIPad()||/Android|Tablet|Silk\//i.test(navigator.userAgent)||navigator.userAgentData?.platform==="Android";
    const tablet=!!editable&&!this.phone&&(mobileDevice||navigator.maxTouchPoints>0||matchMedia("(pointer: coarse)").matches);
    this.classList.toggle("touch-paper",tablet);
    if(!this.simple)this.observer=new ResizeObserver(()=>{
      if(tablet)this.updateKeyboard();
      else this.resize();
    });
    this.observer?.observe(this.area);
    if((tablet||this.phone)&&editable){
      this.restHeight=window.visualViewport?.height??innerHeight;
      this.restAreaHeight=this.clientHeight;
      this.salesFrame=(this.phone&&!this.fit||tablet&&this.classList.contains("form-writing"))?this.closest("#salesWorkspace"):null;
      this.updateKeyboard=()=>{
        cancelAnimationFrame(this.keyboardFrame);
        this.keyboardFrame=requestAnimationFrame(()=>{
          const viewport=window.visualViewport,field=document.activeElement;
          const editing=field?.matches("input,textarea,select")&&this.contains(field);
          // Keep the header, actions and scrolling paper in the same visible
          // frame when the browser pans to the caret. Only the scrollport shrinks.
          if(this.salesFrame){
            const frame=this.salesFrame.style;
            if(viewport?.scale===1){
              frame.setProperty("--form-view-top",viewport.offsetTop+"px");
              frame.setProperty("--form-view-height",viewport.height+"px");
            }else{
              frame.removeProperty("--form-view-top");frame.removeProperty("--form-view-height");
            }
          }
          if(tablet)return this.focusTabletField(mobileDevice);
          const covered=!this.salesFrame&&editing&&viewport&&viewport.scale===1?Math.max(0,document.documentElement.clientHeight-viewport.height):0;
          this.style.setProperty("--keyboard-cover",covered+"px");
          if(!editing||!viewport||viewport.scale!==1)return;
          const scroller=this.scrollHost,box=field.getBoundingClientRect(),bounds=scroller.getBoundingClientRect();
          const factor=bounds.width/scroller.offsetWidth||1;
          const top=Math.max(bounds.top,viewport.offsetTop)+6;
          const bottom=Math.min(bounds.bottom,viewport.offsetTop+viewport.height)-8;
          if(bottom>top&&box.bottom>bottom)scroller.scrollBy(0,(box.bottom-bottom)/factor);
          else if(bottom>top&&box.top<top)scroller.scrollBy(0,(box.top-top)/factor);
        });
      };
      for(const event of ["focusin","focusout"])this.addEventListener(event,this.updateKeyboard);
      for(const event of ["resize","scroll"])window.visualViewport?.addEventListener(event,this.updateKeyboard);
      this.updateKeyboard();
    }
    this.resize();
  }
  disconnectedCallback(){
    this.observer?.disconnect();
    cancelAnimationFrame(this.zoomFrame);this.zoomFrame=0;this.wheelFactor=1;
    this.zoomEffect?.cancel();
    if(!this.updateKeyboard)return;
    if(this.salesFrame){
      this.salesFrame.style.removeProperty("--form-view-top");this.salesFrame.style.removeProperty("--form-view-height");
    }
    cancelAnimationFrame(this.keyboardFrame);
    for(const event of ["focusin","focusout"])this.removeEventListener(event,this.updateKeyboard);
    for(const event of ["resize","scroll"])window.visualViewport?.removeEventListener(event,this.updateKeyboard);
  }
  focusTabletField(mobileDevice){
    const area=this.area,viewport=window.visualViewport;
    const field=document.activeElement;
    const typing=field?.matches("textarea:not([readonly]),input:not([type=checkbox]):not([readonly])")&&
      field.closest(".paper-field")&&this.area.contains(field);
    const landscape=window.matchMedia("(orientation: landscape)").matches;
    const height=viewport?.height??window.innerHeight;
    const state=this.tabletFocus;
    const lost=Math.max((state?.height??this.restHeight)-height,(state?.areaHeight??this.restAreaHeight)-this.clientHeight);
    // Focus can leave the field before the keyboard finishes closing.
    if(!typing&&landscape&&state?.keyboardOpen&&lost>50)return;
    if(!typing||!landscape){
      this.restHeight=height;
      this.restAreaHeight=this.clientHeight;
      if(state){
        this.tabletFocus=null;
        this.style.removeProperty("--keyboard-cover");
      }
      this.resize();
      if(state)area.scrollTo(state.left,state.top);
      return;
    }
    // With a desktop user agent, wait for the keyboard before changing scale
    // or scroll position. Touch-enabled laptops may have a physical keyboard.
    if(!mobileDevice&&!state&&lost<=100){
      this.resize();
      return;
    }
    const session=this.tabletFocus??={
      height:this.restHeight||height,areaHeight:this.restAreaHeight||this.clientHeight,
      left:area.scrollLeft,top:area.scrollTop,
      baseScale:this.scale||1,keyboardOpen:false,dismissed:false
    };
    if(field!==session.field)session.dismissed=false;
    if(lost>100){session.keyboardOpen=true;session.dismissed=false;}
    else if(lost<50&&session.keyboardOpen){
      session.keyboardOpen=false;session.dismissed=true;
    }
    session.field=field;
    if(session.dismissed){
      session.scale=undefined;
      this.style.removeProperty("--keyboard-cover");
      this.resize();area.scrollTo(session.left,session.top);
      return;
    }

    const factor=this.getBoundingClientRect().width/this.offsetWidth||1;
    const designFont=parseFloat(field.closest(".paper-field").style.getPropertyValue("--paper-size"))*FormPaper.width/100;
    session.scale=Math.min(3,Math.max(session.baseScale,1.2,20/((designFont||18)*factor)));
    this.resize();
    const bounds=area.getBoundingClientRect();
    const top=Math.max(bounds.top,viewport?.offsetTop??0);
    const bottom=Math.min(bounds.bottom,(viewport?.offsetTop??0)+height);
    this.style.setProperty("--keyboard-cover",Math.max(0,(bounds.bottom-bottom)/factor)+"px");
    if(bottom<=top)return;
    const rect=field.getBoundingClientRect(),left=Math.max(bounds.left,viewport?.offsetLeft??0);
    const right=Math.min(bounds.right,(viewport?.offsetLeft??0)+(viewport?.width??innerWidth));
    let dx=0,dy=0;
    if(rect.left<left+8||rect.right>right-8)dx=(rect.left+rect.right-left-right)/2;
    if(rect.top<top+12||rect.bottom>bottom-12)dy=(rect.top+rect.bottom-top-bottom)/2;
    if(dx||dy)area.scrollBy(dx/factor,dy/factor);
  }
  get scrollHost(){return (this.phone&&getComputedStyle(this.area).overflowY==="visible"&&this.closest(".workspace"))||this.area;}
  step(direction){
    const bounds=this.area.getBoundingClientRect(),viewport=window.visualViewport;
    const x=Math.min(bounds.right,(viewport?.offsetLeft||0)+(viewport?.width||innerWidth));
    const y=Math.min(bounds.bottom,(viewport?.offsetTop||0)+(viewport?.height||innerHeight));
    const clientX=(Math.max(bounds.left,viewport?.offsetLeft||0)+x)/2;
    const clientY=(Math.max(bounds.top,viewport?.offsetTop||0)+y)/2;
    const target=document.elementFromPoint(clientX,clientY)||this.area;
    this.setZoom(Math.round((this.scale+direction*.15)*100)/100,{target,clientX,clientY},true);
  }
  setZoom(value,pointer,animate=false){
    const next=Math.min(3,Math.max(.1,value));
    if(!Number.isFinite(next)||next===this.scale)return;
    this.zoomEffect?.cancel();
    const hit=pointer?.target.closest?.(".sales-paper");
    const page=pointer&&(hit&&this.area.contains(hit)?hit:this.area.querySelector(".sales-paper"));
    const before=page?.getBoundingClientRect();
    FormPaper.scales.set(this.data,next);this.resize();
    if(before?.width&&before.height){
      const after=page.getBoundingClientRect(),factor=this.area.getBoundingClientRect().width/this.area.offsetWidth;
      const dx=after.left+(pointer.clientX-before.left)*after.width/before.width-pointer.clientX;
      const dy=after.top+(pointer.clientY-before.top)*after.height/before.height-pointer.clientY;
      if(factor>0)this.scrollHost.scrollBy(dx/factor,dy/factor);
      if(animate&&after.width>0&&!matchMedia("(prefers-reduced-motion: reduce)").matches){
        const origin=(pointer.clientX-before.left)/before.width*100+"% "+(pointer.clientY-before.top)/before.height*100+"%";
        this.zoomEffect=page.animate([{transformOrigin:origin,transform:"scale("+before.width/after.width+")"},{transformOrigin:origin,transform:"scale(1)"}],{duration:145,easing:"ease-out"});
      }
    }
  }
  resize(){
    if(this.simple)return;
    const w=this.area.clientWidth;
    if(!w||!this.clientHeight)return;
    const width=this.phone?FormPaper.phoneWidth:FormPaper.width;
    const manual=this.tabletFocus?.scale??(this.fit?FormPaper.scales.get(this.data):undefined);
    if(this.classList.contains("form-writing")){
      // Measure against the whole viewer, not a row whose height changes when
      // the tools move. This avoids oscillating between the two arrangements.
      const projected=manual??Math.min((w-8)/width,(this.clientHeight-8)/FormPaper.height);
      const cornerSpace=228+8; // Photo controls and clearance on each side.
      this.classList.toggle("inline-tools",this.clientWidth-width*projected<2*cornerSpace);
    }
    const h=this.area.clientHeight;
    if(!h)return;
    const auto=this.phone?Math.min(1.25,(w-8)/width):Math.min((w-8)/width,(h-8)/FormPaper.height);
    if(auto<=0&&!manual)return;
    const scale=manual??auto;
    if(scale===this.scale&&auto===this.fitScale)return;
    this.scale=scale;this.fitScale=auto;
    if(this.phone)this.style.setProperty("--paper-input-min",16*scale/auto+"px");
    this.style.setProperty("--sheet-width",Math.max(1,Math.floor(width*this.scale))+"px");
    if(this.fit){
      const percent="\u2066"+Math.round(this.scale*100)+"٪\u2069";
      this.fit.textContent=this.classList.contains("form-writing")?percent:"ملاءمة · "+percent;
      this.minus.disabled=this.scale<=.1;this.plus.disabled=this.scale>=3;
    }
  }
});
FormPaper.scales=new WeakMap();


// The paper edits the current contract through its existing field handlers, including
// branch number reservations, company changes and schedule calculations.
const ContractPaper={
  nativeId(key){
    if(key==="companyId")return "companySelect";
    if(key==="cashPayAtTransfer"||key==="exchangePayAtTransfer")return "payAtTransfer";
    const parts=/^(extras|cashPayments)\.(\d)\.(amount|date)$/.exec(key);
    return parts?(parts[1]==="extras"?"extra":"cash")+"-"+parts[3]+"-"+parts[2]:key;
  },
  markRequired(){
    if(!this.host||this.host.hidden)return;
    for(const input of this.host.querySelectorAll("[data-key]")){
      const native=$(this.nativeId(input.dataset.key));
      if(!native)continue;
      const missing=native.classList.contains("missing-value");
      for(const target of input.closest(".paper-date")?.querySelectorAll("[data-date-part]")||[input]){
        target.classList.toggle("missing-value",missing);
        for(const attr of ["aria-invalid","aria-required"]){
          if(native.hasAttribute(attr))target.setAttribute(attr,"true");else target.removeAttribute(attr);
        }
      }
    }
  },
  refresh(force=false){
    const panel=$("fillPanel"),enabled=App.mode==="fill"&&!Services.home&&!d.standaloneBook&&!FillLayout.panel;
    panel.classList.toggle("has-contract-paper",enabled);
    const publicationKey=enabled?d.recordId+"/"+d.companyId:"";
    if(this.publicationKey!==publicationKey){
      this.publicationKey=publicationKey;SalesForms.editorPublication=null;
      if($("paperActions").matches(":popover-open"))$("paperActions").hidePopover();
    }
    $("paperActionDock").hidden=!enabled;
    if(!enabled){
      if(this.host)this.host.hidden=true;if(this.options)this.options.hidden=true;
      this.zoomActions?.remove();this.data=null;return;
    }
    if(!this.host){
      this.host=document.createElement("section");this.host.id="contractPaper";
      this.options=document.createElement("button");this.options.type="button";this.options.id="paperCamera";
      this.options.innerHTML=Archive.icon("camera");this.options.append("صورة الزبون");
      this.options.onclick=()=>Services.openCamera();
      $("documentActions").append(this.options);panel.prepend(this.host);
    }
    this.host.hidden=false;this.options.hidden=false;
    const layout=[d.templateId,d.contractType,d.numberBranch||cfg.fixed.branch,!!d.phaseEnabled,d.exchangeManual,d.noWarranty,d.externalSellerCompany,d.externalBuyerCompany].join("/");
    const key=[printedCompany(d),TransferLetter.applies(d),TransferLetter.paidInFull(d)].join("/");
    const sameLayout=!force&&this.data===d&&this.config===cfg&&this.layout===layout;
    if(sameLayout&&this.key===key){
      for(const group of this.host.querySelectorAll(".paper-date")){
        if(group.contains(document.activeElement))continue;
        const control=FormPaper.dateControls.get(group),field=group.querySelector("[data-key]");
        const value=FormPaper.dateValue(d,field.dataset.key);
        if(control.native.value!==value){control.native.value=value;control.update();}
      }
      return;
    }
    this.data=d;this.config=cfg;this.key=key;this.layout=layout;
    const data=d,form={data,branch:d.numberBranch||cfg.fixed.branch,sellerDisplay:d.formSellerName};
    const viewer=sameLayout?this.host.querySelector("form-paper-viewer"):null;
    const [paper]=FormPaper.editor(form,false,{
      viewer,commit:(field,input)=>this.commit(data,field,input).catch(e=>Feedback.error(e))
    });
    if(paper===viewer){this.markRequired();return;}
    this.host.replaceChildren(paper);
    this.zoomActions?.remove();
    this.zoomActions=this.host.querySelector("form-paper-viewer > nav");
    this.zoomActions.className="form-zoom-actions";
    $("paperActions").append(this.zoomActions);
    this.markRequired();
  },
  async commit(data,field,input){
    if(d!==data)return;
    const key=field.key,value=field.type==="manual"?(input.checked?"1":"0"):input.type==="checkbox"?input.checked:FormPaper.inputValue(field,input);
    if(key==="companyId"&&(value==="auto"||value==="pin")){
      d.plateCompanyMode=value==="auto"?"auto":"manual";
      await Plate.routeDocument(data);
      if(d===data){saveDraft();this.refresh(true);}
      return;
    }
    if(key==="contractType"||key==="companyId"){
      const native=$(key==="companyId"?"companySelect":"archiveContractType");native.value=value;
      await native.onchange({target:native});
      if(d===data)this.refresh(true);
      return;
    }
    if(key==="formSellerId")d.formSellerName=value?input.selectedOptions[0]?.text||"":"";
    const parts=/^(extras|cashPayments)\.(\d)\.(amount|date)$/.exec(key);
    const native=key==="exchangeTransferLetter"?$("cashTransferLetter"):$(this.nativeId(key));
    if(parts){
      const list=d[parts[1]],row=list[+parts[2]];
      row[parts[3]]=value;row.enabled=amount(row.amount)>0;
      if(parts[1]==="cashPayments")d.cashSplit=list.some(r=>amount(r?.amount)>0);
    }
    if(native&&native.matches("input,select,textarea")){
      if(native.type==="checkbox")native.checked=!!value;else native.value=value;
      if(key==="externalSellerCompany"||key==="externalBuyerCompany"){
        await native.onchange();if(d===data)this.refresh(true);return;
      }
      if(key==="car")resolveCar();
      else native.dispatchEvent(new Event("change",{bubbles:true}));
    }else{SalesForms.set(d,key,value);updateInputPreview();}
    if(field.type==="date")input.value=FormPaper.dateValue(d,key);
    if(field.type==="plate")FormPaper.updateRegion(this.host,d,key);
    if(key==="agencyChoice"||key==="formFees")
      AgencyChoice.paint(this.host.querySelector('[data-key="agencyChoice"]'),d);
    if(field.type==="vin"){
      const year=VehicleYear.apply(d,key,this.host),model=$(key==="oldVin"?"oldModel":"model");
      if(year!==null){if(model)model.value=year;updateInputPreview();}
    }
    if(["model","plate","plateRegionOverride","vin"].includes(key)){
      await Plate.routeDocument(data);
      if(d!==data)return;
    }
    for(const el of this.host.querySelectorAll("[data-key]")){
      const k=el.dataset.key;
      if(el===document.activeElement||el.type==="checkbox"||el.dataset.datePart||["contractType","companyId","branch","formSellerId","number"].includes(k))continue;
      const value=SalesForms.value(d,k)??(k.startsWith("bookValues.")?FieldStudio.fields()[k.slice(11)]?.value:"")??"";
      if(k==="plate"||k==="oldPlate"){Plate.setInput(el,value);continue;}
      const next=Object.hasOwn(el.dataset,"groupedNumber")?FormPaper.formattedNumber(value):String(value);
      if(next!==el.value)el.value=next;
    }
  }
};
