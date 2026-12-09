// Stored palette IDs are shared by the workspace, offline exports and public QR reader.
const InterfaceTheme = {
  palettes: {
    "pure-black": { name:"أسود", mode:"dark", canvas:"#090a0c", surface:"#191b1e", ink:"#f6f6f4", secondary:"#c3c6ca", accent:"#dddfe3", zone:"#303339" },
    "silver": { name:"فضي", mode:"light", canvas:"#dce0e5", surface:"#f8f9fb", ink:"#1d232a", secondary:"#404b58", accent:"#384b60", zone:"#e0e5eb" },
    "rose": { name:"وردي", mode:"light", canvas:"#f0e1e7", surface:"#fff9fb", ink:"#3c2230", secondary:"#694151", accent:"#843c5f", zone:"#f1dde6" },
    "black-gold": { name:"أسود وذهبي", mode:"dark", canvas:"#0c0b09", surface:"#201d18", ink:"#faf4e6", secondary:"#d3c5ac", accent:"#dfbb70", zone:"#383125" },
    "pure-white": { name:"أبيض", mode:"light", canvas:"#f2f3f4", surface:"#ffffff", ink:"#1c2025", secondary:"#45505a", accent:"#2e3b49", zone:"#e5e8eb" },
    "midnight": { name:"كحلي", mode:"dark", canvas:"#0f1725", surface:"#1e2a3c", ink:"#eff2f7", secondary:"#bdc9d8", accent:"#a9bdd7", zone:"#303e52" },
    "forest": { name:"أخضر ملكي", mode:"dark", canvas:"#101d19", surface:"#20352d", ink:"#f0f4e9", secondary:"#c3d0c4", accent:"#b6cbab", zone:"#32483e" },
    "plum": { name:"برقوقي", mode:"dark", canvas:"#211821", surface:"#342736", ink:"#f7f0f5", secondary:"#dac1d1", accent:"#d2abc4", zone:"#49374a" },
    "cloud": { name:"أزرق خزفي", mode:"light", canvas:"#e0e8ed", surface:"#f9fcff", ink:"#192d3e", secondary:"#3f5365", accent:"#365c76", zone:"#dce7ee" },
    "sand": { name:"رملي", mode:"light", canvas:"#e9dfcc", surface:"#fffaf0", ink:"#382c1c", secondary:"#5d4d36", accent:"#73572e", zone:"#eee3ce" },
    "graphite": { name:"غرافيت", mode:"dark", canvas:"#181b20", surface:"#292d33", ink:"#f2f3f5", secondary:"#c5cbd2", accent:"#bac4cf", zone:"#3a4048" },
    "deep-ocean": { name:"بترولي", mode:"dark", canvas:"#101d23", surface:"#1d333c", ink:"#edf4f3", secondary:"#b6cfce", accent:"#a4c8c6", zone:"#304751" },
    "ember": { name:"نحاسي", mode:"dark", canvas:"#211914", surface:"#372a23", ink:"#fbf0e7", secondary:"#d9c3b6", accent:"#dfa67d", zone:"#48382e" },
    "aurora": { name:"زيتوني", mode:"dark", canvas:"#1d2018", surface:"#303627", ink:"#f3f3e7", secondary:"#cbd0b8", accent:"#c6ce9e", zone:"#414934" },
    "porcelain": { name:"عاجي", mode:"light", canvas:"#ece9e1", surface:"#fffcf6", ink:"#302e28", secondary:"#585348", accent:"#61594a", zone:"#e9e4d9" },
    "neon-ink": { name:"عنابي", mode:"dark", canvas:"#25171b", surface:"#3c252c", ink:"#fcf0ed", secondary:"#dcc0c4", accent:"#dba4aa", zone:"#51353d" },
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
