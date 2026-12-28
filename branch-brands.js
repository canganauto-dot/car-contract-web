// Document ownership and number reservations stay in their original workspace.
// Only the company printed on a new document is restricted by this list.
const BranchBrands = {
  cars:"bakheet_auto",
  eligible(id,branch){
    return id!==this.cars || ["أربيل","السليمانية","دهوك"].includes(branch);
  },
  scoped(rules){
    return !!rules && Object.keys(rules).some(k=>k.startsWith("brand:"));
  },
  allows(rules,id,branch){
    if(!id||!this.eligible(id,branch))return false;
    return this.scoped(rules)?rules["brand:"+id]===true:id!==this.cars;
  },
  requiresBakheet(data){
    return ["184101","184102","810006","184107"].includes(String(data?.standaloneBook));
  },
  accepts(rules,branch,base,data){
    const id=data?.printCompanyId||base;
    if(!this.allows(rules,id,branch))return false;
    if(!this.scoped(rules))return true;
    const selected=Object.keys(rules).filter(k=>k.startsWith("brand:")&&rules[k]===true);
    if(data?.bookNoCompany&&selected.length===1)return false;
    return !this.requiresBakheet(data)||rules["brand:bakheet"]===true;
  }
};
if(typeof module!=="undefined"&&module.exports)module.exports=BranchBrands;
