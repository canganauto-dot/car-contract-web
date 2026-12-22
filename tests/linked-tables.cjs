// Legacy two-page book, deliberately different node IDs and stale single-value inputs.
const assert = require("node:assert/strict");
const {chromium} = require("playwright");
const serve = require("./server.cjs");
(async () => {
  const server = await serve(require("path").resolve(process.env.CONTRACT_TEST_BUILD || "dist"),{sampleFaces:"missing"});
  const browser = await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL || "msedge"});
  try {
    const page = await browser.newPage({viewport:{width:1560,height:990}});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.goto(server.url);
    await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
    const ids=await page.evaluate(async()=>{
      if($("setupDialog").open)$("setupDialog").close();
      await Services.createContract(4);await App.enter();
      const add=title=>{
        SheetLibrary.open(App);
        const f=document.querySelector(".sheet-library[open] form");
        f.elements.title.value=title;f.requestSubmit();
      };
      const vin="col_"+"a".repeat(32),plate="col_"+"b".repeat(32);
      const columns=["trim","model",plate,vin,"attachments"];
      const table={
        titles:{trim:"الطراز",model:"الموديل",[plate]:"اللوحة",[vin]:"الشاصي",attachments:"المرفقات"},
        bindings:{trim:"Type",model:"year",[plate]:"no",[vin]:"VIN",attachments:"Note"},
        columns,columnOrder:["serial",...columns],widths:{trim:8,model:4,[plate]:8,[vin]:14,attachments:12},
        style:"cards",mode:"fillable",direction:"rtl",numbered:true,total:false,rowHeight:9,initialRows:3
      };
      add("أولى");
      const a=App.create("table");
      Object.assign(a,{liveTable:clone(table),tableSetup:clone(table),x:19.47,y:142.54,w:170,h:36,
        fontSize:18,name:"المركبات",fill:"transparent",stroke:"#8299ad",direction:"rtl",align:"right"});
      add("ثانية");
      const b=App.create("table");
      Object.assign(b,{...clone(a),x:18.49,y:111.84,h:46.34,id:b.id});
      d.bookValues={Type:"قيمة قديمة",Type1:"قيمة قديمة"};
      App.render();
      SmartTables.wizard(b);
      return [a.id,b.id];
    });
    const dialog=page.locator(".table-designer[open]");
    await dialog.locator("[data-caption]").first().fill("المركبة");
    await dialog.locator(".save-table").click();
    assert.equal(await dialog.count(),0,"An existing Type binding must remain editable");
    assert.deepEqual(await page.evaluate(()=>SmartTables.instances().map(n=>
      [n.tableKey,n.liveTable.titles.trim,n.x,n.y])),[
      [ids[0],"المركبة",19.47,142.54],[ids[0],"المركبة",18.49,111.84]
    ]);
    const frame=async(count)=>{
      const bounds=await page.locator("#pages .fillable-node").evaluateAll(nodes=>nodes.map(node=>{
        const box=node.getBoundingClientRect(),table=node.querySelector("table");
        const last=table.rows[table.rows.length-1].getBoundingClientRect();
        const centered=[...table.querySelectorAll("th,td")].every(cell=>{
          const style=getComputedStyle(cell);
          return style.textAlign==="center"&&style.verticalAlign==="middle";
        });
        const sheet=node.closest(".paper").getBoundingClientRect();
        return {centered,visible:box.height>0,inside:last.bottom<=box.bottom+.2&&box.bottom<=sheet.bottom+.2,
          width:table.getBoundingClientRect().width<=box.width+.2,rows:table.tBodies[0].rows.length};
      }));
      assert.ok(bounds.length>=2);
      for(const b of bounds)assert.ok(b.centered&&b.visible&&b.inside&&b.width,JSON.stringify(b));
      assert.equal(bounds.reduce((s,b)=>s+b.rows,0),count);
    };
    await frame(6);
    const before=await page.evaluate(()=>SmartTables.instances().map(n=>n.h));
    assert.equal(before[0],before[1]);
    assert.ok(before[0]>36,"The outer frame must account for all the rows, spacing and borders");
    const headerCells=page.locator("#pages .fillable-node thead th:last-child");
    const dataCells=page.locator("#pages .fillable-node tbody td:last-child");
    const checkFont=async(cells,size,color,weight)=>{
      const values=await cells.evaluateAll(els=>[...new Set(els.map(el=>{
        const {fontSize,color,fontWeight}=getComputedStyle(el);
        return [fontSize,color,fontWeight].join("/");
      }))]);
      assert.deepEqual(values,[[size,color,weight].join("/")]);
    };
    await checkFont(dataCells,"18px","rgb(33, 59, 71)","700");
    await page.evaluate(()=>SmartTables.wizard(App.selected()[0]));
    const setColor=(part,value)=>dialog.locator('[name="'+part+'Color"]').evaluate((el,v)=>{
      el.value=v;el.dispatchEvent(new Event("input",{bubbles:true}));
    },value);
    await dialog.locator("[name=headerSize]").fill("20");
    await setColor("header","#91432c");
    await dialog.locator("[name=bodySize]").fill("16.5");
    await setColor("body","#123456");
    await dialog.locator("[name=bodyBold]").click();
    await dialog.locator(".save-table").click();
    await checkFont(headerCells,"20px","rgb(145, 67, 44)","700");
    await checkFont(dataCells,"16.5px","rgb(18, 52, 86)","400");
    await page.evaluate(()=>SmartTables.wizard(App.selected()[0]));
    assert.equal(await dialog.locator("[name=headerColor]").inputValue(),"#91432c");
    assert.equal(await dialog.locator("[name=bodySize]").inputValue(),"16.5");
    assert.equal(await dialog.locator("[name=bodyBold]").getAttribute("aria-pressed"),"false");
    await dialog.locator("[name=bodyBold]").click();
    await dialog.locator(".save-table").click();
    await page.evaluate(()=>{
      const n=App.selected()[0];App.tableId=n.id;App.cells=[1];
      TableTools.style("color","#17467c");
      App.property("strokeWidth",3);
      SmartTables.wizard();
    });
    assert.equal(await dialog.locator("[name=source] option").count(),2);
    await dialog.locator("[data-binding]").first().fill("Type");
    await dialog.locator(".save-table").click();
    assert.match(await dialog.locator(".smart-error").textContent(),/Type/);
    await dialog.locator("[name=source]").selectOption(ids[0]);
    await dialog.locator(".save-table").click();
    assert.deepEqual(await page.evaluate(()=>SmartTables.instances().map(n=>[
      SmartTables.key(n),n.strokeWidth,n.liveTable.cellStyles["0:1"].color])),Array(3).fill([ids[0],3,"#17467c"]));
    await page.evaluate(()=>{App.undo();App.copyIntoPage([App.current().nodes.find(n=>n.liveTable)],true);});
    assert.deepEqual(await page.evaluate(()=>[SmartTables.instances().length,SmartTables.tables().length]),[3,1]);
    await page.evaluate(()=>{
      App.undo();cfg.design=JSON.parse(JSON.stringify(App.scene));
      App.leave();Workbench.form();
    });
    const entry=page.locator(".table-entry");
    assert.equal(await entry.count(),1);
    await checkFont(entry.locator("thead th"),"20px","rgb(145, 67, 44)","700");
    await checkFont(entry.locator("tbody input"),"16.5px","rgb(18, 52, 86)","700");
    assert.ok(await entry.locator("th,tbody input").evaluateAll(els=>els.every(el=>getComputedStyle(el).textAlign==="center")));
    assert.equal(await entry.locator("tbody tr").count(),3);
    await entry.locator("input[type=number]").fill("2");
    await entry.getByRole("button",{name:"＋ سطر"}).click();
    assert.equal(await entry.locator("tbody tr").count(),5);
    const paste=async text=>entry.locator("tbody input").first().evaluate((el,text)=>{
      const clip=new DataTransfer();clip.setData("text/plain",text);
      el.dispatchEvent(new ClipboardEvent("paste",{clipboardData:clip,cancelable:true,bubbles:true}));
    },text);
    const data=Array.from({length:52},(_,i)=>["شانجان "+i,2026,"11 A55555","VIN"+i,"مرفق"].join("\t"));
    await paste(data.slice(0,5).join("\n"));
    await frame(10);
    assert.deepEqual(await page.evaluate(()=>[ctx.Type,ctx.Type1,ctx.VIN4,Object.keys(d.tableData)]),
      ["شانجان 0","شانجان 1","VIN4",[ids[0]]]);
    const reprinted=await page.evaluate(ids=>{
      const before=d;
      try {
        d=normalizeData(JSON.parse(ContractFiles.pack(d)).data,{archived:true});
        const read=()=>{
          const scene=ContractTemplates.scoped(cfg.design);
          for(const p of scene.pages)for(const n of p.nodes||[]){
            delete n.tableKey;delete n.tableLegacyIds;
          }
          const {papers}=App.documentPages(scene,false,()=>true,true);
          return [...papers.querySelectorAll(".fillable-node tbody tr:first-child")].map(row=>row.cells[1].textContent);
        };
        const linked=read();
        d.tableData[ids[1]]=[{trim:"سجل مستقل"}];
        return [linked,read()];
      }finally{d=before;}
    },ids);
    assert.deepEqual(reprinted,[["شانجان 0","شانجان 0"],["شانجان 0","سجل مستقل"]]);
    await entry.getByRole("button",{name:"حذف السطر 2",exact:true}).click();
    await frame(8);
    assert.equal(await page.evaluate(()=>ctx.VIN1),"VIN2");
    await paste(data.join("\n"));
    await page.evaluate(()=>{
      document.activeElement.blur();
      d=normalizeData(JSON.parse(ContractFiles.pack(d)).data);
      App.printing=true;render({persist:false});
    });
    await page.emulateMedia({media:"print"});
    await frame(104);
    await checkFont(headerCells,"20px","rgb(145, 67, 44)","700");
    await checkFont(dataCells,"16.5px","rgb(18, 52, 86)","700");
    await checkFont(page.locator("#pages .fillable-node thead th:nth-child(2)"),"20px","rgb(23, 70, 124)","700");
    assert.equal(await page.locator("#pages .smart-node td").getByText("VIN51",{exact:true}).count(),2);
    assert.equal(await page.evaluate(()=>ctx.VIN51),"VIN51");
    await page.emulateMedia({media:"screen"});
    await page.evaluate(()=>{App.printing=false;render({persist:false});});
    await page.evaluate(()=>{
      const scope=ContractTemplates.scopeKey();
      const design=cfg.design.documentLayouts?.[scope]||cfg.design;
      for(const n of SmartTables.instances(design.pages)){
        n.liveTable.style="grid";
        n.liveTable.rowHeight=6;
        n.liveTable.total=true;
        n.liveTable.fonts.total={fontSize:21,color:"#245f34"};
        n.liveTable.titles.trim="وصف المركبة وطرازها وخصائصها الرئيسية";
        n.liveTable.columns.push("price");
        n.liveTable.widths.price=10;
      }
      Object.values(d.tableData)[0].forEach(r=>{r.price="1000";});
      render({persist:false});
    });
    await frame(104);
    assert.equal(await page.locator("#pages .smart-node tfoot").count(),2);
    await checkFont(page.locator("#pages .smart-node tfoot td"),"21px","rgb(36, 95, 52)","700");
    assert.deepEqual(await page.locator("#pages .smart-node tfoot td").allTextContents(),["52,000","52,000"]);
    await paste('سطر\t2027\t11 A55555\tVIN-X\t"'+("تفصيل\n".repeat(64))+'نهاية"');
    const tails=await page.locator("#pages .smart-node td").filter({hasText:"نهاية"}).count();
    assert.equal(tails,2);
    await page.setViewportSize({width:390,height:820});
    const mobile=await entry.evaluate(el=>{
      const scroller=el.querySelector(".table-entry-scroll");
      const box=scroller.getBoundingClientRect(),remove=scroller.querySelector("button").getBoundingClientRect();
      return el.scrollWidth<=el.clientWidth+1 && box.width>0 && remove.x>=box.x-1 && remove.right<=box.right+1;
    });
    assert.ok(mobile,"Mobile cell scrolling must leave the row action reachable");
    assert.deepEqual(errors,[]);
    console.log("PASS shared Type, linked insert, copy/undo, styles, rows, paste, JSON, framed preview and print, multiline continuations");
  } finally {await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
