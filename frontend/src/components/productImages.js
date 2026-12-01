// Product identifiers can differ between installations; use exact catalog names.
const files=new Map([
  ['Mì ly','mi-ly.webp'],['Bánh mì','banh-mi.webp'],['Xúc xích','xuc-xich.webp'],['Bánh bao','banh-bao.webp'],['Snack','snack.webp'],['Cơm cuộn','com-cuon.webp'],
  ['Nước suối','nuoc-suoi.webp'],['Trà đóng chai','tra-dong-chai.webp'],['Coca-Cola','coca-cola.webp'],['Pepsi','pepsi.webp'],['Sting','sting.webp'],['Cà phê lon','ca-phe-lon.webp'],['Nước tăng lực','nuoc-tang-luc.webp']
]);
export const catalogImageFor=name=>files.has(name)?'/menu1/'+files.get(name):'/menu/placeholder.svg';
