// Data only. The browser reads the first local worksheet, never links, macros or formulas.
const PriceWorkbook={
  save(name,prices){
    const filename=BankTerms.clean(name).replace(/[\\/:*?"<>|]/g,"-")||"المصرف";
    ExcelExport.write([["المركبة","الموديل","السعر بالدينار"],...prices.map(p=>[p.car,p.year?Number(p.year):"",p.price||""])],
      "أسعار "+filename+".xlsx",{title:"تسعيرات المركبات",widths:[46,18,26],moneyColumn:2});
  },
  async open(file){
    if(!/\.xlsx$/i.test(file.name))throw Error("اختر ملف Excel بصيغة ‎.xlsx‎.");
    if(file.size>5*1024*1024)throw Error("حجم الملف يتجاوز ٥ ميغابايت. استخدم ملف التسعيرات فقط.");
    const bytes=new Uint8Array(await file.arrayBuffer()),data=new DataView(bytes.buffer);
    const u16=i=>data.getUint16(i,true),u32=i=>data.getUint32(i,true),utf8=new TextDecoder("utf-8",{fatal:true});
    const invalid=()=>{throw Error("تعذّرت قراءة ملف Excel. تأكد من سلامته وأنه غير محمي بكلمة مرور.");};
    let end=bytes.length-22;
    while(end>=0&&end>=bytes.length-65557&&(u32(end)!==0x06054b50||end+22+u16(end+20)!==bytes.length))end--;
    if(end<0||end<bytes.length-65557||u16(end+10)>1024)invalid();
    const files=new Map();
    let pos=u32(end+16);
    for(let i=0;i<u16(end+10);i++){
      if(pos+46>end||u32(pos)!==0x02014b50)invalid();
      const name=utf8.decode(bytes.subarray(pos+46,pos+46+u16(pos+28)));
      if(files.has(name))invalid();
      files.set(name,pos);
      pos+=46+u16(pos+28)+u16(pos+30)+u16(pos+32);
    }
    let remaining=10*1024*1024;
    return async path=>{
      const i=files.get(path);
      if(i===undefined)return null;
      const method=u16(i+10),size=u32(i+24),start=u32(i+42);
      if((u16(i+8)&1)||start+30>end||u32(start)!==0x04034b50||![0,8].includes(method))invalid();
      if(size>remaining)throw Error("جدول التسعيرات كبير جداً. احفظ البيانات المطلوبة في ملف منفصل.");
      remaining-=size;
      const from=start+30+u16(start+26)+u16(start+28),to=from+u32(i+20);
      if(to>end)invalid();
      let buffer=bytes.subarray(from,to);
      if(method===8){
        const stream=new Blob([buffer]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        const reader=stream.getReader();
        buffer=new Uint8Array(size);
        let at=0;
        for(;;){
          const {value,done}=await reader.read();
          if(done)break;
          if(at+value.length>size){await reader.cancel();invalid();}
          buffer.set(value,at);at+=value.length;
        }
        if(at!==size)invalid();
      }
      if(buffer.length!==size||ExcelExport.checksum(buffer)!==u32(i+16))invalid();
      const xml=utf8.decode(buffer);
      if(/<!DOCTYPE|<!ENTITY/i.test(xml))invalid();
      const doc=new DOMParser().parseFromString(xml,"application/xml");
      if(doc.querySelector("parsererror"))invalid();
      return doc;
    };
  },
  async read(file){
    let sheet,strings;
    const tags=(node,tag)=>node?.getElementsByTagNameNS("*",tag)||[];
    const text=node=>Array.from(tags(node,"t"),part=>part.textContent).join("");
    try{
      const read=await this.open(file);
      const workbook=await read("xl/workbook.xml"),rels=await read("xl/_rels/workbook.xml.rels");
      const first=tags(workbook,"sheet")[0];
      const id=first?.getAttribute("r:id")||Array.from(first?.attributes||[]).find(a=>a.localName==="id")?.value;
      const links=Array.from(tags(rels,"Relationship")).filter(r=>!r.hasAttribute("TargetMode")||r.getAttribute("TargetMode")==="Internal");
      const local=rel=>rel?.getAttribute("Target")?.replace(/^\/?(xl\/)?/,"xl/");
      const path=local(links.find(r=>r.getAttribute("Id")===id&&r.getAttribute("Type")?.endsWith("/worksheet")));
      if(path&&/^xl\/worksheets\/[^/]+\.xml$/.test(path))sheet=await read(path);
      const shared=local(links.find(r=>r.getAttribute("Type")?.endsWith("/sharedStrings")))||"xl/sharedStrings.xml";
      strings=Array.from(tags(await read(shared),"si"),text);
    }catch(error){
      if(error.message&&/[\u0600-\u06ff]/.test(error.message))throw error;
      throw Error("تعذّر فتح ملف Excel. جرّب حفظه مجدداً بصيغة ‎.xlsx‎ من دون حماية.");
    }
    if(!sheet)throw Error("تعذّر العثور على ورقة الأسعار في ملف Excel.");
    const rows=tags(sheet,"row");
    if(rows.length>5000||tags(sheet,"c").length>45000)throw Error("الملف كبير. انقل جدول الأسعار فقط إلى ملف مستقل.");
    const headers=new Map();
    for(const [key,names] of Object.entries({
      car:["المركبة","السيارة","اسم المركبة","نوع المركبة","اسم السيارة","نوع السيارة","car","vehicle","vehicle name"],
      year:["الموديل","موديل","سنة الموديل","السنة","سنة الصنع","model","year","model year"],
      price:["السعر بالدينار","السعر","سعر","السعر د.ع","السعر (د.ع)","سعر المصرف","سعر السيارة","سعر المركبة","price","price (IQD)","IQD"]
    }))for(const name of names)headers.set(BankTerms.key(name),key);
    const prices=[];
    let columns,skipped=0;
    for(let i=0;i<rows.length;i++){
      const row=rows[i],number=row.getAttribute("r")||i+1,cells=new Map();
      for(const cell of tags(row,"c")){
        const col=cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
        if(!col||cells.has(col))throw Error("ترتيب الخلايا غير صالح في الصف "+number+".");
        if(columns&&!columns.has(col))continue;
        const type=cell.getAttribute("t")||"n";
        const raw=tags(cell,"v")[0]?.textContent?.trim()||"";
        let value=type==="inlineStr"?text(cell):raw;
        if(type==="s"&&raw)value=/^\d+$/.test(raw)?strings[Number(raw)]:undefined;
        if(tags(cell,"f").length||type==="e"||value==null||!["s","inlineStr","str","n"].includes(type)){
          if(!columns)continue;
          throw Error("الصف "+number+" يحتوي على معادلة أو قيمة غير صالحة. الصق القيم فقط.");
        }
        if(type==="n"&&value&&/^[\d.]+(?:e[+-]?\d+)?$/i.test(value)){
          const n=Number(value);
          if(!Number.isSafeInteger(n))throw Error("راجع الرقم في الصف "+number+".");
          value=String(n);
        }
        cells.set(col,value.trim());
      }
      if(!columns){
        const found=new Map();
        for(const [col,value] of cells){
          const key=headers.get(BankTerms.key(value));
          if(key)found.set(col,key);
        }
        const keys=new Set(found.values());
        if(keys.has("car")&&keys.has("price")){
          if(found.size!==keys.size)throw Error("عناوين الأعمدة مكرّرة في ملف الأسعار.");
          columns=found;
        }else if(i>=9)break;
        continue;
      }
      const entry=Object.fromEntries(Array.from(columns,([col,key])=>[key,cells.get(col)||""]));
      if(!entry.price){if(entry.car||entry.year)skipped++;continue;}
      prices.push({...entry,row:number});
    }
    if(!columns)throw Error("لم أجد عمودَي المركبة والسعر. استخدم ملف التسعيرات المنزّل من هذه الشاشة.");
    if(!prices.length)throw Error("ملف Excel لا يحتوي على أسعار. أدخل الأسعار بالدينار في الورقة الأولى.");
    return {prices,skipped};
  }
};
