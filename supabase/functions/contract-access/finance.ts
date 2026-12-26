import {calculate,amount,addMonths,activeContractData,receivedDate} from "./money.js";
export {activeContractData};
export {paymentConflict} from "./money.js";

export function projection(source:Record<string,any>){
 const d=activeContractData(source);
 const book=!!d.standaloneBook||d.standaloneBook===0;
 const external=!book&&d.contractType==="external";
 const party=(role:string,prefix:string)=>({
   role,name:d[prefix],phone:d[prefix+"Phone"],identity:d[prefix+"Id"],address:d[prefix+"Address"],
 });
 const parties=book
   ? [party("buyer",d.externalBuyer?"externalBuyer":"buyer"),party("seller","externalSeller"),party("guarantor","guarantor")]
   : external
     ? [party("buyer","externalBuyer"),party("seller","externalSeller")]
     : [party("buyer","buyer"),party("guarantor","guarantor")];
 const vehicle=(role:string,car:string,vin:string,color:string,plate:string)=>({role,car,vin,color,plate});
 const vehicles=[vehicle(d.contractType==="exchange"?"new":"subject",d.car,d.vin,d.color,d.plate)];
 if(d.contractType==="exchange")vehicles.push(vehicle("old",d.oldCar,d.oldVin,d.oldColor,d.oldPlate));
 if(book)return {parties:parties.filter(x=>x.name),vehicles};
 const f=calculate(d);if(f.errors.length)throw Error(f.errors.join(" · "));
 const cashRows="cashRows" in f?f.cashRows:[];
 const inst=d.contractType==="installment" || d.contractType==="exchange" && d.exchangeManual!=="1";
 // Only the warned print/export path may omit a non-positive final amount.
 // Recompute the discrepancy here. Never accept an excess amount from the client.
 const review=inst && "omitFinalAmount" in f && f.omitFinalAmount;
 if(review && d.omitFinalAmount!==true)throw Error("لا يبقى مبلغ موجب للقسط الأخير. أكّد تنبيه الأقساط قبل الإصدار.");
 const rows:Record<string,unknown>[]=[];
 const push=(kind:string,label:string,value:number,date:string)=>{if(value>0)rows.push({kind,label,amount:value,date:date||null})};
 const depositDate=receivedDate(d);
 push("initial","الواصل",f.deposit,depositDate);
 if(inst){
  for(const x of d.extras||[])push("additional",x.label||"دفعة",amount(x.amount),x.date);
  for(let i=0;i<f.count;i++)push(i===f.count-1?"final":"installment","قسط "+(i+1),i===f.count-1?f.last:i<f.earlyCount?f.earlyPayment:f.payment,addMonths(d.firstDate,i*f.interval));
 }else {
  for(const x of cashRows)push("balance","دفعة",x.value,x.date);
  if((external||d.contractType==="cash")&&d.cashDueDate)push("balance","الرصيد الأخير",f.remaining,d.cashDueDate);
 }
 return {parties:parties.filter(x=>x.name),vehicles,finance:{mode:inst?"installment":d.contractType==="exchange"?"exchange_manual":d.contractType,
  total:f.total,deposit:f.deposit,depositDate,count:f.count,payment:f.payment,interval:f.interval,earlyCount:f.earlyCount,earlyPayment:f.earlyPayment,
  ...(review?{installmentReview:{date:f.lastDate,excess:f.earlyCount*f.earlyPayment+f.secondCount*f.payment-f.remaining}}:{}),
  split:cashRows.length>0,rows}};
}
