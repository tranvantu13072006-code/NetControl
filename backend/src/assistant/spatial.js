// A narrow constraint guard, not an intent router. Unknown spatial language is
// still interpreted by the provider; recognized explicit constraints cannot be
// silently removed by its plan. No database or business policy is involved.
// Preserve the semantic distinction before folding accents: dùng != đừng.
const normalize = text => text.toLowerCase().replaceAll('đừng','khong duoc').replaceAll('dùng','sudung').normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/đ/g,'d');
export function explicitAdjacency(text) {
  const input=normalize(text);
  const relations=[...input.matchAll(/\b(?:(?:ke|sat|lien|canh)\s+nhau|lien\s+ke)\b/g)];
  const values=[];
  for(const match of relations){
    const before=input.slice(0,match.index).split(/[.,;!?\n]/).at(-1);
    // Restrict the intervening words so 'không muốn khu A ... kề nhau'
    // is not mistaken for a negation of adjacency.
    const filler='(?:\\s+(?:cac|may|ngoi|phai|o|nam|cho|chung|duoc|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi|[0-9]+)){0,7}\\s*$';
    const release=new RegExp('(?:khong can|ko can|k can|khong nhat thiet|khong bat buoc|khong yeu cau)'+filler);
    const prohibit=new RegExp('(?:khong muon|ko muon|khong duoc|ko duoc|khong|ko)'+filler);
    if(release.test(before))values.push(false);
    else if(prohibit.test(before))return {issue:'separate_seats_not_supported'};
    else if(new RegExp('\\bdung'+filler).test(before)&&!new RegExp('\\bmuon\\s+dung'+filler).test(before))return {issue:'ambiguous_spatial_negation'};
    else values.push(true);
  }
  if(/\b(?:ngoi|may)\s+(?:tach|roi|cach)\s+nhau\b/.test(input))return {issue:'separate_seats_not_supported'};
  if(new Set(values).size>1)return {issue:'conflicting_adjacency'};
  return values.length?{adjacent:values[0]}:{};
}
