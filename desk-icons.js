const DeskIcons={
 edit:'<path d="m14.5 5.5 4 4M4 20l4.5-1 12-12a1.6 1.6 0 0 0 0-2.3l-1.2-1.2a1.6 1.6 0 0 0-2.3 0l-12 12Z"/>',
 shield:'<path d="M12 2.5 20 6v5c0 5-3.5 8.4-8 10.5C7.5 19.4 4 16 4 11V6Z"/><path d="m8.5 11.8 2.3 2.3 4.7-5"/>',
 phone:'<path d="M6 3h2l2.2 5-2.4 2.2a15 15 0 0 0 6 6l2.2-2.4L21 16v2a3 3 0 0 1-3.4 3A17.5 17.5 0 0 1 3 6.4 3 3 0 0 1 6 3Z"/>',
 cash:'<rect x="2" y="5" width="20" height="14" rx="2.5"/><circle cx="12" cy="12" r="3"/><path d="M5.5 12h.1m12.8 0h.1"/>',
 lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
 trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1.3 14a1 1 0 001 1h9.4a1 1 0 001-1L19 6M10 10v7m4-7v7"/>',
 store:'<path d="M4.8 11v9.2h14.4V11M4.8 4h14.4l2.1 5.2a3.1 3.1 0 0 1-6.2 0 3.1 3.1 0 0 1-6.2 0 3.1 3.1 0 0 1-6.2 0zM9.8 20v-5h4.4v5"/>',
 more:'<circle cx="5" cy="12" r=".82"/><circle cx="12" cy="12" r=".82"/><circle cx="19" cy="12" r=".82"/>',
 right:'<path d="m9.4 6 6 6-6 6"/>',
 note:'<path d="M5 4h14q2 0 2 2v10q0 2-2 2H9l-6 3V6q0-2 2-2ZM8 9h8M8 13h5"/>',
 warn:'<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.6M12 16.5v.05"/>',
 done:'<circle cx="12" cy="12" r="9"/><path d="m8.2 12 2.6 2.7 5.2-5.6"/>',
 sort:'<path d="M8 20V4M4 8l4-4 4 4M16 4v16M12 16l4 4 4-4"/>',
 box:'<path d="m12 2.5 9 5v9l-9 5-9-5v-9zm0 19v-9l9-5M3 7.5l9 5M7.5 5l9 5"/>',
 list:'<path d="M3 5.5h12m-12 6.5h12m-12 6.5h12M20 5.5h.1M20 12h.1M20 18.5h.1"/>',
 copy:'<rect x="7.8" y="7.8" width="12.5" height="12.5" rx="2.2"/><path d="M4 16H3V5a2 2 0 0 1 2-2h11v1"/>',
 sheets:'<path d="m2 8 10-5 10 5-10 5zm0 4.5 10 5 10-5M2 17l10 5 10-5"/>',
 enter:'<path d="M5 5v7.5a2 2 0 0 0 2 2h13M15 9l5 5.5-5 5.5"/>',
 close:'<path d="m6 6 12 12M6 18 18 6"/>',
 home:'<rect x="3" y="3" width="7" height="7" rx="1.7"/><rect x="14" y="3" width="7" height="7" rx="1.7"/><rect x="3" y="14" width="7" height="7" rx="1.7"/><rect x="14" y="14" width="7" height="7" rx="1.7"/>',
 doc:'<path d="M13.5 2.5H6.2a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h11.6a2 2 0 0 0 2-2V8.8zM13.5 2.5V8a.8.8 0 0 0 .8.8h5.5M8 12.5h8M8 16.2h5"/>',
 contracts:'<path d="M12 21.5H5.8a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2h8l5 5v2M13.2 2.8v5.3h5.3M7.5 12h4.8M7.5 16h2.2M13.4 18l6-6a1.15 1.15 0 0 1 1.65 0l.88.88a1.2 1.2 0 0 1 0 1.69l-6 6-3.44.83z"/>',
 forms:'<rect x="8" y="2" width="8" height="4.5" rx="1.6"/><path d="M8 4H6a2 2 0 0 0-2 2v13.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M8.3 11.1h7.4M8.3 15.6h5.1"/>',
 archive:'<path d="M4.5 8h15v11a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2z"/><rect x="2.6" y="3" width="18.8" height="5" rx="1.3"/><path d="M9.5 12h5"/>',
 banks:'<path d="M2.5 8 12 3l9.5 5v1.1h-19ZM3 21h18M4.5 18h15M6 12v3.8m6-3.8v3.8m6-3.8v3.8"/>',
 agencies:'<path d="M4 20.5h16M3 17v-1.5A2.5 2.5 0 0 1 5.5 13H8c2-1.3 1.8-3.1.9-5a3.75 3.75 0 1 1 6.2 0c-.9 1.9-1.1 3.7.9 5h2.5a2.5 2.5 0 0 1 2.5 2.5V17Z"/>',
 reports:'<path d="M3 20.5h18"/><rect x="4.5" y="11.5" width="3" height="6" rx=".6"/><rect x="10.5" y="6.5" width="3" height="11" rx=".6"/><rect x="16.5" y="3" width="3" height="14.5" rx=".6"/>',
 tasks:'<path d="m4 5 1.5 1.5L8 3.8M11.8 5.5H21M4 11.8l1.5 1.5L8 10.6m3.8 1.7H21M4 18.5 5.5 20 8 17.3m3.8 1.7H21"/>',
 drafts:'<path d="M20 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h6M9 12.5l9.2-9.2a2.1 2.1 0 0 1 3 3L12 15.5l-4 .8zM16.4 5.4l2.6 2.7"/>',
 settings:'<path d="M10 2.8h4l.75 2.12 2 .98 2.35-.42 2.05 3.55-1.5 1.8v2.34l1.5 1.8-2.05 3.55-2.35-.42-2 .98L14 21.2h-4l-.75-2.12-2-.98-2.35.42-2.05-3.55 1.5-1.8v-2.34l-1.5-1.8L4.9 5.48l2.35.42 2-.98z"/><circle cx="12" cy="12" r="3.3"/>',
 qr:'<path d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3m-8 0H5a2 2 0 0 1-2-2v-3M7 8v8m3-8v8m4-8v8m3-8v8"/>',
 bell:'<path d="M6 9a6 6 0 0 1 12 0c0 5 2.4 5.2 2.4 7.1 0 .85-.7 1.4-1.45 1.4H5.05c-.75 0-1.45-.55-1.45-1.4C3.6 14.2 6 14 6 9Zm3.8 11.3a2.8 2.8 0 0 0 4.4 0"/>',
 panel:'<rect x="2.6" y="3.8" width="18.8" height="16.4" rx="2.4"/><path d="M14.4 4.4v15.2M7.2 9l3 3-3 3"/>',
 search:'<circle cx="10.8" cy="10.8" r="7.6"/><path d="m16.6 16.6 4.4 4.4"/>',
 pin:'<path d="M19.5 10c0 5.2-7.5 11.3-7.5 11.3S4.5 15.2 4.5 10a7.5 7.5 0 1 1 15 0Z"/><circle cx="12" cy="10" r="2.7"/>',
 calendar:'<rect x="3.2" y="5.1" width="17.6" height="16.1" rx="2.5"/><path d="M7.4 2.7v4.4m9.2-4.4v4.4M3.3 10.3h17.4M8 14h.1m3.9 0h.1m3.9 0h.1M8 17.5h.1m3.9 0h.1"/>',
 sliders:'<path d="M3 6.5h9m4.5 0H21m-18 11h4.5m4.5 0h9"/><circle cx="14.25" cy="6.5" r="2.25"/><circle cx="9.75" cy="17.5" r="2.25"/>',
 folder:'<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18"/>',
 transfer:'<path d="M3.5 7.5H20l-4.5-4.4M20.5 16.5H4l4.5 4.4"/>',
 letter:'<rect x="2.5" y="4.5" width="19" height="15" rx="2.4"/><path d="m3 6.5 8 6a1.8 1.8 0 0 0 2 0l8-6"/>',
 clock:'<circle cx="12" cy="12" r="9.4"/><path d="M12 6.5V12l3.5 2"/>',
 car:'<path d="M4 10 6 5.8A1.6 1.6 0 0 1 7.5 5H16a2 2 0 0 1 1.8 1L20 10m-16 0h16l1.5 2.4v5.2H2.5v-5.2zM4 20h2m12 0h2M6 14h1m10 0h1"/>',
 upload:'<path d="M12 16V3m-5 5 5-5 5 5M3.5 15.5V19a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-3.5"/>',
 sun:'<circle cx="12" cy="12" r="4.4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.6 1.6m10.8 10.8L19 19M5 19l1.6-1.6M17.4 6.6 19 5"/>',
 moon:'<path d="M20.8 14.3A9.1 9.1 0 0 1 9.7 3.2a9 9 0 1 0 11.1 11.1Z"/>',
 up:'<path d="m6 15 6-6 6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',left:'<path d="m14.6 6-6 6 6 6"/>',
 back:'<path d="M4 12h16m-7-7 7 7-7 7"/>',arrow:'<path d="M20 12H4m6-6-6 6 6 6"/>',
 plus:'<path d="M12 5v14M5 12h14"/>',x:'<path d="M6 6l12 12M6 18 18 6"/>',check:'<path d="m4 12 5.7 5.8L20 6.6"/>',
 menu:'<path d="M3.5 5.8h17M3.5 12h17M3.5 18.2h17"/>',
 user:'<circle cx="12" cy="7.5" r="4"/><path d="M4.5 21v-1.5A4.5 4.5 0 0 1 9 15h6a4.5 4.5 0 0 1 4.5 4.5V21"/>'
};

// The reader loads these controls only on a deliberate visit to the account panel.
const DeskControls={
  el(tag,cls,text){
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    if(text!=null)node.textContent=text;
    return node;
  },
  icon(key){
    const el=document.createElementNS("http://www.w3.org/2000/svg","svg");
    el.setAttribute("viewBox","0 0 24 24");el.setAttribute("class","bk-icon");el.setAttribute("aria-hidden","true");
    el.innerHTML=DeskIcons[key]||DeskIcons.doc;
    return el;
  },
  action(name,icon,fn,cls="",iconOnly=false){
    const btn=this.el("button",cls);btn.type="button";
    if(icon)btn.append(this.icon(icon));
    if(iconOnly){btn.title=name;btn.ariaLabel=name;}
    else btn.append(this.el("span","bk-label",name));
    btn.onclick=async()=>{
      if(btn.ariaBusy==="true")return;
      try{
        const pending=fn(btn);
        if(pending?.then){btn.ariaBusy="true";await pending;}
      }catch(error){if(error?.name!=="AbortError"){
        if(typeof Feedback!=="undefined")Feedback.error(error);
        else document.querySelector(".agent-scan-header output").textContent=error.message;
      }}
      finally{btn.removeAttribute("aria-busy");}
    };
    return btn;
  },
};
