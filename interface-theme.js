// Stored palette IDs are shared by the workspace, offline exports and public QR reader.
const InterfaceTheme = {
  palettes: {
    "pure-black": { name:"أسود", mode:"dark", canvas:"#08090b", surface:"#17191d", ink:"#f8f9fb", secondary:"#c2c7d0", accent:"#e6eaf2", zone:"#30333b" },
    "silver": { name:"فضي", mode:"light", canvas:"#dce3ed", surface:"#fdfdff", ink:"#182438", secondary:"#3e4f64", accent:"#304d70", zone:"#dce4ee" },
    "rose": { name:"وردي", mode:"light", canvas:"#f4e5ea", surface:"#fffafb", ink:"#381929", secondary:"#70384e", accent:"#8a244f", zone:"#f5dfe7" },
    "black-gold": { name:"أسود وذهبي", mode:"dark", canvas:"#0c0c0f", surface:"#1d1d20", ink:"#fcf7ea", secondary:"#d5cbbd", accent:"#f0c579", zone:"#363330" },
    "pure-white": { name:"أبيض", mode:"light", canvas:"#eff2f6", surface:"#ffffff", ink:"#161f2e", secondary:"#435264", accent:"#263c57", zone:"#e3e9f0" },
    "midnight": { name:"كحلي", mode:"dark", canvas:"#0a1221", surface:"#18273f", ink:"#f5f8ff", secondary:"#c0cfe5", accent:"#a2cbff", zone:"#2c4161" },
    "forest": { name:"أخضر ملكي", mode:"dark", canvas:"#071b18", surface:"#13342e", ink:"#f0fbf4", secondary:"#bcdacc", accent:"#94dfbd", zone:"#2b493f" },
    "plum": { name:"برقوقي", mode:"dark", canvas:"#1c1424", surface:"#302237", ink:"#fff6ff", secondary:"#e1cde6", accent:"#deb6ec", zone:"#493453" },
    "cloud": { name:"البخيت الفاتح", mode:"light", canvas:"#f6f7fa", surface:"#ffffff", ink:"#171b22", secondary:"#515d70", accent:"#2454df", zone:"#edf1f6" },
    "sand": { name:"رملي", mode:"light", canvas:"#ede1cb", surface:"#fffaf2", ink:"#362616", secondary:"#684c2f", accent:"#80541b", zone:"#f0e2cb" },
    "graphite": { name:"البخيت الداكن", mode:"dark", canvas:"#15171c", surface:"#1c1e22", ink:"#f5f7fb", secondary:"#b6bfce", accent:"#95b4ff", zone:"#2b3039" },
    "deep-ocean": { name:"بترولي", mode:"dark", canvas:"#081a23", surface:"#12313d", ink:"#f0fcff", secondary:"#bbd9e4", accent:"#84d7dd", zone:"#244957" },
    "ember": { name:"نحاسي", mode:"dark", canvas:"#211514", surface:"#362421", ink:"#fff4ee", secondary:"#e3c9bd", accent:"#ffba8f", zone:"#513730" },
    "aurora": { name:"زيتوني", mode:"dark", canvas:"#191e16", surface:"#2a3225", ink:"#f8f9ed", secondary:"#d1d9c0", accent:"#d4df99", zone:"#424b33" },
    "porcelain": { name:"عاجي", mode:"light", canvas:"#ece8df", surface:"#fffdf9", ink:"#312e29", secondary:"#5e5449", accent:"#695339", zone:"#ede5d9" },
    "neon-ink": { name:"عنابي", mode:"dark", canvas:"#200e16", surface:"#381c2a", ink:"#fff3f6", secondary:"#ebc6d2", accent:"#ffb0bf", zone:"#553042" },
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
    const {mode,canvas,surface,ink,secondary,accent,zone}=this.palettes[id];
    root.dataset.palette=id;
    root.dataset.theme=mode;
    for(const [name,color] of Object.entries({canvas,surface,ink,secondary,accent,zone,
      "accent-ink":this.luminance(accent)>.1791?"#000000":"#ffffff"})){
      root.style.setProperty("--ui-"+name,color);
    }
    const chrome=document.querySelector('meta[name="theme-color"]');
    if(chrome)chrome.content=surface;
  }
};
