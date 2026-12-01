// Exact record selection, reviewed independently from enabled/sale status.
// Only the owner can approve publication. QA/test records are never selected.
export const publicCatalogPolicy=Object.freeze({
  version:1,
  approvedBy:'project owner',
  approvedAt:'2026-11-30',
  packages:[
    {name:'Gói 30 phút',durationMinutes:30},
    {name:'Gói 60 phút',durationMinutes:60},
    {name:'Gói 120 phút',durationMinutes:120},
  ],
  products:[{name:'Nước suối'}],
});
