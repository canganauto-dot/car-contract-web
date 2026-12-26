// Apply limits to new edits only. Archived values may be longer and must round-trip untouched.
const EntryLimits = {
  digits:{total:12,deposit:12,payment:12,phasePayment:12,formFees:12,cashReceived:12,
    count:4,phaseCount:4,phaseSecondCount:4,intervalMonths:3,mileage:10,oldMileage:10,
    model:4,oldModel:4,warrantyYears:3},
  sizes:{number:50,buyer:120,guarantor:120,externalBuyer:120,externalSeller:120,
    car:140,oldCar:140,vin:40,oldVin:40,plate:40,oldPlate:40,color:60,oldColor:60,
    cashTransferNote:160,formInstallmentNote:330,notes:330,bookBody:6000},
  apply(input,key="",type=input.type){
    if(!["text","tel","textarea","number","search","password","email"].includes(input.type))return;
    const digits=Object.hasOwn(this.digits,key)?this.digits[key]:type==="money"?12:0;
    // The editable amount accepts Arabic digits and thousands separators.
    if(digits)input.dataset.maxDigits=digits;
    else delete input.dataset.maxDigits;
    const size=digits?digits*2:Object.hasOwn(this.sizes,key)?this.sizes[key]:
      input.type==="tel"||/Phone\d*$/.test(key)?32:
      /Address$/.test(key)?300:input.type==="textarea"||key.startsWith("bookValues.")?2000:256;
    input.maxLength=size;
  },
  message(input){
    const digits=input.dataset.maxDigits;
    const message=digits?"الحد الأقصى لهذه الخانة "+digits+(digits>10?" رقماً.":" أرقام."):"الحد الأقصى لهذه الخانة "+input.maxLength+" حرفاً.";
    const previous=input.validity.customError?input.validationMessage:"";
    input.setCustomValidity(message);
    input.reportValidity();
    input.setCustomValidity(previous);
  },
  tooManyDigits(input,text){
    return input.dataset.maxDigits && normalizeDigits(text).replace(/\D/g,"").length>Number(input.dataset.maxDigits);
  },
  install(){
    const last=new WeakMap();
    document.addEventListener("focusin",({target:input})=>{
      if(input.readOnly||!(input instanceof HTMLInputElement||input instanceof HTMLTextAreaElement))return;
      if(input.maxLength===-1){
        if(input.type==="search")input.maxLength=160;
        else if(input.type==="textarea")input.maxLength=6000;
        else if(input.type==="text"||input.type==="tel")input.maxLength=2000;
      }
      if(input.dataset.maxDigits)last.set(input,input.value);
    });
    // Native maxlength silently keeps the prefix of a paste, which can change a VIN or an amount.
    const guard=event=>{
      const input=event.target;
      if(input.readOnly||!(input.maxLength>0)||input.form?.matches(".staff-login,.staff-request"))return;
      if(event.type==="paste"&&input.onpaste)return; // Spreadsheet cells validate the entire grid.
      const value=event.data??(event.clipboardData||event.dataTransfer)?.getData("text/plain");
      if(!value)return;
      const start=input.selectionStart??0,end=input.selectionEnd??input.value.length;
      if(value.length+input.value.length-(end-start)>input.maxLength ||
         input.dataset.maxDigits && this.tooManyDigits(input,input.value.slice(0,start)+value+input.value.slice(end))){
        event.preventDefault();
        this.message(input);
      }
    };
    for(const type of ["beforeinput","paste","drop"])document.addEventListener(type,guard,true);
    // Mobile keyboards and autofill may dispatch non-cancellable edits.
    document.addEventListener("input",event=>{
      const input=event.target;
      if(!input.dataset?.maxDigits)return;
      const previous=last.get(input);
      const overflow=input.value.length>input.maxLength||this.tooManyDigits(input,input.value);
      if(overflow && previous!=null && !(input.value.length<previous.length && this.tooManyDigits(input,previous))){
        input.value=previous;
        event.stopImmediatePropagation();
        this.message(input);
      }else last.set(input,input.value);
    },true);
  }
};
