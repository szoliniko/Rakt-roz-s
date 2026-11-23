// Treat every imported row as a suggestion. Selecting a row never records stock.
const clean = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('hu').trim().replace(/\s+/g, ' ');
const quantityText = /^\d+(?:[.,]\d+)?$/;
const unitAliases = { darab:'db',liter:'l',deciliter:'dl',kilogramm:'kg' };

function separate(raw) {
  const cells = raw.split(/\t|;/).map(cell=>cell.trim());
  if(cells.length === 3 || cells.length === 4) {
    const identity = cells.slice(0,-2).join(' ').trim();
    return {identity,quantity:cells.at(-2),unit:cells.at(-1)};
  }
  const match = raw.match(/^(.+?)\s+(\d+(?:[.,]\d+)?)\s+([\p{L}.]+)\s*$/u);
  if(match) return {identity:match[1],quantity:match[2],unit:match[3]};
  return {identity:raw,quantity:'',unit:''};
}

function suggestedProduct(identity, products) {
  const text = clean(identity);
  const code = text.split(' ')[0];
  const byCode = products.filter(p=>p.sourceCode && clean(String(p.sourceCode))===code);
  const name = byCode.length ? text.slice(code.length).trim() : text;
  if(byCode.length===1 && (!name || clean(byCode[0].name)===name)) return byCode[0];
  if(byCode.length) return undefined;
  const byName = products.filter(p=>clean(p.name)===name);
  return byName.length===1 ? byName[0] : undefined;
}

export function prepareReceiptRows(text, products) {
  const lines = text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(!lines.length) throw Error('Illeszd be a szállítólevél tételsorait.');
  return lines.map(raw=>{
    const {identity,quantity,unit}=separate(raw);
    const product=suggestedProduct(identity,products);
    const unitText=clean(unit).replace(/\.$/,'');
    const matchedUnit=Object.keys(product?.units||{}).find(key=>clean(key)===(unitAliases[unitText]||unitText));
    return {raw,productId:product?.id||'',documentQuantity:quantityText.test(quantity)?quantity.replace(',','.'):'',unit:matchedUnit||''};
  });
}
