const FormPhotos={
  labels:{identity:"صورة الهوية الموحدة",vin:"صورة الشاصي"},
  cache:new WeakMap(),
  button(label,icon,act){
    const button=document.createElement("button");
    button.type="button";button.title=button.ariaLabel=label;
    if(icon)button.innerHTML=Archive.icon(icon);
    const caption=document.createElement("span");caption.textContent=label;button.append(caption);
    button.onclick=()=>Promise.resolve().then(act).catch(e=>Feedback.error(e));return button;
  },
  async image(f,id,scope){
    if(f.photoData?.[id])return f.photoData[id];
    let images=this.cache.get(f);if(!images){images=new Map();this.cache.set(f,images);}
    if(!images.has(id)){
      const request=Cloud.request("form_photo",{...scope,photo:id}).catch(e=>{images.delete(id);throw e;});
      images.set(id,request);
    }
    return images.get(id);
  },
  async copyDraft(f){
    const copy={id:crypto.randomUUID(),branch:f.branch,version:0,data:clone(f.data),photoData:{}};
    if(f.data.formPhotos?.length){
      copy.data.formPhotos=[];
      for(const ref of f.data.formPhotos){
        const id=crypto.randomUUID();
        copy.photoData[id]=await this.image(f,ref.id,{company:f.data.companyId,id:f.id});
        copy.data.formPhotos.push({id,kind:ref.kind});
      }
    }
    return copy;
  },
  gallery(f,editable,scope,{phone=false,only}={}){
    const gallery=document.createElement("form-photo-gallery");gallery.className="form-photo-gallery";gallery.ariaLabel="مرفقات الاستمارة";
    const draw=()=>{
      gallery.observer?.disconnect();gallery.replaceChildren();
      for(const kind of Object.keys(this.labels)){
        if(only&&kind!==only)continue;
        // Chassis and plate captures share the private vehicle attachment group.
        const label=kind==="vin"?"صورة المركبة":this.labels[kind];
        const refs=(f.data.formPhotos||[]).filter(ref=>ref.kind===kind);
        if(!refs.length&&(!editable||phone))continue;
        const section=document.createElement("section");
        section.ariaLabel=label;
        if(!editable){
          const title=document.createElement("h3");title.textContent=label;section.append(title);
        }else if(!phone)section.append(this.controls(f,kind,draw));
        for(const [index,ref] of refs.entries()){
          const inspect=()=>this.inspect(f,ref,editable,scope,draw,tile,label);
          const tile=this.button(editable||refs.length>1?"عرض "+label+" "+(index+1):label,null,inspect);
          tile.className="form-photo-tile";tile.dataset.kind=kind;
          const img=document.createElement("img");img.alt=label;img.decoding="async";
          tile.replaceChildren(img);section.append(tile);
          const load=()=>this.image(f,ref.id,scope).then(value=>{img.src="data:image/jpeg;base64,"+value;}).catch(()=>{
            if(!tile.isConnected)return;
            tile.replaceChildren(document.createTextNode("إعادة تحميل الصورة"));tile.onclick=()=>{tile.replaceChildren(img);tile.onclick=()=>inspect().catch(e=>Feedback.error(e));return load();};
          });
          tile.loadImage=load;
        }
        gallery.append(section);
      }
      gallery.hidden=!gallery.childElementCount;
      if(gallery.isConnected)gallery.observeTiles();
    };
    gallery.refresh=draw;draw();return gallery;
  },
  pickButton(label,act){
    const button=this.button(label,"gallery",act);
    button.className="form-photo-pick";button.querySelector("span").remove();
    return button;
  },
  controls(f,kind,refresh,simple=false){
    const controls=document.createDocumentFragment();
    for(const subject of kind==="identity"?["الهوية"]:["الشاصي","اللوحة"]){
      const label=simple?"تصوير "+subject:kind==="identity"?this.labels.identity:"صورة "+subject;
      const pair=document.createElement("div");pair.className="form-photo-actions";
      const camera=this.button(label,"camera",()=>this.capture(f,kind,null,refresh,label));
      camera.className="form-photo-add";
      const pick=this.pickButton("اختيار صورة "+subject+" من الجهاز",()=>this.capture(f,kind,null,refresh,label,true));
      pair.append(camera,pick);controls.append(pair);
    }
    return controls;
  },
  async contract(data){
    const scope={company:data.companyId,record:data.recordId};
    const refs=await Cloud.call("form_photo",scope);
    if(d!==data)return;
    const dlg=document.createElement("dialog");dlg.className="form-attachments-dialog";dlg.dir="rtl";dlg.ariaLabel="مرفقات الاستمارة";
    const header=document.createElement("header"),title=document.createElement("h2");title.textContent="مرفقات الاستمارة";
    header.append(title,this.button("إغلاق","close",()=>dlg.close()));dlg.append(header);
    const f={data:{formPhotos:refs}};dlg.append(this.gallery(f,false,scope));
    if(!refs.length){const msg=document.createElement("p");msg.textContent="لا توجد صور مرفقة.";dlg.append(msg);}
    dlg.onclose=()=>dlg.remove();document.body.append(dlg);dlg.showModal();
  },
  async inspect(f,ref,editable,scope,refresh,tile,label){
    const image=await this.image(f,ref.id,scope);
    if(!tile.isConnected||(editable&&SalesForms.active!==f))return;
    const dlg=document.createElement("dialog");dlg.className="form-attachments-dialog form-photo-inspect";dlg.dir="rtl";dlg.ariaLabel=label;
    const img=document.createElement("img");img.alt=label;img.src="data:image/jpeg;base64,"+image;
    const footer=document.createElement("footer");footer.append(this.button("رجوع","close",()=>dlg.close()));
    if(editable){
      const replace=pick=>{dlg.close();return this.capture(f,ref.kind,ref.id,refresh,label,pick);};
      footer.append(this.button("تبديل الصورة","camera",()=>replace(false)),
        this.pickButton("تبديل الصورة من الجهاز",()=>replace(true)),
        this.button("حذف الصورة","trash",async()=>{
          if(!await Feedback.askDelete("حذف هذه الصورة من الاستمارة؟")||SalesForms.active!==f)return;
          f.data.formPhotos=f.data.formPhotos.filter(r=>r.id!==ref.id);if(f.photoData)delete f.photoData[ref.id];
          dlg.close();refresh();SalesForms.dirty();
        }));
    }
    dlg.append(img,footer);dlg.onclose=()=>dlg.remove();document.body.append(dlg);dlg.showModal();
  },
  initCamera(){
    if(this.camera)return;
    const dialog=$("formPhotoCamera");
    this.camera=new CaptureView(dialog,{facingMode:{ideal:"environment"},width:{ideal:1920},height:{ideal:1440}});
    const clear=()=>{dialog.querySelector(".capture-still")?.remove();dialog.querySelector(".photo-review").hidden=true;};
    const picker=dialog.querySelector('input[type="file"]'),retake=dialog.querySelector("[data-retake]");
    dialog.onclose=()=>{if(!dialog.open){this.session?.job?.abort();clear();picker.value="";this.session=null;}};
    dialog.querySelector("[data-close]").onclick=()=>dialog.close();
    dialog.querySelector("[data-choose-photo]").onclick=()=>picker.click();
    picker.oncancel=()=>{if(dialog.dataset.cameraState==="pick")dialog.close();};
    retake.onclick=()=>{
      if(this.session?.fromGallery){picker.click();return;}
      clear();this.camera.start();
    };
    const review=(s,still,fromGallery)=>{
      this.camera.setRatio(still.width/still.height);
      this.camera.stop();still.className="capture-still";still.ariaLabel=s.label;this.camera.frame.prepend(still);
      s.fromGallery=fromGallery;
      retake.textContent=fromGallery?"اختيار صورة أخرى":"إعادة الالتقاط";
      dialog.dataset.cameraState="review";dialog.querySelector(".photo-review").hidden=false;
      if(!fromGallery)this.camera.feedback("تم التقاط الصورة");
      dialog.querySelector("[data-accept]").focus({preventScroll:true});
    };
    const prepare=async(s,input,fromGallery)=>{
      if(!s||!input||!dialog.open||s.job)return;
      const job=s.job=new AbortController();
      this.camera.stop();clear();dialog.dataset.cameraState="reading";
      this.camera.status.textContent="جارٍ تجهيز الصورة…";
      try{
        if(fromGallery&&input.size>25*1024*1024)throw Error("اختر صورة أصغر من ٢٥ ميغابايت.");
        const still=await DocumentScan.process(input,job.signal,s.kind);
        if(!dialog.open||s!==this.session)return;
        if(SalesForms.active!==s.f){dialog.close();return;}
        review(s,still,fromGallery);
      }catch(e){
        if(!dialog.open||s!==this.session)return;
        this.camera.fail(e.message);
      }finally{
        if(!fromGallery)input.width=input.height=1;
        s.job=null;
      }
    };
    picker.onchange=()=>{
      const file=picker.files[0];picker.value="";
      return prepare(this.session,file,true);
    };
    this.camera.shutter.onclick=()=>{
      const s=this.session;if(!s)return;
      const still=this.camera.capture(1600,1600);if(!still)return;
      if(still.width<120||still.height<100){this.camera.fail("انقطع بث الكاميرا. أعد المحاولة.");return;}
      return prepare(s,still,false);
    };
    dialog.querySelector("[data-accept]").onclick=()=>{
      try{
        const s=this.session,still=dialog.querySelector(".capture-still");
        if(!s||!still||SalesForms.active!==s.f||s.f.published&&!s.f.revising){dialog.close();return;}
        const jpeg=this.encode(still),f=s.f,id=crypto.randomUUID();
        const refs=f.data.formPhotos||[];
        if(!s.previous&&refs.length>=24)throw Error("وصلت إلى الحد الأقصى وهو ٢٤ صورة للاستمارة.");
        if(s.previous&&!refs.some(ref=>ref.id===s.previous))throw Error("تغيّرت الصورة. افتح الاستمارة مجدداً.");
        if(s.previous&&f.photoData)delete f.photoData[s.previous];
        const next={id,kind:s.kind};
        f.data.formPhotos=s.previous?refs.map(ref=>ref.id===s.previous?next:ref):[...refs,next];
        (f.photoData??={})[id]=jpeg;
        dialog.close();s.refresh();SalesForms.dirty();
      }catch(e){Feedback.error(e);}
    };
  },
  encode(canvas){
    // A detailed full frame (grille, road, VIN) can exceed the upload limit
    // even at medium quality. Downsize from the original without trimming it.
    let source=canvas;
    for(let step=0;step<3;step++){
      let base64;
      for(const quality of step?[.72,.55]:[.86,.75,.64,.52]){
        base64=source.toDataURL("image/jpeg",quality).split(",")[1];
        if(base64&&base64.length<=600000)return base64;
      }
      if(!base64||step===2)break;
      const scale=Math.sqrt(500000/base64.length);
      const smaller=document.createElement("canvas");
      smaller.width=Math.round(source.width*scale);smaller.height=Math.round(source.height*scale);
      const context=smaller.getContext("2d");
      context.imageSmoothingQuality="high";
      context.drawImage(canvas,0,0,smaller.width,smaller.height);
      source=smaller;
    }
    throw Error("الصورة كبيرة. اختر صورة أصغر أو أعد الالتقاط.");
  },
  async capture(f,kind,previous,refresh,label=this.labels[kind],pick=false){
    if(SalesForms.active!==f||f.published&&!f.revising)return;
    if(!previous&&(f.data.formPhotos?.length||0)>=24)throw Error("وصلت إلى الحد الأقصى وهو ٢٤ صورة للاستمارة.");
    this.initCamera();const camera=this.camera,dlg=camera.dialog;
    dlg.querySelector(".capture-still")?.remove();dlg.querySelector(".photo-review").hidden=true;
    this.session?.job?.abort();
    this.session={f,kind,previous,refresh,label};
    camera.setRatio(kind==="identity"?85.6/53.98:1);dlg.querySelector("h2").textContent=label;
    const tag=dlg.querySelector(".capture-ratio");tag.textContent=kind==="identity"?"ID":label.includes("اللوحة")?"لوحة":"VIN";tag.ariaLabel=label;
    dlg.showModal();
    if(pick){
      camera.stop();dlg.dataset.cameraState="pick";camera.status.textContent="اختر صورة من جهازك.";
      dlg.querySelector('input[type="file"]').click();return;
    }
    await camera.start();
  }
};

customElements.define("form-photo-gallery",class extends HTMLElement{
  connectedCallback(){this.observeTiles();}
  disconnectedCallback(){this.observer?.disconnect();}
  observeTiles(){
    const tiles=this.querySelectorAll(".form-photo-tile");
    if(!tiles.length)return;
    this.observer??=new IntersectionObserver(entries=>{
      for(const {target,isIntersecting} of entries){
        if(isIntersecting&&target.isConnected){this.observer.unobserve(target);target.loadImage();}
      }
    },{rootMargin:"120px"});
    tiles.forEach(tile=>this.observer.observe(tile));
  }
});
