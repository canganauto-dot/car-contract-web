import { amount, calculate } from "../../supabase/functions/contract-access/money.js";
import { searchKey } from "./data.mjs";

// A dashboard page has already gone through the archive's branch, date and
// revision filters. Keep the IDs for drill-down, without returning customers,
// plates, VINs, form contents or instalment schedules to the dashboard.
export function salesFigures(rows,scope,more,brandNames) {
  const key=name=>searchKey(name).replace(/^شركه/,"");
  const names=new Set((Array.isArray(brandNames)?brandNames:[]).filter(x=>typeof x==="string").map(key).filter(Boolean));
  const groups=new Map();
  for(const {record,branch,data,signed,seller} of rows){
    const kind=data.contractType,external=kind==="external";
    const purchase=!!data.externalBuyerCompany||names.has(key(external?data.externalBuyer:data.buyer));
    const sale=!purchase&&(external?!!data.externalSellerCompany:["cash","exchange","installment"].includes(kind));
    const category=purchase?"purchase":sale?"sale":"other";
    const sellerId=sale?data.formSellerId:null;
    const id=JSON.stringify([branch,kind,category,sellerId,sale?seller:null]);
    if(!groups.has(id))groups.set(id,{branch,kind,category,sellerId,seller:sale?seller:null,items:[]});
    const total=amount(data.total);
    let paid=null,review=false;
    if(sale){
      // The dashboard counts only the initial receipt. For a legacy cash
      // sale without a receipt field use the same fallback as the contract.
      paid=kind==="cash"&&data.cashReceived==null ? calculate(data).deposit
        : amount(external||kind==="cash"?data.cashReceived:data.deposit);
      const buyer=external?data.externalBuyer:data.buyer;
      review=!(total>0&&Number.isFinite(paid)&&paid<=total) ||
        [data.number,buyer,data.vin].some(x=>!String(x??"").trim());
      if(!review&&data.plan&&(kind==="installment"||kind==="exchange"&&data.exchangeManual!=="1")){
        const plan=calculate({...data,...data.plan});
        review=!!(plan.errors.length||plan.installmentsExceedBalance);
      }
    }
    groups.get(id).items.push([record,total,paid,+signed,+review]);
  }
  const end=rows.at(-1);
  return {figures:[...groups.values()],scope,next:more&&end?
    {before:end.changed,cursor:end.record,cursorKind:end.type,scope}:null};
}
