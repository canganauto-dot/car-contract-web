// Stored palette IDs are shared by the workspace, offline exports and public QR reader.
function interfacePalette(name, mode, accent, action, actionInk, selection, button, detail) {
  const dark = mode === "dark";
  const base = dark ? "#000000" : "#ffffff";
  return {
    name, mode, canvas:base, surface:base, ink:dark ? "#f5f5f5" : "#171717",
    secondary:dark ? "#bdbdbd" : "#525252", zone:dark ? "#191919" : "#f2f2f2",
    accent, action, actionInk, selection, button, detail
  };
}

const InterfaceTheme = {
  palettes: {
    "pure-black": interfacePalette("أسود","dark","#e4eaf2","#f4f6f8","#121416","#2a2e35","#272c32","#bdc9df"),
    "silver": interfacePalette("فضي","light","#104665","#274c66","#ffffff","#cfe0ee","#d8e3ee","#76394f"),
    "rose": interfacePalette("وردي","light","#922d51","#932d4d","#ffffff","#f8dce2","#efdfe3","#654677"),
    "black-gold": interfacePalette("أسود وذهبي","dark","#f1ce8d","#eec481","#2a1b08","#483921","#413b32","#a4d9ca"),
    "pure-white": interfacePalette("أبيض","light","#23394d","#182531","#ffffff","#e5ebef","#e2e6e9","#364f62"),
    "midnight": interfacePalette("كحلي","dark","#95cafa","#3064bc","#ffffff","#223f64","#2b4365","#7de0d4"),
    "forest": interfacePalette("أخضر ملكي","dark","#90ddc0","#bbe3a6","#122c1a","#24493d","#2c493e","#f4ce92"),
    "plum": interfacePalette("برقوقي","dark","#d9b6f3","#dfb9f7","#30183c","#483554","#463b52","#f2b6ab"),
    "cloud": interfacePalette("البخيت الفاتح","light","#154f9d","#205bb8","#ffffff","#dce9fc","#d8e3f1","#096b62"),
    "sand": interfacePalette("رملي","light","#844125","#934223","#ffffff","#f4deca","#eddec8","#245c63"),
    "graphite": interfacePalette("البخيت الداكن","dark","#a1c9ff","#a9c8f8","#102442","#2a415d","#34404e","#8ddacd"),
    "deep-ocean": interfacePalette("بترولي","dark","#70ded5","#6edbd0","#062a2c","#19464d","#214856","#9dc4ff"),
    "ember": interfacePalette("نحاسي","dark","#f7b189","#ed9e73","#301707","#54382a","#503a31","#89d6d3"),
    "aurora": interfacePalette("زيتوني","dark","#c0dd94","#c4de89","#1c270f","#3c4b2b","#3c4836","#f1be8b"),
    "porcelain": interfacePalette("عاجي","light","#186353","#106451","#ffffff","#d2e8dc","#dce6de","#78412e"),
    "neon-ink": interfacePalette("عنابي","dark","#ffaec7","#f5aabe","#361323","#562e40","#50313f","#efca94"),
  },
  aliases: {light:"cloud","light-olive":"porcelain","light-sand":"sand",dark:"midnight","dark-teal":"deep-ocean","dark-plum":"plum"},
  resolve(id, fallback) {
    if (id === "system") id = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    if (Object.hasOwn(this.aliases,id)) id = this.aliases[id];
    return Object.hasOwn(this.palettes,id) ? id : fallback;
  },
  luminance(hex) {
    const rgb = hex.slice(1).match(/../g).map(pair => parseInt(pair,16)/255)
      .map(v => v <= 0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4);
    return rgb[0]*0.2126 + rgb[1]*0.7152 + rgb[2]*0.0722;
  },
  apply(id) {
    const root=document.documentElement;
    if(root.dataset.palette===id)return;
    const {mode,canvas,surface,ink,secondary,accent,zone,action,actionInk,selection,button,detail}=this.palettes[id];
    root.dataset.palette=id;
    root.dataset.theme=mode;
    for(const [name,color] of Object.entries({canvas,surface,ink,secondary,accent,zone,
      action,selection,"button-fill":button,detail,"accent-ink":actionInk})){
      root.style.setProperty("--ui-"+name,color);
    }
    const chrome=document.querySelector('meta[name="theme-color"]');
    if(chrome)chrome.content=surface;
  }
};
