const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const serve=require("./server.cjs");

(async()=>{
  const browser=await chromium.launch();
  const server=await serve(process.env.CONTRACT_TEST_BUILD||"dist",{sampleFaces:true});
  try{
    const page=await browser.newPage();
    await page.goto(server.url);
    await page.waitForFunction(()=>startReady);
    const checks=await page.evaluate(()=>{
      if($("setupDialog").open)$("setupDialog").close();
      cfg.design.documentLayouts[SheetLibrary.catalogScope]={variableRules:{
        CITY:{source:"input",scope:"",label:"المحافظة",group:"buyerInputs",order:2,hidden:false}
      }};
      const results=[];
      const write=ExcelExport.write;
      let exported;
      ExcelExport.write=rows=>{exported=rows[1][6];};
      for(const contractType of ["cash","installment","external","exchange"]){
        const cash=["cash","external"].includes(contractType);
        d={...fresh(),contractType,total:"20000000",deposit:"5000000",cashReceived:"5000000",
          payment:"1000000",count:"12",contractDate:"2027-01-02",firstDate:"2027-02-02"};
        Object.assign(d[cash?"cashPayments":"extras"][0],{amount:"3000000",date:"2027-01-15",enabled:true});
        const plan=calculate(d),values=context(),report=Archive.balances(d);
        const dashboard=DeskDashboard.moneyPlan({...d,total:plan.total,kind:contractType});
        ExcelExport.save([{kind:"printed",data:d}]);
        results.push([contractType+" print",values.remaining==="15,000,000"&&values.remainingWords===words(15000000)]);
        results.push([contractType+" report",report.remaining===15000000&&report.paid===5000000&&
          dashboard.remaining===15000000&&exported===15000000]);
        results.push([contractType+" net",plan.remaining===12000000&&(cash||plan.last===1000000)]);
        if(contractType==="cash"){
          d.cashTransferLetter=d.cashPayAtTransfer=true;
          d.pages=[0,1];
          results.push(["transfer amount",TransferLetter.withNote(context()).cashTransferNote.includes("12,000,000")]);
        }
        if(!cash){
          const linked=VariableRules.resolve(variableBase(plan),plan,{total:{source:"native",expression:"value + 50000",format:"money"}}).values;
          results.push([contractType+" linked",linked.remaining==="15,050,000"&&linked.last==="1,050,000"]);
        }
        const raw=d;
        d=normalizeData({...raw,paymentPlanVersion:2},{archived:true});
        results.push([contractType+" legacy",context().remaining==="12,000,000"&&Archive.balances(d).remaining===15000000]);
        d=normalizeData({...raw,balanceFirst:true,paymentPlanVersion:2},{archived:true});
        results.push([contractType+" reprinted",context().remaining==="15,000,000"]);
      }
      ExcelExport.write=write;
      for(const contractType of ["cash","installment","external","exchange"]){
        d={...fresh(),contractType,bookValues:{CITY:"تجربة"},total:"9000000",deposit:"1000000",
          cashReceived:"1000000",count:"8",payment:"800000"};
        for(const phone of [false,true]){
          const sheet=FormPaper.layout({data:d},{contract:true,editing:true,phone}).flat();
          const note=sheet.find(s=>s.key==="bookValues.CITY");
          const signature=sheet.find(s=>s.value==="التوقيع");
          results.push([contractType+" note "+phone,note?.label==="ملاحظة عامة"&&note.value==="تجربة"&&
            note.y>signature.y+signature.h&&(phone||note.y+note.h<FormPaper.height)]);
        }
        if(!["cash","installment"].includes(contractType))continue;
        const cash=contractType==="cash",prefix=cash?"cash-":"";
        for(const indices of [[],[3],[0,1,2,3]]){
          d[cash?"cashPayments":"extras"]=Array.from({length:4},(_,i)=>({
            amount:indices.includes(i)?"100000":"",date:"2027-01-03",enabled:true
          }));
          const paper=App.documentPages(cfg.design,false,id=>id===1).papers;
          const y=id=>parseFloat(paper.querySelector('[data-node="'+id+'"]')?.style.top);
          const balance=y(cash?"cash-balance":"installment-balance");
          const next=balance+6;
          results.push([contractType+" balance",balance===y(prefix+"deposit")+6]);
          indices.forEach((slot,i)=>results.push([contractType+" due "+slot,
            y(prefix+"extra-money-"+slot)===next+i*6]));
          if(!cash)results.push(["plan",y("installmentIntro")===next+indices.length*6]);
          const original=d;
          for(const current of [true,false]){
            d=normalizeData({...original,balanceFirst:current},{archived:true});
            const copy=App.documentPages(cfg.design,false,id=>id===1,true).papers;
            const top=parseFloat(copy.querySelector('[data-node="'+(cash?"cash-balance":"installment-balance")+'"]').style.top);
            results.push([contractType+" reprint "+current,current?top===balance:top>balance]);
          }
          d=original;
        }
      }
      return results;
    });
    assert.deepEqual(checks.filter(([,ok])=>!ok),[]);
    console.log("PASS",checks.length,"payment and general note checks");
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
