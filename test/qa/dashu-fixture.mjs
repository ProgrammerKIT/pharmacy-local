// All names, questions and values are fictional; no contract/user data copied.
export function dashuDocument(period='2026-10') {
  const row=name=>({name,channel:'大樹',reason:'虛構分析 <script>不可執行</script>',checkpoints:['舊顯示，不作第二代題目'],questions:[
    {id:'q1',type:'choice',text:'虛構原因',options:['正常','其他','未確認'],text_on:['其他']},
    {id:'q2',type:'number',text:'虛構數量',unit:'盒'},
    {id:'q3',type:'text',text:'虛構補充'}]});
  return {format:'dashu.visit/2',channel:'大樹',period,file_id:'fictional-'+period,issued:'2026-11-10',stores:[row('虛構青禾'),row('虛構晨光')]};
}
export const dashuFile=doc=>({name:'fictional-dashu.json',raw:new TextEncoder().encode(JSON.stringify(doc))});
export async function dashuFixture(c,month='2026-11') {
  let b=c.emptyBundle('fictional-dashu-only');
  for(const [id,name,channel] of [['a','大樹藥局-虛構青禾店','大樹'],['b','大樹藥局-虛構晨光店','大樹'],['y','佑全藥局-虛構青禾店','佑全']])b.ops.push(c.revision('store',id,{name,channel,city:'虛構市',district:'虛構區',address:'虛構路1號',attr:'原資料',contact:'不可外傳',nextRemember:'原提醒'},[],'qa'));
  b.ops.push(c.revision('visit','note',{store:'a',date:'2026-10-01',text:'私有原筆記',next:'私有跟進',people:[],topics:[],attachments:[],source:''},[],'qa'));
  const doc=dashuDocument(c.shiftMonthlyVisitMonth(month,-1));
  b=await c.applyMonthlyAnalysis(b,await c.prepareMonthlyAnalysis(b,[dashuFile(doc)],doc.period,month),[['a','b']],'qa');
  return {b,doc,source:c.monthlyAnalysisSources(b).find(s=>s.format==='dashu.visit/2')};
}
