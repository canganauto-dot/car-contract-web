// Keep the form's native ISO values for schedules, JSON and archive comparisons.
const EntryDates = {
  paper(native, label, key) {
    const wrap = document.createElement("span");
    wrap.className = "paper-date";
    wrap.dir = "ltr";
    wrap.setAttribute("role", "group");
    wrap.setAttribute("aria-label", label);
    native.tabIndex = -1;
    native.setAttribute("aria-hidden", "true");
    const names = ["اليوم", "الشهر", "السنة"];
    const fields = ["dd", "mm", "yyyy"].map((hint, index) => {
      const part = document.createElement("span"), input = document.createElement("input");
      part.className = "paper-date-part";
      part.append(input);
      input.type = "text";
      input.inputMode = "numeric";
      input.autocomplete = "off";
      input.placeholder = hint;
      input.dataset.datePart = hint;
      input.setAttribute("aria-label", label + " · " + names[index]);
      input.onfocus = () => input.select();
      if (index === 0) input.dataset.key = key;
      if (index < 2) {
        const steps = document.createElement("span");
        steps.className = "paper-date-steps";
        for (const direction of [1, -1]) {
          const step = document.createElement("button");
          step.type = "button";
          step.tabIndex = -1;
          step.setAttribute("aria-label", label + " · " + (direction > 0 ? "زيادة " : "إنقاص ") + names[index]);
          step.dataset.step = direction;
          step.onpointerdown = event => event.preventDefault();
          step.onclick = () => shift(index,direction);
          steps.append(step);
        }
        part.append(steps);
      }
      wrap.append(part);
      return input;
    });
    native.replaceWith(wrap);
    wrap.append(native);
    delete native.dataset.key;
    const update = () => {
      const values = dateLabel(native.value).split("/");
      fields.forEach((input,i) => {input.value=values[i]||"";input.removeAttribute("aria-invalid");});
    };
    const iso = () => {
      const [day, month, rawYear] = fields.map(input => input.value);
      if (!day && !month && !rawYear) return "";
      if (!day || !month || !/^\d{2}(?:\d{2})?$/.test(rawYear)) return null;
      const year = rawYear.length===2 ? "20"+rawYear : rawYear;
      const value = [year,month.padStart(2,"0"),day.padStart(2,"0")].join("-");
      return calendarDateParts(value) ? value : null;
    };
    const write = value => {
      if (native.value !== value) {
        native.value = value;
        native.dispatchEvent(new Event("input",{bubbles:true}));
        native.dispatchEvent(new Event("change",{bubbles:true}));
      }
      update();
    };
    const shift = (index, direction) => {
      const base = iso() || native.value || today();
      if (index===1) {
        const next=addMonths(base,direction);
        if(next)write(next);
      } else {
        const day=new Date(base+"T12:00:00Z");
        day.setUTCDate(day.getUTCDate()+direction);
        const next=day.toISOString().split("T")[0];
        if(calendarDateParts(next))write(next);
      }
    };
    fields.forEach((input,index) => {
      const focusNext=()=>fields[index+1]?.focus();
      input.oninput=event=>{
        if(event.isComposing)return;
        const raw=normalizeDigits(input.value).trim();
        const split=/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})$/.exec(raw);
        const compact=/^(\d{2})(\d{2})(\d{2}|\d{4})$/.exec(raw);
        if(split||compact){
          (split||compact).slice(1).forEach((value,i)=>{fields[i].value=value;});
          fields[2].focus();
          return;
        }
        input.value=raw.replace(/\D/g,"").slice(0,index===2?4:2);
        if(index<2&&input.value&&!event.inputType?.startsWith("delete")&&
          (input.value.length===2||raw.endsWith("/")))focusNext();
      };
      input.onkeydown=event=>{
        if(event.key==="Enter"){event.preventDefault();input.blur();}
        else if(event.key==="/"&&index<2&&input.value){event.preventDefault();focusNext();}
        else if(index<2&&["ArrowUp","ArrowDown"].includes(event.key)){
          event.preventDefault();shift(index,event.key==="ArrowUp"?1:-1);
        }
      };
    });
    wrap.addEventListener("focusout",event=>{
      if(wrap.contains(event.relatedTarget))return;
      const value=iso();
      if(value===null){
        update();
        Feedback.notice("تاريخ غير صالح. أدخل اليوم والشهر والسنة.");
      }else write(value);
    });
    update();
    return {wrap,native,update};
  },
  sync(root = document) {
    const scope=root===document ? "#toolbar .entry-date, .document-meta .entry-date, #fillPanel .entry-date" : ".entry-date";
    for(const wrap of root.querySelectorAll(scope)) {
      const original=wrap.lastElementChild;
      if(!original || original.type==="date") continue;
      this.bindings?.get(original)?.controller.abort();
      const before=this.bindings?.get(original);
      if(before?.tabIndex==null)original.removeAttribute("tabindex");else original.setAttribute("tabindex",before.tabIndex);
      original.removeAttribute("aria-hidden");
      wrap.replaceWith(original);
      this.bindings?.delete(original);
    }
    const selector=root===document ? '#toolbar input[type=date], .document-meta input[type=date], #fillPanel input[type=date]' : 'input[type=date]';
    for (const native of root.querySelectorAll(selector)) {
      if(native.closest(".paper-date"))continue;
      if (!native.parentElement.classList.contains("entry-date")) this.attach(native);
      const text=native.parentElement.querySelector(".date-text");
      if (document.activeElement!==text) text.value=dateLabel(native.value);
      text.classList.toggle("missing-value",native.classList.contains("missing-value"));
      if(native.hasAttribute("aria-required")) text.setAttribute("aria-required","true");
      else text.removeAttribute("aria-required");
    }
  },
  attach(native) {
    const wrap=document.createElement("span"), text=document.createElement("input");
    wrap.className="entry-date";
    const label=native.getAttribute("aria-label") || native.closest("label")?.textContent.trim() || "التاريخ";
    text.className="date-text";
    text.type="text"; text.inputMode="numeric"; text.placeholder="dd/mm/yyyy"; text.dir="ltr";
    text.setAttribute("aria-label",label+" (dd/mm/yyyy)");
    native.before(wrap);
    wrap.append(text,native);
    const controller=new AbortController();
    (this.bindings ||= new WeakMap()).set(native,{controller,tabIndex:native.getAttribute("tabindex")});
    native.tabIndex=-1;
    native.setAttribute("aria-hidden","true");
    const commit=()=>{
      const value=normalizeDigits(text.value.trim());
      const parts=/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(value);
      let iso="";
      if(value){
        if(!parts) return false;
        const year=parts[3].length===2 ? "20"+parts[3] : parts[3];
        iso=year+"-"+parts[2].padStart(2,"0")+"-"+parts[1].padStart(2,"0");
        const day=new Date(iso+"T12:00:00Z");
        if(!Number.isFinite(day.getTime())||day.toISOString().slice(0,10)!==iso||+year===0)return false;
      }
      if(native.value!==iso){
        native.value=iso; native.dispatchEvent(new Event("input",{bubbles:true}));native.dispatchEvent(new Event("change",{bubbles:true}));
      }
      return true;
    };
    text.oninput=event=>{
      text.removeAttribute("aria-invalid");
      if(event.isComposing) return;
      const caret=text.selectionStart;
      let value=normalizeDigits(text.value);
      if(caret===value.length && !event.inputType?.startsWith("delete")){
        // A typed slash can follow a separator that was inserted automatically.
        if(event.data==="/" && value.endsWith("//")) value=value.slice(0,-1);
        const parts=value.split("/");
        while(parts.length<3 && /^\d{2,}$/.test(parts.at(-1))){
          const digits=parts.pop();
          parts.push(digits.slice(0,2),digits.slice(2));
        }
        value=parts.join("/");
      }
      if(value!==text.value){
        const atEnd=caret===text.value.length;
        text.value=value;
        const next=atEnd ? value.length : caret;
        text.setSelectionRange(next,next);
      }

    };
    text.onblur=()=>{
      if(!commit()){text.setAttribute("aria-invalid","true");Feedback.notice("تاريخ غير صالح. أدخل اليوم/الشهر/السنة.");}
      text.value=dateLabel(native.value);
    };
    text.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();text.blur()}};
    native.addEventListener("input",()=>text.value=dateLabel(native.value),{signal:controller.signal});
    text.value=dateLabel(native.value);
  }
};
