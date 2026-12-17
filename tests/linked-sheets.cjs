const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const context={clone:structuredClone};vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname,"../contract-templates.js"),"utf8")+";this.templates=ContractTemplates",context);
const T=context.templates, make=(id,text)=>({id,name:text,nodes:[{id:"n",html:text}]}), base={sharedLetterDefaults:1,pages:[make(1,"face"),make(4,"driving")],documentLayouts:{}};
const cash="contract:cash",book="book:4",inst="contract:installment";
base.documentLayouts[cash]={pages:[make(1,"cash"),make(4,"old driving")],transferLetter:make(0,"ownership")};
const before=T.scoped(base,cash),edit=structuredClone(before);
assert.equal(edit.pages[1].name,"driving");edit.pages[1].nodes[0].html="updated";edit.transferLetter.nodes[0].html="new transfer";
T.stamp(edit,before,base,cash);const next={...base,documentLayouts:{...base.documentLayouts,[cash]:edit}};
assert.equal(T.scoped(next,book).pages[1].nodes[0].html,"updated");assert.equal(T.scoped(next,inst).transferLetter.nodes[0].html,"new transfer");
assert.equal(T.scoped(next,inst).pages[0].name,"face");assert.equal(T.scoped(next,cash).pages[0].name,"cash");
const original=structuredClone(next),beforeBook=T.scoped(next,book),fork=structuredClone(beforeBook);
fork.pages[1].sheetCode="driving-private";fork.pages[1].nodes[0].html="private";
T.stamp(fork,beforeBook,next,book);
const withFork={...next,documentLayouts:{...next.documentLayouts,[book]:fork}};
assert.equal(T.scoped(withFork,cash).pages[1].nodes[0].html,"updated");assert.equal(T.scoped(withFork,book).pages[1].nodes[0].html,"private");
assert.deepEqual(next,original);console.log("PASS linked letters, ownership projection, independent faces, code forks and immutable source snapshots");
// The sole authoritative driving page can be forked without rolling its siblings back.
const published=T.scoped(base,book),source=structuredClone(published);
source.pages[1].nodes[0].html="last shared";
T.stamp(source,published,base,book);
const oneHead={...base,documentLayouts:{[book]:source}},bookBefore=T.scoped(oneHead,book);
const privateCopy=structuredClone(bookBefore);privateCopy.pages[1].sheetCode="driving-alone";
privateCopy.pages[1].qrRemoved=true;privateCopy.pages[1].nodes[0].html="only here";
T.stamp(privateCopy,bookBefore,oneHead,book);
const detached={...base,documentLayouts:{[book]:privateCopy}};
assert.equal(T.scoped(detached,cash).pages[1].nodes[0].html,"last shared");
assert.equal(T.scoped(detached,book).pages[1].nodes[0].html,"only here");
const localTitle={id:100000001,sheetTitle:"نسخة الفرع",qrRemoved:true,removedBindings:["branch"]};
T.applySheet(localTitle,{nodes:[],name:"الأصل",sheetCode:"driving-alone"});
assert.equal(localTitle.removedBindings,undefined,"a shared replacement clears stale suppression flags");
assert.equal(localTitle.name,"نسخة الفرع");assert.equal(localTitle.qrRemoved,undefined);
console.log("PASS retained shared revision after a fork, independent display names and QR restoration");
for(const page of [{id:12001},{id:12001,sheetCode:"sheet-12001"},{id:100000001,sourcePage:12001,sheetCode:"sheet-12001"}]){
  assert.equal(T.code(page,book),"ownership-customer-transfer");
}
assert.equal(T.code({id:12001,sheetCode:"customer-private"},book),"customer-private");
assert.equal(T.code({id:0},cash),"ownership");
const bookWithOldFace={...base,documentLayouts:{
  [inst]:{pages:[make(1,"current installment face")]},
  [book]:{pages:[{...make(1,"old face copied into a book"),sheetCode:"face-installment",sheetVersion:4},make(4,"driving")]}
}};
assert.equal(T.scoped(bookWithOldFace,inst).pages[0].name,"current installment face");
const ordinary={id:4,name:"تخويل قيادة"};T.applySheet(ordinary,{nodes:[],sheetTitle:"نسخة الفرع",name:"نسخة الفرع"});
assert.equal(ordinary.name,"تخويل قيادة");
