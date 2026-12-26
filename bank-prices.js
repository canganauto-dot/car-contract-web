const BankPrices={
  key(p){return JSON.stringify([BankTerms.key(p.car),BankTerms.digits(p.year).trim()]);},
  // Missing catalog rows are suggestions, never zero-price quotes.
  complete(prices){
    const present=new Set(prices.map(p=>BankTerms.key(p.car)));
    const list=[...prices];
    for(const {value:car} of Workspace.carOptions("")){
      const key=BankTerms.key(car);
      if(!key||present.has(key))continue;
      present.add(key);
      list.push({car,year:"",price:"",suggested:true});
    }
    return list;
  },
  rows(items,includeBlank=false){
    const seen=new Map(),out=[];
    const filled=includeBlank?new Set(items.filter(p=>String(p.price??"").trim()).map(p=>this.key(p))):null;
    for(const [index,p] of items.entries()){
      const car=BankTerms.clean(p.car),year=BankTerms.digits(p.year).trim();
      const empty=!String(p.price??"").trim(),row=p.row??index+1;
      if(empty&&(!car&&!year||p.suggested&&(!includeBlank||filled.has(this.key(p)))))continue;
      const price=empty&&p.suggested?"":BankTerms.dinars(p.price);
      const problem=!BankTerms.key(car)||car.length>140?"راجع اسم المركبة":
        year&&!/^(?:19|20|21)\d{2}$/.test(year)?"أدخل الموديل بأربعة أرقام أو اتركه فارغاً":
        price!==""&&!(price>0)?"أدخل سعراً صحيحاً بالدينار":"";
      if(problem)throw Error("الصف "+row+" — "+problem+".");
      const key=this.key({car,year});
      if(seen.has(key))throw Error("تسعيرة "+car+" "+year+" مكررة في الصفين "+seen.get(key)+" و"+row+".");
      seen.set(key,row);
      out.push({car,year,price});
    }
    return out;
  },
  // Match the same car AND year as BankTerms.quote. A general price is a separate entry.
  merge(current,incoming){
    const byKey=new Map(current.map(p=>[this.key(p),p])),changes=[];
    for(const p of incoming){
      const key=this.key(p),prior=byKey.get(key);
      if(prior?.price===p.price)continue;
      const next={car:prior?.car||p.car,year:p.year,price:p.price};
      byKey.set(key,next);
      changes.push({...next,previous:prior?.price});
    }
    return {changes,prices:[...byKey.values()]};
  },
  review(bank,source,items,skipped,apply){
    const ui=BankNominations;
    const {changes,prices}=this.merge(this.rows(bank.prices),this.rows(items));
    if(!changes.length)throw Error("الأسعار مطابقة للتسعيرات الحالية.");
    const count=changes.filter(p=>!p.previous).length;
    const dlg=ui.dialog("مراجعة التسعيرات"),summary=ui.el("strong"),body=ui.el("div",null,"bank-change-list");
    dlg.classList.add("bank-review");
    summary.textContent=(bank.name.trim()||"مصرف جديد")+" · "+count+" جديدة · "+(changes.length-count)+" معدّلة";
    const table=ui.el("table"),header=table.createTHead().insertRow(),list=table.createTBody();
    for(const h of ["المركبة","الموديل","السعر السابق","السعر الجديد"])header.append(ui.el("th",h));
    for(const p of changes){
      const row=list.insertRow();
      for(const value of [p.car,p.year||"الكل",p.previous?money(p.previous):"—",money(p.price)])row.insertCell().textContent=value;
    }
    body.append(table);
    const footer=ui.el("footer");
    footer.append(ui.button("إلغاء",()=>dlg.close()),ui.button("تطبيق التغييرات",()=>{
      bank.prices=this.complete(prices);
      dlg.close();apply();
    },"agency-primary"));
    dlg.append(summary,ui.el("small","المصدر "+source+(skipped?" · تم تجاهل "+skipped+" بلا سعر":"")),body,
      ui.el("small","تبقى الأسعار الأخرى كما هي. اضغط «حفظ التغييرات» في شاشة المصرف لاعتماد القائمة."),footer);
  },
  editor(bank,banks,host,msg,save){
    const ui=BankNominations;
    bank.prices=this.complete(bank.prices);
    const title=ui.el("div",null,"bank-price-title"),counter=ui.el("small"),
      tools=ui.el("div",null,"bank-price-tools"),box=ui.el("div",null,"bank-price-box"),
      heading=ui.el("div",null,"bank-price"),rows=ui.el("div",null,"bank-prices"),
      filter=ui.input("","البحث في التسعيرات"),file=ui.el("input");
    title.append(ui.el("strong","تسعيرات المركبات"),counter);
    filter.type="search";filter.placeholder="بحث بالمركبة أو الموديل";
    file.type="file";file.accept=".xlsx";file.hidden=true;file.ariaLabel="ملف تسعيرات المركبات";
    const action=(label,icon,fn)=>{
      const button=ui.button("",fn);
      button.innerHTML=Archive.icon(icon);
      if(label)button.append(ui.el("span",label));
      return button;
    };
    const display=()=>{
      const q=BankTerms.key(BankTerms.digits(filter.value));
      let visible=0,priced=0;
      for(const line of rows.children){
        const p=line.price;
        if(BankTerms.dinars(p.price)>0)priced++;
        line.hidden=!!q&&!BankTerms.key(BankTerms.digits(p.car+" "+p.year)).includes(q);
        if(!line.hidden)visible++;
      }
      counter.textContent=priced+" مسعّرة من "+bank.prices.length+(q?" · النتائج "+visible:"");
    };
    const add=p=>{
      const line=ui.el("div",null,"bank-price");
      line.price=p;
      const car=ui.input(p.car,"المركبة",v=>p.car=v);
      car.setAttribute("list","bank-cars");car.placeholder="اسم المركبة";car.maxLength=140;
      const year=ui.input(p.year,"الموديل",v=>p.year=v,true);year.placeholder="الكل";year.maxLength=4;
      const n=BankTerms.dinars(p.price);
      const price=ui.input(n>0?money(n):p.price,"السعر بالدينار",v=>p.price=v,true);
      price.placeholder="—";
      price.onchange=()=>{
        const value=BankTerms.dinars(p.price);
        if(value>0){p.price=value;price.value=money(value);}
        display();
      };
      const remove=action("","trash",()=>{bank.prices.splice(bank.prices.indexOf(p),1);line.remove();display();});
      remove.ariaLabel="حذف التسعيرة";remove.title="حذف التسعيرة";
      line.append(car,ui.field("الموديل",year),ui.field("السعر",price),remove);rows.append(line);
      return car;
    };
    const paint=()=>{
      filter.value="";rows.replaceChildren();
      for(const p of bank.prices)add(p);
      display();
    };
    const applied=()=>{
      paint();title.scrollIntoView({block:"start"});
      msg.textContent="تم تطبيق الأسعار. احفظ التغييرات لاعتمادها.";
    };
    const download=action("تنزيل Excel","download",()=>{
      msg.textContent="";
      try{PriceWorkbook.save(bank.name,this.rows(bank.prices,true));}
      catch(e){msg.textContent=e.message;}
    });
    const upload=action("رفع Excel","upload",()=>{file.value="";file.click();});
    file.onchange=async()=>{
      const chosen=file.files?.[0];
      if(!chosen)return;
      const dialog=host.closest("dialog");
      host.inert=dialog.querySelector("nav").inert=save.disabled=true;
      msg.textContent="جارٍ قراءة ملف الأسعار…";
      try{
        const {prices,skipped}=await PriceWorkbook.read(chosen);
        if(!dialog.open||!file.isConnected)return;
        msg.textContent="";
        this.review(bank,chosen.name,prices,skipped,applied);
      }catch(e){msg.textContent=e.message;}
      finally{host.inert=dialog.querySelector("nav").inert=save.disabled=false;}
    };
    const append=ui.button("+ تسعيرة",()=>{
      const p={car:"",year:"",price:""};
      bank.prices.push(p);filter.value="";
      const input=add(p);display();input.focus();input.scrollIntoView({block:"nearest"});
    });
    tools.append(filter,download,upload,append,file);
    host.append(title);
    const sources=banks.filter(b=>b!==bank&&b.name.trim()&&b.prices.some(p=>BankTerms.dinars(p.price)>0));
    if(sources.length){
      const copy=ui.el("div",null,"bank-price-source"),source=ui.el("select");
      source.ariaLabel="مصرف مصدر الأسعار";
      for(const b of sources)source.add(new Option(b.name,b.id));
      if(bank.copiedFrom)source.value=bank.copiedFrom;
      copy.append(ui.el("span","نسخ من"),source,ui.button("نسخ الأسعار",()=>{
        msg.textContent="";
        const other=sources.find(b=>b.id===source.value);
        try{this.review(bank,other.name,this.rows(other.prices),0,applied);}
        catch(e){msg.textContent=e.message;}
      }));
      host.append(copy);
    }
    for(const label of ["المركبة","الموديل","السعر بالدينار"])heading.append(ui.el("strong",label));
    filter.oninput=display;
    box.append(heading,rows);
    host.append(tools,box,ui.el("small","اترك الموديل فارغاً لكل السنوات. المركبات دون سعر لا تظهر في قائمة الترشيح."));
    paint();
  }
};
