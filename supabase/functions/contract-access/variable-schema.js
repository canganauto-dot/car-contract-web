// Shared boundary for admin-published rules and imported/offline configurations.
// Text is literal. No HTML, CSS, JavaScript or arbitrary property paths.
export function validVariableRules(rules){
  const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  const string=(s,n)=>typeof s==="string"&&s.length<=n;
  const id=k=>/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k)&&!(k in Object.prototype)&&k!=="value";
  const keys=new Set("source label scope order hidden group value on off values text marks format expression".split(" "));
  if(!object(rules)||Object.keys(rules).length>1024||JSON.stringify(rules).length>400000)return false;
  for(const [key,s] of Object.entries(rules)){
    if(!id(key)||!object(s)||Object.keys(s).some(k=>!keys.has(k)))return false;
    if(!["native","input","toggle","company","vehicle","formula","text"].includes(s.source)||!string(s.label,100)||!s.label.trim())return false;
    if("order" in s&&(!Number.isInteger(s.order)||s.order<1||s.order>999))return false;
    if("hidden" in s&&typeof s.hidden!=="boolean")return false;
    if("group" in s&&!["buyerInputs","guarantorInputs","carInputs","oldVehicleInputs","paymentInputs","installmentInputs","financialNotes","noteInputs"].includes(s.group))return false;
    if("scope" in s&&(!string(s.scope,150)||s.scope&&!/^(?:(?:contract:)?[A-Za-z0-9_-]{1,128}|book:\d{1,16})$/.test(s.scope)))return false;
    if("text" in s&&!string(s.text,6000))return false;
    if("format" in s&&!["number","money","words"].includes(s.format))return false;
    if(s.source==="formula"||"expression" in s){
      if(!string(s.expression,500)||!s.expression.trim()||/[^A-Za-z_0-9٠-٩۰-۹.()+*/%,\s-]/u.test(s.expression))return false;
    }
    for(const k of ["value","on","off"])if(k in s&&!string(s[k],2000))return false;
    if("values" in s&&(!object(s.values)||Object.entries(s.values).some(([k,v])=>!k||k in Object.prototype||!string(v,2000))))return false;
    if(!("marks" in s))continue;
    if(!Array.isArray(s.marks)||s.marks.length>256)return false;
    let end=0;
    for(const m of s.marks){
      if(!object(m)||Object.keys(m).some(k=>!["start","end","bold","color"].includes(k))||
        !Number.isInteger(m.start)||!Number.isInteger(m.end)||m.start<end||m.end<=m.start||m.end>(s.text?.length??6000)||
        ("bold" in m&&typeof m.bold!=="boolean")||("color" in m&&(!string(m.color,7)||!/^#[0-9a-f]{6}$/i.test(m.color))))return false;
      end=m.end;
    }
  }
  return true;
}
