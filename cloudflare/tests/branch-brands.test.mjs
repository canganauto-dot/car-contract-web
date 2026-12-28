import test from "node:test";
import assert from "node:assert/strict";
import BranchBrands from "../../branch-brands.js";
import {canIssue, canWriteBrand} from "../worker/access.mjs";

const cars = BranchBrands.cars;
const choices = [{id:"bakheet",name:"لؤلؤة البخيت"},{id:"imad",name:"عماد الأرض"},{id:cars,name:"لؤلؤة البخيت لتجارة السيارات"}];
const rules = Object.fromEntries(choices.map(c=>["brand:"+c.id,true]));

test("company aliases only disambiguate the picker and do not change the printed profile",()=>{
  assert.deepEqual(choices.map(c=>BranchBrands.choice(c,choices)),
    ["لؤلؤة البخيت عبدالله مظهر","عماد الأرض","لؤلؤة البخيت احمد شهاب"]);
  assert.equal(BranchBrands.choice(choices[2],[choices[2]]),"لؤلؤة البخيت لتجارة السيارات");
  assert.equal(BranchBrands.choice(choices[0],choices.slice(0,2)),"لؤلؤة البخيت");
  assert.equal(BranchBrands.canRoute(choices),false);
  assert.equal(BranchBrands.canRoute(choices.slice(0,2)),true);
  assert.equal(BranchBrands.canRoute([choices[2]]),false);
  for(const name of ["الموصل","كركوك"]){
    assert.ok(choices.every(c=>BranchBrands.allows(rules,c.id,name)));
    assert.equal(BranchBrands.allows({},cars,name),false);
  }
  assert.equal(BranchBrands.allows(rules,cars,"الدورة"),false);
});

test("account opening is limited to Baghdad, even for administrators and personal lists",async ()=>{
  for(const name of ["الدورة","البياع","الجادرية","أربيل","السليمانية","دهوك","كركوك","الموصل","كربلاء","النجف"]){
    const baghdad=["الدورة","البياع","الجادرية"].includes(name);
    for(const admin of [true,false]){
      const scope={name,admin,writing:true,contracts:true,brand:"bakheet",defaults:{},overrides:{},allowed:["book:184101","book:184102"]};
      for(const standaloneBook of [184101,"184101"]){
        assert.equal(await canIssue(null,scope,{standaloneBook}),baghdad);
        assert.equal(canWriteBrand(scope,{standaloneBook}),baghdad);
      }
      assert.equal(await canIssue(null,scope,{standaloneBook:184102}),true);
    }
  }
});

test("published court clause migrates once without changing other wording or archived settings",()=>{
  const page={nodes:[{html:"الاختصاص، وتختص محكمة بغداد/الكرادة بالنظر في النزاعات."},{html:"بغداد - الكرادة"}]};
  const archive={pages:[page],documentLayouts:{"contract:cash":{cashTemplate:page},"contract:exchange":{exchangeTemplate:page}}};
  const current=JSON.parse(JSON.stringify(archive));
  BranchBrands.prepareCourts(current);
  BranchBrands.prepareCourts(current);
  for(const p of [current.pages[0],current.documentLayouts["contract:cash"].cashTemplate,current.documentLayouts["contract:exchange"].exchangeTemplate]){
    assert.equal(p.nodes[0].html,"الاختصاص، وتختص {{competentCourt}} بالنظر في النزاعات.");
    assert.equal(p.nodes[1].html,"بغداد - الكرادة");
  }
  assert.match(archive.pages[0].nodes[0].html,/محكمة بغداد/);
});
