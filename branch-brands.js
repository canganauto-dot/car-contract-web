// Document ownership and number reservations stay in their original workspace.
// Only the company printed on a new document is restricted by this list.
const BranchBrands = {
  cars:"bakheet_auto",
  // The two Loulouat companies share a mark. Only map the reviewed stock
  // originals, never a staff upload or an explicitly removed image.
  logo(src){
    if(src==="assets/media/0e5c21b7cbef4b7ae7c7f01bc890950177230235f0f4305e9e69d3569c7afb86.png")
      return "assets/media/fb3e070d2a1d39bf473ab6e53879f8b3fcbbc5b8cfd625d673fc3b913fefc847.png";
    if(src==="assets/media/3ac0eebedf9f595e50176c1195b945e16c9d9ec1cd99d665c3574e6d4388b516.jpg")
      return "assets/media/8f625eb9642cf78fb699185c2b2e15bdc94b132a7fc3098c1ef1a77a56618043.png";
    return src;
  },
  eligible(id,branch){
    return id!==this.cars || ["أربيل","السليمانية","دهوك","كركوك","الموصل"].includes(branch);
  },
  canRoute(choices){
    return choices.length===2;
  },
  canUseBook(branch,id){
    return String(id)!=="184101"||["الدورة","البياع","الجادرية"].includes(branch);
  },
  choice(brand,choices){
    if([this.cars,"bakheet"].includes(brand.id) &&
       choices.some(c=>c.id===(brand.id===this.cars?"bakheet":this.cars)))
      return brand.id===this.cars?"لؤلؤة البخيت احمد شهاب":"لؤلؤة البخيت عبدالله مظهر";
    return brand.name;
  },
  // Upgrade only the literal court in the published clause. Leave all other
  // wording, formatting and sheet relationships intact. Never run on old issues.
  prepareCourts(design){
    if(!design)return;
    for(const layout of [design,...Object.values(design.documentLayouts||{})]){
      if(!layout)continue;
      const pages=[...Object.values(layout.pages||{}),layout.cashTemplate,layout.exchangeTemplate,
        ...Object.values(layout.externalPages||{}),...Object.values(layout.detachedSheetHeads||{})];
      for(const page of pages)for(const n of Array.isArray(page?.nodes)?page.nodes:[]){
        if(typeof n?.html==="string" && n.html.includes("الكرادة"))
          n.html=n.html.replace(/(وتختص\s+)مح(?:كمة|اكم)\s+بغداد\s*[-–—/]\s*الكرادة/gu,"$1{{competentCourt}}");
      }
    }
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
    if(!this.canUseBook(branch,data?.standaloneBook))return false;
    const id=data?.printCompanyId||base;
    if(!this.allows(rules,id,branch))return false;
    if(!this.scoped(rules))return true;
    const selected=Object.keys(rules).filter(k=>k.startsWith("brand:")&&rules[k]===true);
    if(data?.bookNoCompany&&selected.length===1)return false;
    return !this.requiresBakheet(data)||rules["brand:bakheet"]===true;
  }
};
if(typeof module!=="undefined"&&module.exports)module.exports=BranchBrands;
